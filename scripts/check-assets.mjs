#!/usr/bin/env node
// Validates assets/manifest.json + palette.json against the files on disk.
// Run after adding or replacing artwork: `npm run check`.
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const A = (p) => join(root, 'assets', p);
const errors = [], warnings = [];
const read = (p) => JSON.parse(readFileSync(A(p), 'utf8'));

let manifest, palette;
try { manifest = read('manifest.json'); } catch (e) { console.error('✖ manifest.json is not valid JSON:', e.message); process.exit(1); }
try { palette = read('palette.json'); } catch (e) { console.error('✖ palette.json is not valid JSON:', e.message); process.exit(1); }

const lists = ['heads', 'bodies', 'eyes', 'mouths', 'noses', 'zodiac', 'backgrounds'];
const ROLES = ['primary', 'shade', 'highlight', 'skin'];
let fileCount = 0;

for (const key of lists) {
  const items = manifest[key];
  if (!Array.isArray(items) || !items.length) { errors.push(`"${key}" must be a non-empty array`); continue; }
  const seen = new Set();
  for (const a of items) {
    const where = `${key} → ${a.id ?? '(no id)'}`;
    if (!a.id) errors.push(`${where}: missing "id"`);
    if (seen.has(a.id)) errors.push(`${where}: duplicate id`);
    seen.add(a.id);
    if (!a.name) warnings.push(`${where}: missing "name" (shown in the UI)`);
    if (key === 'backgrounds' && !['image', 'svg', 'solid', 'transparent'].includes(a.type)) errors.push(`${where}: type must be image | svg | solid | transparent`);
    const needsFile = key !== 'noses' && !(key === 'backgrounds' && !['svg', 'image'].includes(a.type));
    if (a.thumbnail && !existsSync(A(a.thumbnail))) errors.push(`${where}: thumbnail not found: assets/${a.thumbnail}`);
    if (!a.file) { if (needsFile) errors.push(`${where}: missing "file"`); continue; }
    if (!existsSync(A(a.file))) { errors.push(`${where}: file not found: assets/${a.file}`); continue; }
    fileCount++;
    if (!a.file.endsWith('.svg')) {
      const kbs = readFileSync(A(a.file)).length / 1024;
      if (kbs > 400) warnings.push(`${where}: ${kbs.toFixed(0)} KB — run \`npm run assets\` to compress it`);
      continue;
    }
    const svg = readFileSync(A(a.file), 'utf8');
    const vb = svg.match(/viewBox\s*=\s*"([^"]+)"/);
    if (!vb) warnings.push(`${where}: no viewBox (export with "Responsive" or keep the artboard viewBox)`);
    if (/<script/i.test(svg)) warnings.push(`${where}: contains <script> (it will be stripped)`);
    if (/<image[^>]+href="(?!data:)/i.test(svg)) warnings.push(`${where}: links an external image — embed it or use vectors`);
    if (key === 'backgrounds' && vb) {
      const [, , w, h] = vb[1].trim().split(/[\s,]+/).map(Number);
      if (w !== h) warnings.push(`${where}: background artboard is ${w}×${h}; it will be cropped to a square`);
    }
    if (/<style|class=/.test(svg)) warnings.push(`${where}: still has CSS classes — run \`npm run assets\` (optimised files use plain attributes)`);
    if (key === 'heads') for (const k of ['neck', 'eyes', 'nose', 'mouth']) if (!Array.isArray(a.anchors?.[k])) errors.push(`${where}: anchors.${k} must be [x, y]`);
    if (key === 'bodies' && !Array.isArray(a.anchors?.neck)) errors.push(`${where}: anchors.neck must be [x, y]`);
    if (['heads', 'bodies'].includes(key)) {
      const keys = Object.keys(a.colors || {});
      const found = keys.filter(k => svg.toLowerCase().includes(k.toLowerCase()));
      if (!found.length && !/(mm[-_])?(primary|shade|highlight|skin)/.test(svg)) warnings.push(`${where}: no colour regions found (manifest "colors": ${JSON.stringify(a.colors || {})}) — the colour picker will not affect it`);
      for (const [k, role] of Object.entries(a.colors || {})) if (!Object.values(palette.colors?.[0]?.roles || {}).length || !(role in (palette.colors[0].roles))) warnings.push(`${where}: colour role "${role}" not defined in palette.json`);
    }
  }
}
for (const id of Object.keys(manifest.defaults || {})) {
  const slot = { head: 'heads', body: 'bodies', eyes: 'eyes', mouth: 'mouths', nose: 'noses', zodiac: 'zodiac', background: 'backgrounds' }[id];
  if (slot && !manifest[slot]?.some(a => a.id === manifest.defaults[id])) warnings.push(`defaults.${id}: "${manifest.defaults[id]}" not in ${slot} (first item will be used)`);
}
if (!Array.isArray(palette.colors) || !palette.colors.length) errors.push('palette.json: "colors" must be a non-empty array');
for (const c of palette.colors || []) for (const r of ROLES) if (!/^#[0-9a-f]{3,8}$/i.test(c.roles?.[r] || '')) warnings.push(`palette ${c.id}: role "${r}" missing or not a hex colour`);
if (!existsSync(A('fonts/fredoka-latin.woff2'))) errors.push('fonts/fredoka-latin.woff2 missing');

warnings.forEach(w => console.warn('⚠', w));
errors.forEach(e => console.error('✖', e));
console.log(`${errors.length ? '✖' : '✔'} ${fileCount} asset files checked · ${errors.length} error(s) · ${warnings.length} warning(s)`);
process.exit(errors.length ? 1 : 0);
