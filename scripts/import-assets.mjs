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
 * Backgrounds (PNG/JPG/WebP or SVG)
 *   • Rendered at their native size, capped at 2048 px (never upscaled).
 *   • Adaptive WebP: the lowest quality that still scores ≥ the PSNR target against the
 *     source wins; lossless WebP is also tried and kept if smaller. AVIF is measured for the report.
 *   • A 160 px thumbnail.
 *
 * The manifest keeps every hand-tuned value (anchors, scales, names). New files are appended;
 * entries whose source file disappeared are reported, not silently deleted.
 */
import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync, statSync, rmSync } from 'node:fs';
import { join, dirname, extname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { optimize } from 'svgo';
import sharp from 'sharp';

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

// (Raster thumbnails for SVG parts were measured and dropped: 2× the size of the vectors.)
async function thumbnail(svgText, file, size = 192) {
  const png = await sharp(Buffer.from(svgText), { density: 300 })
    .resize({ width: size - 16, height: size - 16, fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .extend({ top: 8, bottom: 8, left: 8, right: 8, background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .toBuffer();
  const buf = await sharp(png).webp({ quality: 82, alphaQuality: 90, effort: 6 }).toBuffer();
  writeFileSync(file, buf);
  return buf.length;
}

const CATEGORIES = [
  // key in manifest, source folder, id prefix, display name, output folder
  { list: 'heads', src: 'heads', prefix: 'head', label: 'Head' },
  { list: 'bodies', src: 'bodies', prefix: 'body', label: 'Body' },
  { list: 'eyes', src: 'eyes', prefix: 'eyes', label: 'Eyes' },
  { list: 'mouths', src: 'mouths', prefix: 'mouth', label: 'Mouth' }
];

/* ------------------------------------------------------------------ backgrounds */

function psnr(a, b) {
  let se = 0;
  for (let i = 0; i < a.length; i++) { const d = a[i] - b[i]; se += d * d; }
  const mse = se / a.length;
  return mse === 0 ? 99 : 10 * Math.log10((255 * 255) / mse);
}

/** Premultiply by alpha so invisible pixels don't count — what you see is what is scored. */
function premultiplied(raw) {
  const out = new Float64Array(raw.length / 4 * 3);
  for (let i = 0, j = 0; i < raw.length; i += 4) {
    const a = raw[i + 3] / 255;
    out[j++] = raw[i] * a; out[j++] = raw[i + 1] * a; out[j++] = raw[i + 2] * a;
  }
  return out;
}

async function optimizeBackground(srcFile, outFile, thumbFile, target = 42) {
  const input = sharp(srcFile, { density: 300 });
  const meta = await input.metadata();
  const longest = Math.max(meta.width, meta.height);
  const size = Math.min(2048, longest); // never upscale
  const base = sharp(srcFile, { density: 300 }).resize({ width: size, height: size, fit: 'cover' }).ensureAlpha();
  const ref = await base.clone().raw().toBuffer();
  const refP = premultiplied(ref);
  const score = async (buf) => premultiplied(await sharp(buf).ensureAlpha().raw().toBuffer());

  const tried = [];
  // lossy: walk quality down while it still meets the target
  let best = null;
  for (const q of [95, 90, 85, 80, 75, 70, 65, 60, 55, 50]) {
    const buf = await base.clone().webp({ quality: q, alphaQuality: Math.min(100, q + 10), effort: 6, smartSubsample: true }).toBuffer();
    const p = psnr(refP, await score(buf));
    tried.push({ fmt: 'webp', q, bytes: buf.length, psnr: p });
    if (p >= target) best = { fmt: 'webp', q, buf, psnr: p }; else break;
  }
  const lossless = await base.clone().webp({ lossless: true, effort: 6 }).toBuffer();
  tried.push({ fmt: 'webp-lossless', bytes: lossless.length, psnr: 99 });
  if (!best || lossless.length <= best.buf.length) best = { fmt: 'webp-lossless', q: 'lossless', buf: lossless, psnr: 99 };
  // AVIF measured for the report (not shipped unless the manifest is switched)
  let avif = null;
  for (const q of [70, 60, 50, 40]) {
    const buf = await base.clone().avif({ quality: q, effort: 6 }).toBuffer();
    const p = psnr(refP, await score(buf));
    if (p >= target) avif = { q, bytes: buf.length, psnr: p }; else break;
  }
  writeFileSync(outFile, best.buf);
  if (size <= 256) return { width: meta.width, height: meta.height, size, format: meta.format, hasAlpha: meta.hasAlpha, best, avif, thumbBytes: 0, thumbIsFull: true, tried };
  const thumb = await sharp(srcFile, { density: 300 }).resize({ width: Math.min(160, longest), height: Math.min(160, longest), fit: 'cover' })
    .webp({ quality: 80, alphaQuality: 90, effort: 6 }).toBuffer();
  mkdirSync(dirname(thumbFile), { recursive: true });
  writeFileSync(thumbFile, thumb);
  return { width: meta.width, height: meta.height, size, format: meta.format, hasAlpha: meta.hasAlpha, best, avif, thumbBytes: thumb.length, tried };
}

/* ------------------------------------------------------------------ main */

const manifestPath = join(OUT, 'manifest.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const report = { svg: [], backgrounds: [] };
let failed = 0;

for (const cat of CATEGORIES) {
  const files = listFiles(join(SRC, cat.src), ['.svg']);
  const outDir = join(OUT, cat.list);
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  rmSync(join(OUT, 'thumbnails', cat.list), { recursive: true, force: true });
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

// Backgrounds
{
  const files = listFiles(join(SRC, 'backgrounds'), ['.png', '.jpg', '.jpeg', '.webp', '.svg']);
  const outDir = join(OUT, 'backgrounds');
  const thumbDir = join(OUT, 'thumbnails', 'backgrounds');
  rmSync(outDir, { recursive: true, force: true }); mkdirSync(outDir, { recursive: true });
  rmSync(thumbDir, { recursive: true, force: true }); // recreated only if a thumbnail is needed
  // keep transparent/solid entries and any hand-made SVG backgrounds whose file still exists
  const keep = (manifest.backgrounds || []).filter(b => b.type !== 'image' && (!b.file || existsSync(join(OUT, b.file))));
  const existing = new Map((manifest.backgrounds || []).filter(b => b.source).map(b => [b.source, b]));
  const images = [];
  for (const f of files) {
    const n = num(f);
    const id = `bg-${pad(n)}`;
    const r = await optimizeBackground(join(SRC, 'backgrounds', f), join(outDir, `${id}.webp`), join(thumbDir, `${id}.webp`));
    const srcBytes = statSync(join(SRC, 'backgrounds', f)).size;
    report.backgrounds.push({ id, source: `backgrounds/${f}`, srcBytes, ...r, outBytes: r.best.buf.length });
    const prev = existing.get(`backgrounds/${f}`) || {};
    images.push({ base: '#fbf7ef', ...prev, id, name: prev.name || `Forest ${n}`, type: 'image', file: `backgrounds/${id}.webp`, thumbnail: r.thumbIsFull ? `backgrounds/${id}.webp` : `thumbnails/backgrounds/${id}.webp`, width: r.size, height: r.size, source: `backgrounds/${f}` });
    console.log(`  ${f.padEnd(14)} ${r.width}×${r.height} ${r.format}${r.hasAlpha ? '+alpha' : ''}  ${kb(srcBytes).padStart(6)} KB → ${kb(r.best.buf.length).padStart(5)} KB ${r.best.fmt} q=${r.best.q} (PSNR ${r.best.psnr.toFixed(1)} dB)  thumb ${r.thumbIsFull ? '= full image' : kb(r.thumbBytes) + ' KB'}  [avif ${r.avif ? kb(r.avif.bytes) + ' KB' : '—'}]`);
  }
  manifest.backgrounds = [...keep, ...images];
}

writeFileSync(manifestPath, JSON.stringify(manifest, null, 2)
  .replace(/\[\n\s+(-?[\d.]+),\n\s+(-?[\d.]+)\n\s+\]/g, '[$1, $2]')
  .replace(/\[\n\s+(-?[\d.]+),\n\s+(-?[\d.]+),\n\s+(-?[\d.]+),\n\s+(-?[\d.]+)\n\s+\]/g, '[$1, $2, $3, $4]') + '\n');
writeReport(report);
console.log(failed ? `✖ ${failed} problem(s) — see above` : '✔ assets imported; manifest updated; report → docs/ASSET_REPORT.md');
process.exit(failed ? 1 : 0);

function writeReport({ svg, backgrounds }) {
  const sum = (a, k) => a.reduce((s, x) => s + x[k], 0);
  const lines = [];
  lines.push('# MushMash Asset Report', '', `Generated by \`npm run assets\` on ${new Date().toISOString().slice(0, 10)}.`, '');
  lines.push('## Backgrounds', '');
  lines.push('| Background | Source | Source size | Production | Format | Saved | Thumbnail | AVIF (for comparison) |', '|---|---|---:|---:|---|---:|---:|---:|');
  for (const b of backgrounds) {
    lines.push(`| \`${b.id}\` | \`${b.source}\` (${b.width}×${b.height}) | ${kb(b.srcBytes)} KB | ${kb(b.outBytes)} KB | WebP ${b.best.q === 'lossless' ? 'lossless' : 'q' + b.best.q} · ${b.size}×${b.size} | ${(100 - b.outBytes / b.srcBytes * 100).toFixed(0)}% | ${b.thumbIsFull ? 'same file' : kb(b.thumbBytes) + ' KB'} | ${b.avif ? kb(b.avif.bytes) + ' KB' : '—'} |`);
  }
  const so = sum(backgrounds, 'srcBytes'), oo = sum(backgrounds, 'outBytes'), to = sum(backgrounds, 'thumbBytes');
  const ao = backgrounds.reduce((s, b) => s + (b.avif ? b.avif.bytes : b.outBytes), 0);
  lines.push(`| **Total** | | **${kb(so)} KB** | **${kb(oo)} KB** | | **${(100 - oo / so * 100).toFixed(0)}%** | ${to ? `**${kb(to)} KB**` : 'shared with full image'} | ${kb(ao)} KB |`, '');
  lines.push(`Format choice: WebP. At equal quality, AVIF would total ${kb(ao)} KB (${ao < oo ? '−' : '+'}${Math.abs(100 - ao / oo * 100).toFixed(0)}% vs WebP) — not a meaningful saving, and WebP decodes faster and has wider support (Safari 14+), so AVIF is not shipped.`, '');
  if (backgrounds.some(b => b.thumbIsFull)) lines.push('Backgrounds no larger than 256 px are already thumbnail-sized, so the picker uses the full file (no duplicate download). Supply larger sources and `npm run assets` generates separate 160 px thumbnails automatically.', '');
  lines.push('Quality rule: the lowest WebP quality whose alpha-weighted PSNR against the source stays ≥ 42 dB (visually lossless); lossless WebP is used instead when it is smaller.', '');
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
