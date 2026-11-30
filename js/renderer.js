/**
 * Layered SVG renderer.
 *
 * Coordinate system: one square 1000×1000 "canvas" (manifest.canvas.size).
 *   Heads, bodies and backgrounds are authored on that same artboard.
 *   The head is shifted so its `neck` anchor lands on the body's `neck` anchor.
 *   Facial features are authored on their own small artboards and are placed
 *   with their centre (or `anchor`) on the matching head anchor.
 *
 * Layer order (back → front):
 *   background · body · head · eyes · nose · mouth · magic number · zodiac · name
 */

import { FEATURES } from './state.js';

export const SVG_NS = 'http://www.w3.org/2000/svg';
export const FONT_STACK = "Fredoka, 'Baloo 2', 'Nunito', ui-rounded, system-ui, sans-serif";

const el = (tag, attrs = {}, parent) => {
  const n = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, v);
  if (parent) parent.appendChild(n);
  return n;
};

const r2 = n => Math.round(n * 100) / 100;

/** Place an instantiated asset <svg> 1:1 in its parent's coordinates. */
function placeNative(svg, viewBox) {
  const [x, y, w, h] = viewBox;
  svg.setAttribute('x', x); svg.setAttribute('y', y);
  svg.setAttribute('width', w); svg.setAttribute('height', h);
  return svg;
}

/** Offset applied to the head so its neck meets the body's neck. */
export function headOffset(lib, state) {
  const head = lib.get('head', state.head);
  const body = lib.get('body', state.body);
  const hn = head?.anchors?.neck || [500, 580];
  const bn = body?.anchors?.neck || [500, 580];
  return [bn[0] - hn[0], bn[1] - hn[1]];
}

/** SVG transform string for a facial feature (in head coordinates). */
export function featureTransform(lib, state, slot, t = state.transforms[slot]) {
  const asset = lib.get(slot, state[slot]);
  const head = lib.get('head', state.head);
  const tpl = lib.template(asset?.file);
  if (!asset || !tpl) return '';
  const [vx, vy, vw, vh] = tpl.viewBox;
  const [cx, cy] = asset.anchor || [vx + vw / 2, vy + vh / 2];
  const [ax, ay] = head?.anchors?.[slot] || [500, 480];
  const [ox, oy] = asset.defaultOffset || [0, 0];
  const s = (asset.defaultScale ?? 1) * (head?.featureScale ?? 1) * t.s;
  const rot = (asset.defaultRotation ?? 0) + t.r;
  return `translate(${r2(ax + ox + t.x)} ${r2(ay + oy + t.y)}) rotate(${r2(rot)}) scale(${r2(t.f ? -s : s)} ${r2(s)}) translate(${r2(-cx)} ${r2(-cy)})`;
}

/**
 * Build the complete scene as a fresh <svg>. Interface-only helpers carry the
 * class "mm-ui" and are stripped before export.
 */
export function renderScene(lib, state) {
  const { size } = lib.manifest.canvas;
  const L = lib.manifest.layout;
  const roles = lib.color(state.color).roles;
  const outline = lib.palette.neutrals?.outline || '#2a2321';
  const cream = lib.palette.neutrals?.cream || '#fff3df';

  const root = el('svg', {
    xmlns: SVG_NS, viewBox: `0 0 ${size} ${size}`, width: size, height: size,
    'font-family': FONT_STACK, class: 'mm-scene', role: 'img',
    'aria-label': state.name ? `Shroomie named ${state.name}` : 'Your Shroomie'
  });
  const layer = (name, parent = root) => el('g', { 'data-layer': name, class: 'mm-layer' }, parent);

  // 1. Background
  const bgLayer = layer('background');
  const bg = lib.get('background', state.background);
  if (bg?.type === 'solid') {
    el('rect', { width: size, height: size, fill: state.bgColor }, bgLayer);
  } else if (bg?.type === 'svg') {
    const art = lib.instantiate(bg.file, roles);
    if (art) {
      art.setAttribute('x', 0); art.setAttribute('y', 0);
      art.setAttribute('width', size); art.setAttribute('height', size);
      art.setAttribute('preserveAspectRatio', 'xMidYMid slice');
      art.setAttribute('overflow', 'hidden');
      bgLayer.appendChild(art);
    }
  } // transparent: nothing

  // Character group (global position/scale from manifest.layout.character)
  const c = L.character || {};
  const character = el('g', {
    'data-layer': 'character',
    transform: `translate(${c.x || 0} ${c.y || 0}) translate(${size / 2} ${size / 2}) scale(${c.scale || 1}) translate(${-size / 2} ${-size / 2})`
  }, root);

  // 2. Body
  const bodyLayer = layer('body', character);
  const body = lib.get('body', state.body);
  const bodyArt = body && lib.instantiate(body.file, roles);
  if (bodyArt) bodyLayer.appendChild(placeNative(bodyArt, lib.template(body.file).viewBox));

  // 3. Head (+ facial features, which ride along with the head)
  const headWrap = layer('head', character);
  const [hx, hy] = headOffset(lib, state);
  const headGroup = el('g', { 'data-head': '', transform: `translate(${r2(hx)} ${r2(hy)})` }, headWrap);
  const head = lib.get('head', state.head);
  const headArt = head && lib.instantiate(head.file, roles);
  if (headArt) headGroup.appendChild(placeNative(headArt, lib.template(head.file).viewBox));

  // 4–6. Eyes, nose, mouth
  for (const slot of ['eyes', 'nose', 'mouth']) {
    const wrap = layer(slot, headGroup);
    const asset = lib.get(slot, state[slot]);
    const art = asset && lib.instantiate(asset.file, roles);
    if (!art) continue;
    const g = el('g', { 'data-feature': slot, transform: featureTransform(lib, state, slot) }, wrap);
    g.appendChild(placeNative(art, lib.template(asset.file).viewBox));
  }

  // 7. Magic number
  const nl = L.magicNumber;
  const numLayer = layer('number');
  const numBadge = el('g', { class: 'mm-badge' }, numLayer);
  el('circle', { cx: nl.x, cy: nl.y, r: nl.r, fill: roles.primary, stroke: outline, 'stroke-width': 8 }, numBadge);
  el('circle', { cx: nl.x, cy: nl.y, r: nl.r - 13, fill: 'none', stroke: cream, 'stroke-width': 4, opacity: 0.55 }, numBadge);
  const numText = el('text', {
    x: nl.x, y: nl.y, dy: '0.36em', 'text-anchor': 'middle', 'font-size': r2(nl.r * 1.2), 'font-weight': 700,
    fill: '#ffffff', stroke: outline, 'stroke-width': 9, 'stroke-linejoin': 'round', 'paint-order': 'stroke'
  }, numBadge);
  numText.textContent = String(state.number);

  // 8. Zodiac symbol
  const zl = L.zodiac;
  const zLayer = layer('zodiac');
  const zBadge = el('g', { class: 'mm-badge' }, zLayer);
  el('circle', { cx: zl.x, cy: zl.y, r: zl.r, fill: cream, stroke: outline, 'stroke-width': 8 }, zBadge);
  const sign = lib.get('zodiac', state.zodiac);
  const signArt = sign && lib.instantiate(sign.file, roles);
  if (signArt) {
    const sz = zl.r * 1.2;
    signArt.setAttribute('x', r2(zl.x - sz / 2)); signArt.setAttribute('y', r2(zl.y - sz / 2));
    signArt.setAttribute('width', r2(sz)); signArt.setAttribute('height', r2(sz));
    signArt.setAttribute('color', outline);
    signArt.setAttribute('style', `color:${outline}`);
    zBadge.appendChild(signArt);
  }

  // 9. Name banner (sized later by fitName, once the text can be measured)
  if (state.showName && state.name.trim()) {
    const nm = L.name;
    const nameLayer = layer('name');
    const g = el('g', { class: 'mm-name' }, nameLayer);
    el('rect', { class: 'mm-name-pill', x: size / 2 - 150, y: nm.y - nm.fontSize * 0.78, width: 300, height: r2(nm.fontSize * 1.56), rx: r2(nm.fontSize * 0.78), fill: cream, stroke: outline, 'stroke-width': 8 }, g);
    const t = el('text', { x: size / 2, y: nm.y, dy: '0.35em', 'text-anchor': 'middle', 'font-size': nm.fontSize, 'font-weight': 600, fill: outline }, g);
    t.textContent = state.name.trim();
  }

  return root;
}

/** Shrink long names to fit and size the banner. Requires the svg to be in the DOM. */
export function fitName(svg, lib) {
  const g = svg.querySelector('.mm-name');
  if (!g) return;
  const nm = lib.manifest.layout.name;
  const size = lib.manifest.canvas.size;
  const text = g.querySelector('text');
  const pill = g.querySelector('rect');
  let fs = nm.fontSize;
  text.setAttribute('font-size', fs);
  let w = text.getComputedTextLength();
  if (!w) return; // not rendered yet (hidden) — keep defaults
  const maxText = nm.maxWidth - fs; // leave room for pill padding
  if (w > maxText) {
    fs = Math.max(nm.minFontSize, fs * (maxText / w));
    text.setAttribute('font-size', r2(fs));
    w = text.getComputedTextLength();
    if (w > maxText) { // still too long at min size: squeeze horizontally
      text.setAttribute('textLength', r2(maxText));
      text.setAttribute('lengthAdjust', 'spacingAndGlyphs');
      w = maxText;
    }
  }
  const padX = Math.max(34, nm.fontSize * 0.6);
  const h = nm.fontSize * 1.56;
  pill.setAttribute('width', r2(w + padX * 2));
  pill.setAttribute('x', r2(size / 2 - (w + padX * 2) / 2));
  pill.setAttribute('height', r2(h));
  pill.setAttribute('y', r2(nm.y - h / 2));
  pill.setAttribute('rx', r2(h / 2));
}

/** Interface-only overlays: generous touch targets on features + selection ring. */
export function decorateFeatures(svg, activeSlot) {
  for (const slot of FEATURES) {
    const g = svg.querySelector(`[data-feature="${slot}"]`);
    if (!g) continue;
    g.querySelectorAll('.mm-ui').forEach(n => n.remove());
    const art = g.querySelector(':scope > svg');
    let b;
    try { b = g.getBBox(); } catch { continue; }
    if (!b || !b.width) continue;
    const pad = Math.max(10, Math.min(b.width, b.height) * 0.18);
    const box = { x: b.x - pad, y: b.y - pad, width: b.width + pad * 2, height: b.height + pad * 2 };
    const hit = el('rect', { class: 'mm-ui mm-hit', ...box, fill: 'transparent' });
    g.insertBefore(hit, art);
    if (slot === activeSlot) {
      el('rect', { class: 'mm-ui mm-select', ...box, rx: 14, fill: 'none', 'vector-effect': 'non-scaling-stroke' }, g);
    }
  }
}
