/**
 * Asset library: loads manifest.json + palette.json, fetches every SVG listed,
 * and turns each into a reusable, collision-safe template.
 *
 * Why templates?  The same SVG is shown many times at once (preview + thumbnail),
 * and Illustrator re-uses names like "cls-1" / "SVGID_1_" in every file. Each
 * time an asset is placed we stamp a unique prefix onto all of its ids and class
 * names, so gradients, clip paths and <style> rules can never leak between assets.
 */

export const ASSET_ROOT = 'assets/';
const TOKEN = '__MMP__';
const COLOR_ROLE = /^(?:mm[-_])?(primary|shade|highlight|skin)(?:[-_\d].*)?$/i;
const GROUP_TAGS = new Set(['g', 'svg', 'symbol', 'a']);
const SHAPE_SELECTOR = 'path,circle,ellipse,rect,polygon,polyline,line,text,use';
const parser = new DOMParser();
const serializer = new XMLSerializer();

/** Category key in the manifest for each editable slot. */
export const SLOT_TO_LIST = {
  head: 'heads', body: 'bodies', eyes: 'eyes', mouth: 'mouths', nose: 'noses',
  zodiac: 'zodiac', background: 'backgrounds'
};

let uid = 0;
const templates = new Map(); // file path -> { text, viewBox:[x,y,w,h] }
const pending = new Map();   // file path -> Promise (in-flight loads, shared)
const images = new Map();    // raster file path -> data: URL (inlined so PNG export can see it)
const failed = new Set();

/** Categories fetched at start-up (small, always needed). Eyes, mouths and backgrounds load on demand. */
const EAGER = ['heads', 'bodies', 'noses', 'zodiac'];

export class Library {
  constructor(manifest, palette) {
    this.manifest = manifest;
    this.palette = palette;
    this.colors = palette.colors;
    this.colorMaps = new Map(); // file -> { '#cbccce': 'primary', ... }
    for (const key of Object.values(SLOT_TO_LIST)) {
      for (const a of manifest[key] || []) if (a.file && a.colors) this.colorMaps.set(a.file, normalizeMap(a.colors));
    }
  }

  isLoaded(file) { return !file || templates.has(file) || images.has(file) || failed.has(file); }

  /** Load one asset file (SVG template or raster image). Shared promise; never rejects. */
  load(file) {
    if (this.isLoaded(file)) return Promise.resolve();
    if (pending.has(file)) return pending.get(file);
    const isImage = /\.(webp|avif|png|jpe?g)$/i.test(file);
    const p = (async () => {
      try {
        const res = await fetch(ASSET_ROOT + file);
        if (!res.ok) throw new Error(res.status + ' ' + res.statusText);
        if (isImage) images.set(file, await blobToDataURL(await res.blob()));
        else templates.set(file, prepareTemplate(await res.text(), this.colorMaps.get(file)));
      } catch (err) {
        failed.add(file);
        console.warn(`[MushMash] Could not load asset "${file}":`, err.message);
      } finally {
        pending.delete(file);
      }
    })();
    pending.set(file, p);
    return p;
  }

  /** Files a character state needs on screen. */
  filesFor(state) {
    const files = [];
    for (const slot of ['head', 'body', 'eyes', 'mouth', 'nose', 'zodiac', 'background']) {
      const f = this.get(slot, state[slot])?.file;
      if (f) files.push(f);
    }
    return files;
  }

  /** null when everything for `state` is ready, otherwise a promise that resolves when it is. */
  ensure(state) {
    const missing = this.filesFor(state).filter(f => !this.isLoaded(f));
    return missing.length ? Promise.all(missing.map(f => this.load(f))) : null;
  }

  image(file) { return images.get(file) || null; }

  list(slot) { return this.manifest[SLOT_TO_LIST[slot]] || []; }
  get(slot, id) { return this.list(slot).find(a => a.id === id) || null; }
  color(id) { return this.colors.find(c => c.id === id) || this.colors[0]; }
  template(file) { return file ? templates.get(file) || null : null; }

  /**
   * Create a live <svg> element for an asset file, recoloured for `roles`.
   * Returns null for "empty" assets (e.g. No Nose) or files that failed to load.
   */
  instantiate(file, roles) {
    const tpl = this.template(file);
    if (!tpl) return null;
    const prefix = `mm${(++uid).toString(36)}-`;
    const doc = parser.parseFromString(tpl.text.split(TOKEN).join(prefix), 'image/svg+xml');
    const el = document.importNode(doc.documentElement, true);
    el.setAttribute('overflow', 'visible');
    if (roles) applyColors(el, roles);
    return el;
  }
}

export async function loadLibrary(onProgress) {
  const [manifest, palette] = await Promise.all([
    fetchJSON(ASSET_ROOT + 'manifest.json'),
    fetchJSON(ASSET_ROOT + 'palette.json')
  ]);
  const lib = new Library(manifest, palette);
  const files = new Set();
  for (const key of EAGER) for (const a of manifest[key] || []) if (a.file) files.add(a.file);
  let done = 0;
  await Promise.all([...files].map(f => lib.load(f).then(() => onProgress?.(++done / files.size))));
  lib.failures = [...failed];
  return lib;
}

async function fetchJSON(url) {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`Could not load ${url} (${res.status})`);
  return res.json();
}

/* ------------------------------------------------------------------------ */

/** Parse, sanitise and namespace an SVG file. Exported for tests/tools. */
export function prepareTemplate(text, colorMap = null) {
  const doc = parser.parseFromString(text, 'image/svg+xml');
  const root = doc.documentElement;
  if (!root || root.nodeName !== 'svg' || doc.querySelector('parsererror')) {
    throw new Error('Not a valid SVG document');
  }

  // 1. Security: strip scripts, external content and inline event handlers.
  root.querySelectorAll('script, foreignObject, iframe').forEach(n => n.remove());
  const all = [root, ...root.querySelectorAll('*')];
  for (const el of all) {
    for (const attr of [...el.attributes]) {
      if (/^on/i.test(attr.name) || /^\s*javascript:/i.test(attr.value)) el.removeAttribute(attr.name);
    }
  }

  // 2. Geometry: rely on viewBox, never fixed width/height (Illustrator adds px sizes).
  const viewBox = readViewBox(root);
  root.setAttribute('viewBox', viewBox.join(' '));
  root.removeAttribute('width');
  root.removeAttribute('height');
  root.removeAttribute('x');
  root.removeAttribute('y');
  root.removeAttribute('style'); // Illustrator: style="enable-background:..."

  // 3. Colour regions: id / class / data attribute named primary|shade|highlight|skin.
  const ids = new Set();
  const classes = new Set();
  for (const el of all) {
    const id = el.getAttribute('id');
    const cls = (el.getAttribute('class') || '').split(/\s+/).filter(Boolean);
    if (!el.hasAttribute('data-mm-color')) {
      const role = (id && id.match(COLOR_ROLE)) || cls.map(c => c.match(COLOR_ROLE)).find(Boolean);
      if (role) el.setAttribute('data-mm-color', role[1].toLowerCase());
    }
    // Colour regions by exact paint value (e.g. Illustrator's #CBCCCE grey), per-asset map from the manifest.
    if (colorMap && el !== root) {
      const fill = normalizeColor(el.getAttribute('fill') || el.style?.fill);
      const stroke = normalizeColor(el.getAttribute('stroke') || el.style?.stroke);
      if (fill && colorMap[fill] && !el.hasAttribute('data-mm-color')) el.setAttribute('data-mm-color', colorMap[fill]);
      if (stroke && colorMap[stroke]) el.setAttribute('data-mm-stroke', colorMap[stroke]);
    }
    if (id) ids.add(id);
    cls.forEach(c => classes.add(c));
  }

  // 4. Namespace ids + classes and every reference to them.
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const el of all) {
    if (el.hasAttribute('id')) el.setAttribute('id', TOKEN + el.getAttribute('id'));
    if (el.hasAttribute('class')) {
      el.setAttribute('class', el.getAttribute('class').split(/\s+/).filter(Boolean).map(c => TOKEN + c).join(' '));
    }
    for (const attr of [...el.attributes]) {
      if (attr.name === 'id' || attr.name === 'class') continue;
      let v = attr.value;
      if (v.includes('url(')) v = v.replace(/url\(\s*['"]?#([^'")\s]+)['"]?\s*\)/g, (m, ref) => ids.has(ref) ? `url(#${TOKEN}${ref})` : m);
      if ((attr.localName === 'href') && v.startsWith('#') && ids.has(v.slice(1))) v = '#' + TOKEN + v.slice(1);
      if (v !== attr.value) el.setAttributeNS(attr.namespaceURI, attr.name, v);
    }
  }
  root.querySelectorAll('style').forEach(style => {
    let css = style.textContent;
    css = css.replace(/url\(\s*['"]?#([^'")\s]+)['"]?\s*\)/g, (m, ref) => ids.has(ref) ? `url(#${TOKEN}${ref})` : m);
    for (const c of classes) css = css.replace(new RegExp(`\\.${esc(c)}(?![\\w-])`, 'g'), `.${TOKEN}${c}`);
    for (const id of ids) css = css.replace(new RegExp(`#${esc(id)}(?![\\w-])`, 'g'), `#${TOKEN}${id}`);
    style.textContent = css;
  });

  return { text: serializer.serializeToString(root), viewBox };
}

function readViewBox(root) {
  const vb = (root.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
  if (vb.length === 4 && vb.every(Number.isFinite) && vb[2] > 0 && vb[3] > 0) return vb;
  const w = parseFloat(root.getAttribute('width')) || 1000;
  const h = parseFloat(root.getAttribute('height')) || 1000;
  return [0, 0, w, h];
}

/**
 * Paint colour regions. A marked shape gets its fill replaced, or its stroke if
 * the shape is stroke-only (fill="none"). A marked group paints its children,
 * unless a child carries its own role. Outlines/neutral parts are never touched.
 */
export function applyColors(root, roles) {
  root.querySelectorAll('[data-mm-stroke]').forEach(el => {
    const color = roles[el.getAttribute('data-mm-stroke')];
    if (color) el.style.stroke = color;
  });
  root.querySelectorAll('[data-mm-color]').forEach(el => {
    const color = roles[el.getAttribute('data-mm-color')];
    if (!color) return;
    if (GROUP_TAGS.has(el.localName)) {
      el.querySelectorAll(SHAPE_SELECTOR).forEach(child => {
        if (child.closest('[data-mm-color]') === el) paint(child, color);
      });
    } else {
      paint(el, color);
    }
  });
}

function paint(el, color) {
  const fill = (el.style.fill || el.getAttribute('fill') || '').trim();
  if (fill === 'none') el.style.stroke = color;
  else el.style.fill = color;
}

/** "#CBCCCE", "#cbc", "rgb(203,204,206)" → "#cbccce" (or null). */
export function normalizeColor(v) {
  if (!v) return null;
  v = String(v).trim().toLowerCase();
  if (/^#[0-9a-f]{3}$/.test(v)) return '#' + v.slice(1).split('').map(c => c + c).join('');
  if (/^#[0-9a-f]{6}$/.test(v)) return v;
  const m = v.match(/^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/);
  if (m) return '#' + m.slice(1, 4).map(n => Number(n).toString(16).padStart(2, '0')).join('');
  return null;
}

function normalizeMap(map) {
  const out = {};
  for (const [k, v] of Object.entries(map)) { const c = normalizeColor(k); if (c) out[c] = v; }
  return out;
}

function blobToDataURL(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}
