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

export class Library {
  constructor(manifest, palette) {
    this.manifest = manifest;
    this.palette = palette;
    this.colors = palette.colors;
  }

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
  const files = new Set();
  for (const key of Object.values(SLOT_TO_LIST)) {
    for (const a of manifest[key] || []) if (a.file) files.add(a.file);
  }
  let done = 0;
  const failures = [];
  await Promise.all([...files].map(async (file) => {
    try {
      const res = await fetch(ASSET_ROOT + file);
      if (!res.ok) throw new Error(res.status + ' ' + res.statusText);
      templates.set(file, prepareTemplate(await res.text()));
    } catch (err) {
      failures.push(file);
      console.warn(`[MushMash] Could not load asset "${file}":`, err.message);
    } finally {
      onProgress?.(++done / files.size);
    }
  }));
  const lib = new Library(manifest, palette);
  lib.failures = failures;
  return lib;
}

async function fetchJSON(url) {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`Could not load ${url} (${res.status})`);
  return res.json();
}

/* ------------------------------------------------------------------------ */

/** Parse, sanitise and namespace an SVG file. Exported for tests/tools. */
export function prepareTemplate(text) {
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
