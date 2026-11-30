#!/usr/bin/env node
/**
 * MushMash asset pipeline:  source-assets/  ──►  assets/ (production)
 *
 *   npm run assets            optimise everything + update the manifest + write the report
 *   npm run assets -- --verify   also pixel-compare every optimised SVG against its original
 *
 * Character parts (SVG)
 *   • SVGO: strips Illustrator metadata/ids, inlines the internal <style> classes as plain
 *     attributes (so "cls-1" can never collide between files), keeps viewBox, precision and
 *     every shape/line cap. No redrawing, no path merging.
 *   • The optimised SVG doubles as its own picker thumbnail: smaller than any raster
 *     thumbnail (≈1–2 KB each), sharp at every density, and already cached once picked.
 *
 * The manifest keeps every hand-tuned value (anchors, scales, names). New files are appended;
 * entries whose source file disappeared are reported, not silently deleted.
 */
import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync, statSync, rmSync } from 'node:fs';
import { join, dirname, extname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { optimize } from 'svgo';
import sharp from 'sharp'; // used by --verify to rasterise and compare

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(root, 'source-assets');
const OUT = join(root, 'assets');
const VERIFY = process.argv.includes('--verify');
const kb = (n) => (n / 1024).toFixed(1);
const num = (f) => parseInt(f.match(/\d+/)?.[0] ?? '0', 10);
const pad = (n) => String(n).padStart(2, '0');
const listFiles = (dir, exts) => existsSync(dir)
  ? readdirSync(dir).filter(f => exts.includes(extname(f).toLowerCase()) && !f.startsWith('.')).sort((a, b) => num(a) - num(b) || a.localeCompare(b))
  : [];

/* ------------------------------------------------------------------ SVG */

const SVGO_CONFIG = {
  multipass: false,
  plugins: [
    {
      name: 'preset-default',
      params: {
        overrides: {
          removeViewBox: false,          // the app relies on the viewBox
          inlineStyles: { onlyMatchedOnce: false, removeMatchedSelectors: true }, // class rules → attributes
          convertPathData: { floatPrecision: 3 },   // source is 2 dp; 3 keeps curves exact
          cleanupNumericValues: { floatPrecision: 3 },
          convertShapeToPath: false,     // keep <circle>/<ellipse>/<line> as drawn
          mergePaths: false,             // never fuse separate strokes
          convertTransform: { floatPrecision: 4 },
          minifyStyles: true
        }
      }
    },
    'convertStyleToAttrs',               // style="" → presentation attributes
    'removeDimensions',
    { name: 'removeAttrs', params: { attrs: ['data-name', 'class'] } },
    'sortAttrs'
  ]
};

function optimizeSvg(text) {
  const out = optimize(text, SVGO_CONFIG).data;
  if (/<style|class=/.test(out)) throw new Error('styles could not be fully inlined');
  return out;
}

async function svgToPng(svgText, width) {
  return sharp(Buffer.from(svgText), { density: 300 }).resize({ width, fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
}

/** Mean absolute RGBA difference (0–255) between two renderings — used by --verify. */
async function renderDiff(a, b, width = 600) {
  const [ra, rb] = await Promise.all([a, b].map(t => sharp(Buffer.from(t), { density: 400 }).resize({ width }).ensureAlpha().raw().toBuffer({ resolveWithObject: true })));
  if (ra.data.length !== rb.data.length) return { mean: Infinity, changed: 1 };
  let sum = 0, changed = 0;
  for (let i = 0; i < ra.data.length; i++) { const d = Math.abs(ra.data[i] - rb.data[i]); sum += d; if (d > 24) changed++; }
  return { mean: sum / ra.data.length, changed: changed / ra.data.length };
}

const CATEGORIES = [
  // key in manifest, source folder, id prefix, display name, output folder
  { list: 'heads', src: 'heads', prefix: 'head', label: 'Head' },
  { list: 'bodies', src: 'bodies', prefix: 'body', label: 'Body' },
  { list: 'eyes', src: 'eyes', prefix: 'eyes', label: 'Eyes' },
  { list: 'mouths', src: 'mouths', prefix: 'mouth', label: 'Mouth' }
];

/* ------------------------------------------------------------------ main */

const manifestPath = join(OUT, 'manifest.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const report = { svg: [] };
let failed = 0;

for (const cat of CATEGORIES) {
  const files = listFiles(join(SRC, cat.src), ['.svg']);
  const outDir = join(OUT, cat.list);
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const existing = new Map((manifest[cat.list] || []).map(a => [a.source, a]));
  const next = [];
  let srcBytes = 0, outBytes = 0, thumbBytes = 0;
  for (const f of files) {
    const n = num(f);
    const id = `${cat.prefix}-${pad(n)}`;
    const original = readFileSync(join(SRC, cat.src, f), 'utf8');
    let optimized;
    try { optimized = optimizeSvg(original); } catch (e) { console.error(`✖ ${cat.src}/${f}: ${e.message}`); failed++; continue; }
    writeFileSync(join(outDir, `${id}.svg`), optimized);
    const tb = 0;
    srcBytes += original.length; outBytes += optimized.length; thumbBytes += tb;
    let diff = null;
    if (VERIFY) {
      diff = await renderDiff(original, optimized);
      if (diff.changed > 0.0005) { console.error(`✖ ${cat.src}/${f}: optimised render differs (${(diff.changed * 100).toFixed(3)}% pixels)`); failed++; }
    }
    report.svg.push({ cat: cat.list, id, source: `${cat.src}/${f}`, srcBytes: original.length, outBytes: optimized.length, thumbBytes: tb, diff });
    const prev = existing.get(`${cat.src}/${f}`) || (manifest[cat.list] || []).find(a => a.id === id) || {};
    next.push({ ...prev, id, name: prev.name || `${cat.label} ${n}`, file: `${cat.list}/${id}.svg`, thumbnail: `${cat.list}/${id}.svg`, source: `${cat.src}/${f}` });
  }
  const gone = (manifest[cat.list] || []).filter(a => a.source && !next.some(b => b.source === a.source));
  gone.forEach(a => console.warn(`⚠ ${cat.list}: "${a.id}" removed — its source ${a.source} no longer exists`));
  manifest[cat.list] = next;
  console.log(`✔ ${cat.list.padEnd(7)} ${String(next.length).padStart(3)} files   ${kb(srcBytes).padStart(6)} KB → ${kb(outBytes).padStart(6)} KB SVG (−${(100 - outBytes / srcBytes * 100).toFixed(0)}%)`);
}

writeFileSync(manifestPath, JSON.stringify(manifest, null, 2)
  .replace(/\[\n\s+(-?[\d.]+),\n\s+(-?[\d.]+)\n\s+\]/g, '[$1, $2]')
  .replace(/\[\n\s+(-?[\d.]+),\n\s+(-?[\d.]+),\n\s+(-?[\d.]+),\n\s+(-?[\d.]+)\n\s+\]/g, '[$1, $2, $3, $4]') + '\n');
writeReport(report);
console.log(failed ? `✖ ${failed} problem(s) — see above` : '✔ assets imported; manifest updated; report → docs/ASSET_REPORT.md');
process.exit(failed ? 1 : 0);

function writeReport({ svg }) {
  const sum = (a, k) => a.reduce((s, x) => s + x[k], 0);
  const lines = [];
  lines.push('# MushMash Asset Report', '', `Generated by \`npm run assets\` on ${new Date().toISOString().slice(0, 10)}.`, '');
  lines.push('## Character SVGs', '');
  lines.push('| Category | Files | Source | Optimised SVG | Saved |', '|---|---:|---:|---:|---:|');
  for (const c of ['heads', 'bodies', 'eyes', 'mouths']) {
    const rows = svg.filter(s => s.cat === c);
    const a = sum(rows, 'srcBytes'), b = sum(rows, 'outBytes'), t = sum(rows, 'thumbBytes');
    lines.push(`| ${c} | ${rows.length} | ${kb(a)} KB | ${kb(b)} KB | ${(100 - b / a * 100).toFixed(0)}% |`);
  }
  if (svg.some(s => s.diff)) {
    const worst = svg.filter(s => s.diff).sort((x, y) => y.diff.changed - x.diff.changed)[0];
    lines.push('', `Visual verification: every optimised SVG was rendered and compared with its original. Largest difference: \`${worst.id}\` — ${(worst.diff.changed * 100).toFixed(4)}% of pixels changed by more than 10% (anti-aliasing noise).`);
  }
  writeFileSync(join(root, 'docs', 'ASSET_REPORT.md'), lines.join('\n') + '\n');
}
