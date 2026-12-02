/**
 * Layered SVG renderer.
 *
 * Coordinate systems
 *   Canvas: one square 1000×1000 (manifest.canvas.size) for the badges and name.
 *   Art units: heads, bodies and features keep their own Illustrator artboards (viewBox).
 *     All official parts were drawn at one common scale, so they are joined 1:1:
 *     the head is shifted so its `neck` anchor lands on the body's `neck` anchor,
 *     and facial features are centred on the head's eyes/mouth anchors.
 *   The assembled character is then scaled by layout.character.scale (the same for
 *     every combination) and centred inside layout.character.box.
 *
 * Layer order (back → front):
 *   canvas colour (optional) · body · head · eyes · mouth · magic number · zodiac · name
 */

import { FEATURES, FEATURE_LIMITS } from './state.js';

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

/** Offset (art units) applied to the head so its neck meets the body's neck. */
export function headOffset(lib, state) {
  const head = lib.get('head', state.head);
  const body = lib.get('body', state.body);
  const hn = head?.anchors?.neck || [0, 0];
  // optional per-pair fine-tuning: body.neckOverrides[headId] = [x, y]
  const bn = body?.neckOverrides?.[head?.id] || body?.anchors?.neck || [0, 0];
  // optional per-body vertical nudge (art units, positive = head sits lower / overlaps more).
  // Eyes and mouth ride with the head, so the whole face moves with it.
  const dy = Number(body?.headOffsetY) || 0;
  return [bn[0] - hn[0], bn[1] - hn[1] + dy];
}

/**
 * How the assembled head+body maps into the canvas: canvas = C + s · (art − M).
 * The same scale for every combination; centred in layout.character.box.
 */
export function characterPlacement(lib, state) {
  const L = lib.manifest.layout.character || {};
  const size = lib.manifest.canvas.size;
  const [bx, by, bw, bh] = L.box || [0, 0, size, size];
  const rects = [];
  const body = lib.get('body', state.body);
  const head = lib.get('head', state.head);
  const bt = lib.template(body?.file), ht = lib.template(head?.file);
  if (bt) rects.push(bt.viewBox);
  if (ht) { const [dx, dy] = headOffset(lib, state); const [x, y, w, h] = ht.viewBox; rects.push([x + dx, y + dy, w, h]); }
  if (!rects.length) return null;
  const x0 = Math.min(...rects.map(r => r[0])), y0 = Math.min(...rects.map(r => r[1]));
  const x1 = Math.max(...rects.map(r => r[0] + r[2])), y1 = Math.max(...rects.map(r => r[1] + r[3]));
  const s = Math.round(Math.min(L.scale || 1, bw / (x1 - x0), bh / (y1 - y0)) * 1000) / 1000;
  return { s, C: [bx + bw / 2, by + bh / 2], M: [(x0 + x1) / 2, (y0 + y1) / 2] };
}

export function characterTransform(lib, state) {
  const p = characterPlacement(lib, state);
  return p ? `translate(${r2(p.C[0])} ${r2(p.C[1])}) scale(${p.s}) translate(${r2(-p.M[0])} ${r2(-p.M[1])})` : '';
}

/**
 * Free placement with one safety rule: the feature's centre stays inside the square
 * canvas, so some of it is always visible and it can be grabbed again.
 * Works in canvas space, so it is independent of head, body and scale.
 */
export function clampFeature(lib, state, slot, t) {
  const p = characterPlacement(lib, state);
  const asset = lib.get(slot, state[slot]);
  const head = lib.get('head', state.head);
  const out = { ...t, s: Math.min(FEATURE_LIMITS.maxScale, Math.max(FEATURE_LIMITS.minScale, t.s)) };
  if (!p || !asset) return out;
  const size = lib.manifest.canvas.size, m = FEATURE_LIMITS.edgeMargin;
  const [hx, hy] = headOffset(lib, state);
  const [ax, ay] = head?.anchors?.[slot] || [0, 0];
  const [ox, oy] = asset.defaultOffset || [0, 0];
  const base = [hx + ax + ox, hy + ay + oy]; // feature centre in art units when t = 0
  for (const [k, i] of [['x', 0], ['y', 1]]) {
    const lo = p.M[i] + (m - p.C[i]) / p.s - base[i];
    const hi = p.M[i] + (size - m - p.C[i]) / p.s - base[i];
    out[k] = Math.round(Math.min(hi, Math.max(lo, t[k])) * 10) / 10;
  }
  return out;
}

/** SVG transform string for a facial feature (in head coordinates). */
export function featureTransform(lib, state, slot, t = state.transforms[slot]) {
  const asset = lib.get(slot, state[slot]);
  const head = lib.get('head', state.head);
  const tpl = lib.template(asset?.file);
  if (!asset || !tpl) return '';
  const [vx, vy, vw, vh] = tpl.viewBox;
  const [cx, cy] = asset.anchor || [vx + vw / 2, vy + vh / 2];
  const [ax, ay] = head?.anchors?.[slot] || [0, 0];
  const [ox, oy] = asset.defaultOffset || [0, 0];
  const catScale = lib.manifest.featureDefaults?.[slot]?.scale ?? 1;
  const s = catScale * (asset.defaultScale ?? 1) * (head?.featureScale ?? 1) * t.s;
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

  // 1. Canvas: transparent by default; layout.canvasColor (hex) fills the square instead
  const canvasLayer = layer('canvas');
  if (L.canvasColor) el('rect', { width: size, height: size, fill: L.canvasColor }, canvasLayer);

  // Character group: art units → canvas, same scale for every combination
  // (outer group = animation target; inner group = placement, so CSS animations never fight the SVG transform)
  const characterWrap = el('g', { 'data-layer': 'character', class: 'mm-layer' }, root);
  const character = el('g', { 'data-character': '', transform: characterTransform(lib, state) }, characterWrap);
  const body = lib.get('body', state.body);
  const head = lib.get('head', state.head);
  const [hx, hy] = headOffset(lib, state);
  const headTransform = `translate(${r2(hx)} ${r2(hy)})`;

  // 2–3. Body, then head: every body sits behind the head, which overlaps its upper part
  const bodyLayer = layer('body', character);
  const bodyArt = body && lib.instantiate(body.file, roles);
  if (bodyArt) bodyLayer.appendChild(placeNative(bodyArt, lib.template(body.file).viewBox));
  const headWrap = layer('head', character);
  const headGroup = el('g', { 'data-head': '', transform: headTransform }, headWrap);
  const headArt = head && lib.instantiate(head.file, roles);
  if (headArt) headGroup.appendChild(placeNative(headArt, lib.template(head.file).viewBox));

  // 4–5. Eyes and mouth: always on top of head and body, positioned in head coordinates
  const featureGroup = el('g', { 'data-features': '', transform: headTransform }, character);
  for (const slot of FEATURES) {
    const wrap = layer(slot, featureGroup);
    const asset = lib.get(slot, state[slot]);
    const art = asset && lib.instantiate(asset.file, roles);
    if (!art) continue;
    const g = el('g', { 'data-feature': slot, transform: featureTransform(lib, state, slot, clampFeature(lib, state, slot, state.transforms[slot])) }, wrap);
    if (slot === 'eyes') applyEyeSpacing(lib, asset, art, state.transforms.eyes.sp || 0);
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
      // dark halo + light dashed line: readable on every MushMash colour (UI only, never exported)
      el('rect', { class: 'mm-ui mm-select-halo', ...box, rx: 14, fill: 'none', 'vector-effect': 'non-scaling-stroke' }, g);
      el('rect', { class: 'mm-ui mm-select', ...box, rx: 14, fill: 'none', 'vector-effect': 'non-scaling-stroke' }, g);
    }
  }
}

/* ------------------------------------------------------------------ eye spacing */

const splitCache = new Map(); // eye file -> { ok, sides: ['L'|'R'...], gap, eyeWidth } | { ok: false, reason }
const PART_SKIP = new Set(['defs', 'title', 'desc', 'style']);
const partsOf = (root) => {
  let c = root;
  const kids = n => [...n.children].filter(k => !PART_SKIP.has(k.localName));
  while (kids(c).length === 1 && kids(c)[0].localName === 'g') c = kids(c)[0];
  return { container: c, parts: kids(c) };
};

/**
 * Can this eye design be spaced? Measures the real artwork once (off-screen) and checks
 * that every top-level part sits wholly left or right of the pair's centre line.
 * Designs with a part spanning the middle (a mask, joined lids, overlapping eyeballs)
 * are reported as not adjustable — the artwork is never cut or stretched.
 * A manifest entry can force it off with "spacing": false.
 */
export function eyeSplit(lib, asset) {
  if (!asset?.file) return { ok: false, reason: 'none' };
  if (asset.spacing === false) return { ok: false, reason: 'disabled' };
  if (splitCache.has(asset.file)) return splitCache.get(asset.file);
  const tpl = lib.template(asset.file);
  if (!tpl) return { ok: false, reason: 'loading' }; // not cached: try again once loaded
  const [vx, vy, vw, vh] = tpl.viewBox;
  const host = document.createElementNS(SVG_NS, 'svg');
  host.setAttribute('viewBox', tpl.viewBox.join(' '));
  host.setAttribute('width', vw); host.setAttribute('height', vh);
  host.style.cssText = 'position:absolute;left:-10000px;top:0;visibility:hidden;pointer-events:none';
  const art = lib.instantiate(asset.file, null);
  placeNative(art, tpl.viewBox);
  host.appendChild(art);
  document.body.appendChild(host);
  let result;
  try {
    const { parts } = partsOf(art);
    const hr = host.getBoundingClientRect();
    const k = vw / (hr.width || vw);
    const boxes = parts.map(p => { const r = p.getBoundingClientRect(); return [(r.left - hr.left) * k, (r.right - hr.left) * k]; });
    const minX = Math.min(...boxes.map(b => b[0])), maxX = Math.max(...boxes.map(b => b[1]));
    const mid = (minX + maxX) / 2, tol = (maxX - minX) * 0.02;
    const sides = boxes.map(([l, r]) => (r <= mid + tol ? 'L' : l >= mid - tol ? 'R' : 'X'));
    if (parts.length < 2 || sides.includes('X') || !sides.includes('L') || !sides.includes('R')) {
      result = { ok: false, reason: 'joined' };
    } else {
      const leftEdge = Math.max(...boxes.filter((_, i) => sides[i] === 'L').map(b => b[1]));
      const rightEdge = Math.min(...boxes.filter((_, i) => sides[i] === 'R').map(b => b[0]));
      const gap = Math.max(0, rightEdge - leftEdge);
      const eyeWidth = Math.max(leftEdge - minX, maxX - rightEdge);
      result = { ok: true, sides, gap, eyeWidth };
    }
  } catch {
    result = { ok: false, reason: 'error' };
  } finally {
    host.remove();
  }
  splitCache.set(asset.file, result);
  return result;
}

/**
 * Move the left and right eye in opposite directions around their shared centre.
 * sp ∈ [-1, 1]: -1 = eyes just touch, 0 = as drawn, +1 = about one eye-width further apart.
 * Parts are wrapped in two groups and translated — geometry and linework are untouched.
 */
export function applyEyeSpacing(lib, asset, art, sp) {
  if (!sp) return;
  const split = eyeSplit(lib, asset);
  if (!split.ok) return;
  const d = sp < 0 ? sp * split.gap / 2 : sp * split.eyeWidth * 0.9; // per-eye shift, art units
  const { container, parts } = partsOf(art);
  if (parts.length !== split.sides.length) return;
  const gL = document.createElementNS(SVG_NS, 'g');
  const gR = document.createElementNS(SVG_NS, 'g');
  gL.setAttribute('data-eye', 'left'); gL.setAttribute('transform', `translate(${r2(-d)} 0)`);
  gR.setAttribute('data-eye', 'right'); gR.setAttribute('transform', `translate(${r2(d)} 0)`);
  container.insertBefore(gR, parts[0]);
  container.insertBefore(gL, gR);
  parts.forEach((p, i) => (split.sides[i] === 'L' ? gL : gR).appendChild(p));
}
