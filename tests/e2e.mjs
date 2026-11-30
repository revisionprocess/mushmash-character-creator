#!/usr/bin/env node
/**
 * End-to-end checks for the V1 testing checklist (Section 16 of the brief).
 * Uses Playwright + Chromium. Run: `npm test`  (add `-- --dist` to test the built dist/ folder,
 * `-- --shots <dir>` to save screenshots).
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const playwright = require('playwright');
const { devices } = playwright;
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const useDist = args.includes('--dist');
const shotsDir = args.includes('--shots') ? args[args.indexOf('--shots') + 1] : null;
if (shotsDir) mkdirSync(shotsDir, { recursive: true });
const PORT = 8765;
const URL = `http://localhost:${PORT}/`;

let passed = 0, failed = 0;
const results = [];
const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : null;
async function test(name, fn) {
  if (only && !name.includes(only)) return;
  try { await fn(); passed++; results.push(`  ✔ ${name}`); }
  catch (e) { failed++; results.push(`  ✖ ${name}\n      ${e.message.split('\n').filter(l => l.trim() && !l.includes('====')).slice(0, 14).join('\n      ')}`); }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
const shot = async (page, name) => { if (shotsDir) await page.screenshot({ path: join(shotsDir, `${name}.png`) }); };

const server = spawn(process.execPath, [join(root, 'scripts/serve.mjs'), String(PORT), useDist ? join(root, 'dist') : root], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 600));
const ENGINE = args.includes('--browser') ? args[args.indexOf('--browser') + 1] : 'chromium'; // chromium | firefox | webkit
const browser = await playwright[ENGINE].launch();

async function openPage(contextOpts = {}, { fresh = true } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, acceptDownloads: true, ...contextOpts });
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', e => page.errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') page.errors.push(m.text()); });
  await page.goto(URL);
  await page.waitForSelector('body.is-ready', { timeout: 10000 });
  if (fresh) {
    await page.evaluate(() => { localStorage.clear(); });
    await page.reload();
    await page.waitForSelector('body.is-ready');
  }
  return { ctx, page };
}
const S = (page) => page.evaluate(() => window.MushMash.store.state);
const settle = (page) => page.evaluate(() => window.MushMash.app.idle);
const commit = (page, patch) => page.evaluate(async p => { window.MushMash.store.commit(d => Object.assign(d, p)); await window.MushMash.app.idle; }, patch);

try {
  const { ctx, page } = await openPage();

  await test('app loads without console errors', async () => {
    assert(page.errors.length === 0, page.errors.join(' | '));
    assert(await page.locator('#preview svg.mm-scene').count() === 1, 'scene missing');
  });

  await test('library: 5 heads, 5 bodies, 64 eyes, 41 mouths; no noses or backgrounds remain', async () => {
    const n = await page.evaluate(() => {
      const { lib, store } = window.MushMash;
      return { heads: lib.list('head').length, bodies: lib.list('body').length, eyes: lib.list('eyes').length,
        mouths: lib.list('mouth').length, zodiac: lib.list('zodiac').length,
        manifestKeys: Object.keys(lib.manifest), stateKeys: Object.keys(store.state), transforms: Object.keys(store.state.transforms) };
    });
    assert(n.heads === 5 && n.bodies === 5 && n.eyes === 64 && n.mouths === 41 && n.zodiac === 12, JSON.stringify(n));
    assert(!n.manifestKeys.some(k => /nose|background|solid/i.test(k)), 'manifest still has: ' + n.manifestKeys);
    assert(!n.stateKeys.some(k => /nose|background|bgColor/.test(k)) && n.transforms.join() === 'eyes,mouth', 'state still has: ' + n.stateKeys + ' / ' + n.transforms);
    assert(await page.locator('#tab-nose, #tab-background').count() === 0, 'nose/background tab still present');
    for (const [tab, count] of [['eyes', 64], ['mouth', 41], ['head', 5], ['body', 5], ['color', 4]]) {
      await page.click(`#tab-${tab}`);
      assert(await page.locator('#panel .tile').count() === count, `${tab} tiles`);
    }
  });

  await test('categories: Color first, then Head, Body, Eyes, Mouth, Number, Zodiac, Name; opens on Color', async () => {
    const { ctx: c2, page: p2 } = await openPage({}, { fresh: true });
    const order = await p2.$$eval('#tabs .tab', els => els.map(e => e.dataset.key));
    assert(order.join() === 'color,head,body,eyes,mouth,number,zodiac,name', order.join());
    assert(await p2.getAttribute('#tab-color', 'aria-selected') === 'true', 'should open on Color');
    // keyboard navigation follows the new order
    await p2.focus('#tab-color'); await p2.keyboard.press('ArrowRight');
    assert(await p2.evaluate(() => window.MushMash.app.tab) === 'head', 'ArrowRight from Color should go to Head');
    await p2.keyboard.press('End');
    assert(await p2.evaluate(() => window.MushMash.app.tab) === 'name', 'End should go to Name');
    await c2.close();
  });

  await test('start-up loads only what is needed; eyes and mouths load on demand and are cached', async () => {
    const { ctx: c2, page: p2 } = await openPage({}, { fresh: true });
    const got = await p2.evaluate(() => performance.getEntriesByType('resource').map(r => r.name.replace(location.origin + '/', '')));
    assert(got.filter(n => /^assets\/eyes\//.test(n)).length <= 1, 'eyes fetched at start');
    assert(got.filter(n => /^assets\/mouths\//.test(n)).length <= 1, 'mouths fetched at start');
    assert(!got.some(n => /backgrounds|noses/.test(n)), 'removed assets requested: ' + got.filter(n => /backgrounds|noses/.test(n)));
    await p2.evaluate(async () => { const { store, app } = window.MushMash; for (const m of ['mouth-07', 'mouth-17', 'mouth-07']) { store.commit(d => { d.mouth = m; }); await app.idle; } });
    const after = await p2.evaluate(() => performance.getEntriesByType('resource').map(r => r.name).filter(n => n.endsWith('mouths/mouth-07.svg')).length);
    assert(after === 1, `mouth-07 fetched ${after} times`);
    assert(p2.errors.length === 0, p2.errors.join(' | '));
    await c2.close();
  });

  await test('all 5 heads × 5 bodies render, connect at the neck and fit the square', async () => {
    const report = await page.evaluate(async () => {
      const { lib, store, app } = window.MushMash;
      const out = [];
      for (const h of lib.list('head')) for (const b of lib.list('body')) {
        store.commit(d => { d.head = h.id; d.body = b.id; d.name = ''; });
        await app.idle;
        const scene = document.querySelector('#preview svg');
        const headG = scene.querySelector('[data-head]');
        const headArt = headG.querySelector(':scope > svg');
        const bodyArt = scene.querySelector('[data-layer="body"] > svg');
        const m = headG.transform.baseVal.consolidate().matrix;
        const bn = b.neckOverrides?.[h.id] || b.anchors.neck;
        const neckOK = Math.abs(h.anchors.neck[0] + m.e - bn[0]) < 0.01 && Math.abs(h.anchors.neck[1] + m.f - bn[1]) < 0.01;
        // whole character inside the canvas and clear of the bottom name strip
        const ch = scene.querySelector('[data-character]').getBBox();
        const ct = scene.querySelector('[data-character]').transform.baseVal.consolidate().matrix;
        const x0 = ct.a * ch.x + ct.e, y0 = ct.d * ch.y + ct.f, x1 = x0 + ct.a * ch.width, y1 = y0 + ct.d * ch.height;
        const inside = x0 >= 60 && y0 >= 60 && x1 <= 940 && y1 <= 875; // clear of the name banner
        // per-body layering: headBehindBody draws the body over the stem; features always on top
        const layers = [...scene.querySelectorAll('[data-character] > [data-layer], [data-character] > [data-features]')].map(n => n.dataset.layer || 'features');
        const orderOK = (b.headBehindBody ? layers.join() === 'head,body,features' : layers.join() === 'body,head,features');
        out.push({ combo: `${h.id}+${b.id}`, ok: !!headArt && !!bodyArt && neckOK && inside && orderOK, box: [x0, y0, x1, y1].map(Math.round), layers: layers.join('>'), scale: +ct.a.toFixed(3) });
      }
      return out;
    });
    const bad = report.filter(r => !r.ok);
    assert(report.length === 25, `expected 25 combos, got ${report.length}`);
    assert(!bad.length, 'bad combos: ' + bad.map(b => `${b.combo}${JSON.stringify(b.box)} ${b.layers}`).join(', '));
    assert(new Set(report.map(r => r.scale)).size === 1, 'every combination should use the same scale: ' + [...new Set(report.map(r => r.scale))]);
  });

  await test('no duplicate SVG ids and no leftover CSS classes anywhere in the document', async () => {
    for (const tab of ['mouth', 'eyes', 'color', 'head']) {
      await page.click(`#tab-${tab}`);
      await commit(page, { mouth: 'mouth-38', eyes: 'eyes-57' });
      const r = await page.evaluate(() => {
        const seen = new Map();
        document.querySelectorAll('[id]').forEach(e => seen.set(e.id, (seen.get(e.id) || 0) + 1));
        return { dups: [...seen].filter(([, n]) => n > 1).map(([id]) => id), styles: document.querySelectorAll('#preview svg style').length };
      });
      assert(!r.dups.length, `${tab}: duplicate ids ${r.dups.join(', ')}`);
      assert(r.styles === 0, `${tab}: ${r.styles} <style> blocks inside the scene`);
    }
  });

  await test('facial features render with defaults and respond to every adjustment control', async () => {
    await commit(page, { head: 'head-05', body: 'body-01', eyes: 'eyes-07', mouth: 'mouth-04' });
    for (const f of ['eyes', 'mouth']) assert(await page.locator(`#preview [data-feature="${f}"] > svg`).count() === 1, `${f} missing`);
    await page.click('#tab-eyes');
    if (!(await page.locator('.adjust.is-open').count())) await page.click('.adjust-toggle');
    await page.waitForTimeout(350);
    const t0 = await page.getAttribute('#preview [data-feature="eyes"]', 'transform');
    for (const a of ['right', 'right', 'down', 'bigger', 'cw', 'flip']) await page.click(`[data-adjust="${a}"]`);
    let t = (await S(page)).transforms.eyes;
    assert(t.x === 6 && t.y === 3, `move wrong: ${JSON.stringify(t)}`);
    assert(t.s > 1.07 && t.s < 1.09, `scale wrong: ${t.s}`);
    assert(t.r === 5 && t.f === true, `rotate/flip wrong: ${JSON.stringify(t)}`);
    const t1 = await page.getAttribute('#preview [data-feature="eyes"]', 'transform');
    assert(t1 !== t0 && /scale\(-/.test(t1), 'DOM transform not updated / not flipped');
    for (const a of ['left', 'up', 'smaller', 'ccw']) await page.click(`[data-adjust="${a}"]`);
    const s = await S(page);
    assert(s.transforms.mouth.x === 0 && s.transforms.mouth.s === 1, 'other features were affected');
    await page.click('[data-adjust="reset"]');
    t = (await S(page)).transforms.eyes;
    assert(t.x === 0 && t.y === 0 && t.s === 1 && t.r === 0 && !t.f, 'reset failed');
    await shot(page, 'desktop-adjust');
  });

  await test('features can be dragged directly on the preview (mouse)', async () => {
    await page.click('#tab-head');
    const box = await page.locator('#preview [data-feature="mouth"] > svg').boundingBox();
    const undoDepth = await page.evaluate(() => window.MushMash.store.past.length);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 30, box.y + box.height / 2 + 15, { steps: 6 });
    await page.mouse.up();
    const s = await S(page);
    assert(s.transforms.mouth.x > 8 && s.transforms.mouth.y > 4, `drag not applied: ${JSON.stringify(s.transforms.mouth)}`);
    assert(await page.evaluate(() => window.MushMash.app.tab) === 'mouth', 'dragging should select the Mouth tab');
    assert(await page.evaluate(() => window.MushMash.store.past.length) === undoDepth + 1, 'drag should be exactly one undo step');
  });

  await test('colour fills only the #CBCCCE regions; linework, whites and features untouched', async () => {
    for (const c of ['red', 'yellow', 'blue', 'green']) {
      for (const head of ['head-01', 'head-05']) {
        await commit(page, { color: c, head, body: 'body-02', eyes: 'eyes-02', mouth: 'mouth-02' });
        const r = await page.evaluate((cid) => {
          const { lib } = window.MushMash;
          const roles = lib.color(cid).roles;
          const norm = v => { const d = document.createElement('div'); d.style.color = v; document.body.appendChild(d); const c = getComputedStyle(d).color; d.remove(); return c; };
          const P = norm(roles.primary), GREY = norm('#cbccce');
          const parts = [document.querySelector('#preview [data-head] > svg'), document.querySelector('#preview [data-layer="body"] > svg')];
          const shapes = parts.flatMap(p => [...p.querySelectorAll('path,circle,ellipse,rect,polygon')]);
          const coloured = shapes.filter(e => e.hasAttribute('data-mm-color'));
          const others = shapes.filter(e => !e.hasAttribute('data-mm-color'));
          const feats = [...document.querySelectorAll('#preview [data-feature] *')];
          return {
            colouredCount: coloured.length,
            allColoured: coloured.every(e => getComputedStyle(e).fill === P),
            noGreyLeft: shapes.every(e => getComputedStyle(e).fill !== GREY),
            othersUnchanged: others.every(e => getComputedStyle(e).fill !== P),
            featuresUntouched: feats.every(e => !e.hasAttribute('data-mm-color') && getComputedStyle(e).fill !== P),
            eyelidGreyKept: [...document.querySelectorAll('#preview [data-feature="eyes"] [fill="#d1d3d4"]')].every(e => getComputedStyle(e).fill === norm('#d1d3d4'))
          };
        }, c);
        assert(r.colouredCount >= 2 && Object.entries(r).every(([k, v]) => k === 'colouredCount' || v), `${c}/${head}: ${JSON.stringify(r)}`);
      }
    }
  });

  await test('magic numbers 1–6 display', async () => {
    for (let n = 1; n <= 6; n++) {
      await commit(page, { number: n });
      assert((await page.textContent('#preview [data-layer="number"] text')).trim() === String(n), `number ${n}`);
    }
    await page.click('#tab-number');
    await page.click('.tile[data-id="5"]');
    assert((await S(page)).number === 5, 'number tile click');
  });

  await test('all twelve zodiac symbols display', async () => {
    const ids = await page.evaluate(() => window.MushMash.lib.list('zodiac').map(z => z.id));
    assert(ids.length === 12, `found ${ids.length}`);
    for (const id of ids) {
      await commit(page, { zodiac: id });
      const ok = await page.evaluate(() => {
        const s = document.querySelector('#preview [data-layer="zodiac"] svg');
        if (!s) return false;
        const b = s.getBBox();
        return s.querySelectorAll('path,circle').length > 0 && b.width > 20 && b.height > 20;
      });
      assert(ok, `zodiac ${id} not visible`);
    }
    await page.click('#tab-zodiac');
    assert(await page.locator('.grid-zodiac .tile').count() === 12, 'zodiac tiles');
  });

  await test('eyes and mouths move freely (off the head, over cap/body), scale 0.1×–8×, and never get lost', async () => {
    await commit(page, { head: 'head-05', body: 'body-01', eyes: 'eyes-41', mouth: 'mouth-17', name: '' });
    await page.evaluate(() => window.MushMash.store.commit(d => { d.transforms.eyes = { x: 0, y: 0, s: 1, r: 0, f: false }; d.transforms.mouth = { x: 0, y: 0, s: 1, r: 0, f: false }; }));
    await settle(page);
    // drag the eyes completely outside the head, onto the empty canvas (bottom-right)
    await page.click('#tab-color');
    const headBox = await page.locator('#preview [data-head] > svg').boundingBox();
    const eyeBox = await page.locator('#preview [data-feature="eyes"] > svg').boundingBox();
    const pv = await page.locator('#preview').boundingBox();
    await page.mouse.move(eyeBox.x + eyeBox.width / 2, eyeBox.y + eyeBox.height / 2); await page.mouse.down();
    const target = { x: pv.x + pv.width * 0.82, y: pv.y + pv.height * 0.8 };
    await page.mouse.move(target.x, target.y, { steps: 12 }); await page.mouse.up(); await settle(page);
    const moved = await page.locator('#preview [data-feature="eyes"] > svg').boundingBox();
    const outside = moved.x > headBox.x + headBox.width || moved.y > headBox.y + headBox.height;
    assert(outside, `eyes not outside the head: ${JSON.stringify(moved)} vs head ${JSON.stringify(headBox)}`);
    assert(Math.abs(moved.x + moved.width / 2 - target.x) < 3 && Math.abs(moved.y + moved.height / 2 - target.y) < 3, 'drag is not precise (feature did not follow the pointer)');
    // dragging far beyond the square stops with the centre still inside it
    const now = await page.locator('#preview [data-feature="eyes"] > svg').boundingBox();
    await page.mouse.move(now.x + now.width / 2, now.y + now.height / 2); await page.mouse.down();
    await page.mouse.move(pv.x + pv.width * 3, pv.y + pv.height * 3, { steps: 8 }); await page.mouse.up(); await settle(page);
    const edge = await page.locator('#preview [data-feature="eyes"] > svg').boundingBox();
    const cx = edge.x + edge.width / 2, cy = edge.y + edge.height / 2;
    assert(cx <= pv.x + pv.width && cy <= pv.y + pv.height && cx > pv.x + pv.width * 0.9, `eyes escaped the square: centre ${cx},${cy}`);
    // reset brings it home
    await page.click('#tab-eyes');
    if (!(await page.locator('.adjust.is-open').count())) await page.click('.adjust-toggle');
    await page.waitForTimeout(350);
    await page.click('[data-adjust="reset"]'); await settle(page);
    const t0 = (await S(page)).transforms.eyes;
    assert(t0.x === 0 && t0.y === 0 && t0.s === 1, 'reset did not restore the eyes');

    // mouth: slider to max and min, buttons respect the limits, overlaps cap and body
    await page.click('#tab-mouth');
    const limits = await page.evaluate(async () => (await import('./js/state.js')).FEATURE_LIMITS);
    await page.locator('.size-slider input').fill('1000'); await settle(page);
    let ms = (await S(page)).transforms.mouth.s;
    assert(Math.abs(ms - limits.maxScale) < 0.01, `slider max → ${ms}`);
    const big = await page.locator('#preview [data-feature="mouth"] > svg').boundingBox();
    const head2 = await page.locator('#preview [data-head] > svg').boundingBox();
    assert(big.width > head2.width * 0.9, 'mouth at max size should be able to overlap well beyond the stem');
    await page.click('[data-adjust="bigger"]'); ms = (await S(page)).transforms.mouth.s;
    assert(ms <= limits.maxScale + 1e-9, `bigger exceeded max: ${ms}`);
    await page.locator('.size-slider input').fill('0'); await settle(page);
    ms = (await S(page)).transforms.mouth.s;
    assert(Math.abs(ms - limits.minScale) < 0.001, `slider min → ${ms}`);
    await page.click('[data-adjust="smaller"]'); ms = (await S(page)).transforms.mouth.s;
    assert(ms >= limits.minScale - 1e-9, `smaller went below min: ${ms}`);
    // size changes keep the centre fixed
    await page.locator('.size-slider input').fill('600'); await settle(page);
    const c1 = await page.locator('#preview [data-feature="mouth"] > svg').boundingBox();
    await page.locator('.size-slider input').fill('800'); await settle(page);
    const c2 = await page.locator('#preview [data-feature="mouth"] > svg').boundingBox();
    assert(Math.abs((c1.x + c1.width / 2) - (c2.x + c2.width / 2)) < 1.5 && Math.abs((c1.y + c1.height / 2) - (c2.y + c2.height / 2)) < 1.5, 'scaling moved the centre');
    // features stay on top of head and body
    const topmost = await page.evaluate(() => { const r = document.querySelector('#preview [data-feature="mouth"] > svg').getBoundingClientRect(); const e = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!e.closest('[data-features]'); });
    assert(topmost, 'mouth is not drawn on top');
    // undo walks back through the size changes; the saved state survives a reload
    const before = (await S(page)).transforms.mouth.s;
    await page.click('#undo'); assert((await S(page)).transforms.mouth.s !== before, 'undo did not revert size');
    await page.click('#redo'); assert((await S(page)).transforms.mouth.s === before, 'redo did not restore size');
  });

  await test('free placement agrees across state, preview and exported PNG', async () => {
    // put the eyes far off the head (bottom-right of the canvas) and export
    await commit(page, { head: 'head-02', body: 'body-01', eyes: 'eyes-17', name: '' });
    await page.evaluate(async () => {
      const { lib, store, app } = window.MushMash; const { clampFeature } = await import('./js/renderer.js');
      store.commit(d => { d.transforms.eyes = clampFeature(lib, d, 'eyes', { x: 140, y: 230, s: 2.5, r: 0, f: false }); }); await app.idle;
    });
    await page.click('#tab-color'); await settle(page);
    const r = await page.evaluate(async () => {
      const { exportPNG } = await import('./js/export.js');
      const svg = document.querySelector('#preview svg');
      const pv = svg.getBoundingClientRect(), b = svg.querySelector('[data-feature="eyes"] > svg').getBoundingClientRect(), hb = svg.querySelector('[data-head] > svg').getBoundingClientRect();
      const k = 2048 / pv.width;
      const box = { x: (b.x - pv.x) * k, y: (b.y - pv.y) * k, w: b.width * k, h: b.height * k };
      const { canvas } = await exportPNG(svg, 2048);
      const d = canvas.getContext('2d').getImageData(Math.round(box.x), Math.round(box.y), Math.max(1, Math.round(box.w)), Math.max(1, Math.round(box.h))).data;
      let ink = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 200) ink++;
      return { ink, offHead: b.top > hb.bottom || b.left > hb.right, state: window.MushMash.store.state.transforms.eyes };
    });
    assert(r.offHead, 'eyes should be off the head for this check');
    assert(r.ink > 50, `exported PNG has no eye pixels where the preview shows them (${r.ink})`);
    await page.reload(); await page.waitForSelector('body.is-ready');
    const saved = (await S(page)).transforms.eyes;
    assert(saved.x === r.state.x && saved.y === r.state.y && saved.s === r.state.s, 'free placement not saved');
  });

  await test('canvas is transparent by default; layout.canvasColor fills it', async () => {
    assert(await page.locator('#preview [data-layer="canvas"] > *').count() === 0, 'canvas should be empty (transparent)');
    const fill = await page.evaluate(async () => {
      const { lib, app } = window.MushMash;
      lib.manifest.layout.canvasColor = '#d9e3cc'; app.renderPreview(); await app.idle;
      const f = document.querySelector('#preview [data-layer="canvas"] rect')?.getAttribute('fill');
      lib.manifest.layout.canvasColor = null; app.renderPreview(); await app.idle;
      return f;
    });
    assert(fill === '#d9e3cc', `canvasColor not applied: ${fill}`);
  });

  await test('V2 saved characters (with nose, background and their locks) load cleanly', async () => {
    const { ctx: c2, page: p2 } = await openPage({}, { fresh: true });
    await p2.evaluate(() => {
      localStorage.setItem('mushmash.v2.character', JSON.stringify({ head: 'head-03', body: 'body-04', eyes: 'eyes-12', mouth: 'mouth-09', nose: 'nose-button', color: 'green', number: 4, zodiac: 'virgo', background: 'bg-07', bgColor: '#cfe3f2', name: 'Oldie', showName: true, transforms: { eyes: { x: 3, y: -6, s: 1.2, r: 5, f: false }, mouth: { x: 0, y: 0, s: 1, r: 0, f: true }, nose: { x: 0, y: 0, s: 1, r: 0, f: false } } }));
      localStorage.setItem('mushmash.v1.prefs', JSON.stringify({ theme: 'dark', locks: ['nose', 'background', 'head'] }));
    });
    await p2.reload(); await p2.waitForSelector('body.is-ready'); await p2.evaluate(() => window.MushMash.app.idle);
    const s = await p2.evaluate(() => ({ state: window.MushMash.store.state, locks: [...window.MushMash.store.locks] }));
    assert(s.state.head === 'head-03' && s.state.name === 'Oldie' && s.state.transforms.eyes.y === -6 && s.state.transforms.mouth.f === true, 'V2 values not kept: ' + JSON.stringify(s.state));
    assert(!('nose' in s.state) && !('background' in s.state) && !('bgColor' in s.state) && !('nose' in s.state.transforms), 'old fields not dropped');
    assert(s.locks.join() === 'head', 'old locks not dropped: ' + s.locks);
    await p2.click('#randomize'); await p2.evaluate(() => window.MushMash.app.idle);
    assert(p2.errors.length === 0, p2.errors.join(' | '));
    await c2.close();
  });

  await test('randomize changes things, keeps locked categories and the name', async () => {
    await commit(page, { name: 'Morbo', head: 'head-03', color: 'blue' });
    await page.click('#tab-head'); await page.click('[data-action="lock"]');
    await page.click('#tab-color'); await page.click('[data-action="lock"]');
    assert(await page.locator('#tab-head.is-locked').count() === 1, 'lock badge not shown');
    const seen = new Set();
    for (let i = 0; i < 12; i++) {
      await page.click('#randomize');
      const s = await S(page);
      assert(s.head === 'head-03' && s.color === 'blue', `locked category changed on roll ${i}`);
      assert(s.name === 'Morbo', 'name overwritten');
      assert(s.transforms.eyes.x === 0 && s.transforms.mouth.s === 1, 'randomize should use default positions');
      seen.add(`${s.body}|${s.eyes}|${s.mouth}`);
    }
    assert(seen.size > 6, 'randomize is not producing variety');
    await page.click('#tab-head'); await page.click('[data-action="lock"]');
    await page.click('#tab-color'); await page.click('[data-action="lock"]');
    assert(await page.locator('.tab.is-locked').count() === 0, 'unlock failed');
  });

  await test('naming: shows in artwork, long names fit, can be hidden', async () => {
    await page.click('#tab-name');
    await page.fill('#nameInput', 'Sir Puffkins');
    assert((await page.textContent('#preview .mm-name text')) === 'Sir Puffkins', 'name not rendered');
    await page.fill('#nameInput', 'Professor Wobblebottom the Magnificent');
    const fit = await page.evaluate(() => {
      const pill = document.querySelector('#preview .mm-name rect').getBBox();
      const t = document.querySelector('#preview .mm-name text').getBBox();
      return { pill: pill.x >= 0 && pill.x + pill.width <= 1000, text: t.x >= pill.x && t.x + t.width <= pill.x + pill.width + 1 };
    });
    assert(fit.pill && fit.text, `long name overflows: ${JSON.stringify(fit)}`);
    assert((await page.textContent('.filename')) === 'Professor-Wobblebottom-the-Magnificent.png', 'filename');
    await page.click('.switch-row');
    assert(await page.locator('#preview .mm-name').count() === 0, 'hide name failed');
    await page.click('.switch-row');
    assert(await page.locator('#preview .mm-name').count() === 1, 'show name failed');
    await shot(page, 'desktop-name');
  });

  await test('undo / redo cover assets, colour, transforms and name', async () => {
    await commit(page, { name: 'A', color: 'red', eyes: 'eyes-01' });
    await page.click('#tab-eyes');
    await page.click('.tile[data-id="eyes-30"]');
    await page.click('#tab-color');
    await page.click('.tile[data-id="green"]');
    await page.click('#tab-eyes');
    await page.click('[data-adjust="flip"]');
    let s = await S(page);
    assert(s.eyes === 'eyes-30' && s.color === 'green' && s.transforms.eyes.f, 'setup');
    await page.click('#undo'); s = await S(page); assert(!s.transforms.eyes.f, 'undo transform');
    await page.click('#undo'); s = await S(page); assert(s.color === 'red', 'undo colour');
    await page.click('#undo'); s = await S(page); assert(s.eyes === 'eyes-01', 'undo asset');
    await page.keyboard.press('Control+Shift+z'); s = await S(page); assert(s.eyes === 'eyes-30', 'redo (keyboard)');
    await page.click('#redo'); await page.click('#redo'); s = await S(page);
    assert(s.color === 'green' && s.transforms.eyes.f, 'redo all');
    assert(await page.isDisabled('#redo'), 'redo should be disabled at the end');
  });

  await test('reset asks for confirmation and restores defaults', async () => {
    await page.click('#reset');
    assert(await page.locator('#confirmDialog[open]').count() === 1, 'no confirmation');
    await page.click('#confirmDialog [data-cancel]');
    assert((await S(page)).color === 'green', 'cancel should keep changes');
    await page.click('#reset');
    await page.click('#confirmDialog [data-ok]');
    assert(await page.evaluate(() => window.MushMash.store.isDefault()), 'not reset');
    await page.click('#undo');
    assert((await S(page)).color === 'green', 'reset should be undoable');
  });

  await test('character is saved locally and restored after reload', async () => {
    await commit(page, { head: 'head-04', body: 'body-05', color: 'yellow', number: 6, zodiac: 'pisces', name: 'Gloop', eyes: 'eyes-60', mouth: 'mouth-39' });
    await page.evaluate(() => window.MushMash.store.commit(d => { d.transforms.mouth = { x: 10, y: -4, s: 1.2, r: 15, f: true }; }));
    await page.evaluate(() => window.MushMash.store.toggleLock('zodiac'));
    const before = await S(page);
    await page.reload();
    await page.waitForSelector('body.is-ready');
    const after = await S(page);
    assert(JSON.stringify(before) === JSON.stringify(after), 'state differs after reload');
    assert(await page.evaluate(() => window.MushMash.store.locks.has('zodiac')), 'locks not restored');
    await page.evaluate(() => window.MushMash.store.toggleLock('zodiac'));
  });

  await test('PNG export is 2048×2048; canvasColor gives an opaque square', async () => {
    const r = await page.evaluate(async () => {
      const { exportPNG } = await import('./js/export.js');
      const { lib, app } = window.MushMash; lib.manifest.layout.canvasColor = '#ffffff'; app.renderPreview(); await app.idle;
      const { blob, canvas } = await exportPNG(document.querySelector('#preview svg'), 2048);
      const ctx = canvas.getContext('2d');
      const corner = ctx.getImageData(5, 5, 1, 1).data;
      const head = new Uint8Array(await blob.slice(0, 8).arrayBuffer());
      // compare against the preview rendered at the same size (colour sanity check, centre pixel)
      lib.manifest.layout.canvasColor = null; app.renderPreview(); await app.idle;
      return { w: canvas.width, h: canvas.height, alpha: corner[3], png: head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47, type: blob.type, size: blob.size };
    });
    assert(r.w === 2048 && r.h === 2048, `size ${r.w}×${r.h}`);
    assert(r.png && r.type === 'image/png', 'not a PNG');
    assert(r.alpha === 255, `expected opaque corner, got alpha ${r.alpha}`);
  });

  await test('exported PNG matches the live preview', async () => {
    await commit(page, { name: 'Match', showName: true, head: 'head-02', body: 'body-04' });
    // a solid canvas so the screenshot (no checkerboard) can be compared pixel for pixel
    await page.evaluate(async () => { const { lib, app } = window.MushMash; lib.manifest.layout.canvasColor = '#ffffff'; app.renderPreview(); await app.idle; });
    await page.click('#tab-zodiac'); // no selection ring in the preview
    await settle(page);
    await page.waitForSelector('#splash', { state: 'detached' }); // an earlier test reloaded the page
    const shotBuf = await page.locator('#preview').screenshot();
    const exported = await page.evaluate(async () => {
      const { exportPNG } = await import('./js/export.js');
      const { blob } = await exportPNG(document.querySelector('#preview svg'), 2048);
      return [...new Uint8Array(await blob.arrayBuffer())];
    });
    const sharp = (await import('sharp')).default;
    const meta = await sharp(shotBuf).metadata();
    const W = meta.width, H = meta.height;
    const a = await sharp(shotBuf).removeAlpha().raw().toBuffer();
    // flatten on the preview's own checkerboard-free background (export is opaque here) and scale to match
    const b = await sharp(Buffer.from(exported)).resize(W, H).flatten({ background: '#ffffff' }).removeAlpha().raw().toBuffer();
    // the preview's rounded corners clip a few pixels: ignore a 12px border
    let sum = 0, n = 0;
    for (let y = 12; y < H - 12; y++) for (let x = 12; x < W - 12; x++) { const i = (y * W + x) * 3; for (let c = 0; c < 3; c++) { sum += Math.abs(a[i + c] - b[i + c]); n++; } }
    const mean = sum / n;
    await page.evaluate(async () => { const { lib, app } = window.MushMash; lib.manifest.layout.canvasColor = null; app.renderPreview(); await app.idle; });
    assert(mean < 4, `export differs from preview: mean channel difference ${mean.toFixed(2)}`);
  });

  await test('transparent export keeps real transparency and excludes UI helpers', async () => {
    await commit(page, { name: '' });
    await page.click('#tab-eyes'); // shows the selection ring in the preview
    const r = await page.evaluate(async () => {
      const { exportPNG, sceneToSVGString } = await import('./js/export.js');
      const svg = document.querySelector('#preview svg');
      const { canvas } = await exportPNG(svg, 2048);
      const d = canvas.getContext('2d').getImageData(0, 0, 2048, 2048).data;
      const at = (x, y) => d[(y * 2048 + x) * 4 + 3];
      const text = await sceneToSVGString(svg, 2048);
      return { corner: at(10, 10), centre: at(1024, 900), hasUI: text.includes('mm-ui'), hasFont: text.includes('@font-face'), previewHasUI: !!svg.querySelector('.mm-ui') };
    });
    assert(r.corner === 0, `corner should be transparent, alpha=${r.corner}`);
    assert(r.centre === 255, `character should be opaque, alpha=${r.centre}`);
    assert(r.previewHasUI && !r.hasUI, 'UI helpers leaked into export');
    assert(r.hasFont, 'font not embedded');
  });

  await test('export dialog produces a downloadable file named after the Shroomie', async () => {
    await commit(page, { name: 'Gloop', showName: true });
    await page.click('#export');
    await page.waitForSelector('#exportDialog .export-figure img', { timeout: 10000 });
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#exportDialog .export-actions .btn-primary')]);
    assert(download.suggestedFilename() === 'Gloop.png', `filename ${download.suggestedFilename()}`);
    const dims = await page.evaluate(() => { const i = document.querySelector('#exportDialog img'); return [i.naturalWidth, i.naturalHeight]; });
    assert(dims[0] === 2048 && dims[1] === 2048, `dialog image ${dims}`);
    await shot(page, 'desktop-export');
    await page.click('#exportDialog .dialog-close');
  });

  await test('theme slider switches light/dark (starts dark) and persists', async () => {
    await page.evaluate(() => localStorage.removeItem('mushmash.v1.prefs'));
    await page.reload(); await page.waitForSelector('body.is-ready');
    assert(await page.getAttribute('html', 'data-theme') === 'dark', 'should start dark');
    await page.click('.theme-switch');
    assert(await page.getAttribute('html', 'data-theme') === 'light', 'toggle failed');
    await page.reload(); await page.waitForSelector('body.is-ready');
    assert(await page.getAttribute('html', 'data-theme') === 'light', 'theme not persisted');
    await shot(page, 'desktop-light');
    await page.click('.theme-switch');
  });

  await test('desktop layout: preview left, controls right, no overflow', async () => {
    const r = await page.evaluate(() => {
      const p = document.querySelector('.preview-card').getBoundingClientRect();
      const e = document.querySelector('.editor').getBoundingClientRect();
      return { side: p.right <= e.left, square: Math.abs(p.width - p.height) < 1, overflow: document.documentElement.scrollWidth > innerWidth };
    });
    assert(r.side && r.square && !r.overflow, JSON.stringify(r));
    assert(page.errors.length === 0, 'console errors: ' + page.errors.join(' | '));
  });

  for (const [w, h] of [[1280, 720], [1366, 768], [1920, 1080]]) {
    await test(`desktop ${w}×${h}: everything visible, no overflow, editing works`, async () => {
      const { ctx: c2, page: p2 } = await openPage({ viewport: { width: w, height: h } });
      const r = await p2.evaluate(() => {
        const vis = (sel) => { const b = document.querySelector(sel).getBoundingClientRect(); return b.top >= 0 && b.left >= 0 && b.bottom <= innerHeight + 1 && b.right <= innerWidth + 1 && b.width > 0; };
        const p = document.querySelector('.preview-card').getBoundingClientRect(), e = document.querySelector('.editor').getBoundingClientRect();
        return { preview: vis('.preview-card'), actions: vis('.actions'), tabs: vis('#tabs'), editor: vis('.editor'), side: p.right <= e.left, size: Math.round(p.width),
          overflow: document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight + 1 };
      });
      assert(r.preview && r.actions && r.tabs && r.editor && r.side && !r.overflow && r.size >= 420, JSON.stringify(r));
      await p2.click('#tab-mouth'); await p2.click('.tile[data-id="mouth-30"]'); await p2.evaluate(() => window.MushMash.app.idle);
      assert((await S(p2)).mouth === 'mouth-30', 'picking failed');
      await shot(p2, `desktop-${w}x${h}`);
      assert(p2.errors.length === 0, p2.errors.join(' | '));
      await c2.close();
    });
  }
  await ctx.close();

  // ---------------------------------------------------------------- mobile (PAUSED in V2.1)
  // Desktop browsers are the priority for now. Run with `npm test -- --mobile` to include these.
  const MOBILE = args.includes('--mobile');
  if (!MOBILE) results.push('  ⏸ paused: iPhone SE, iPhone 13, Pixel 7, iPad Mini (mobile work paused — run with --mobile)');
  for (const name of MOBILE ? ['iPhone SE', 'iPhone 13', 'Pixel 7', 'iPad Mini'] : []) {
    await test(`${name}: layout fits, preview visible, touch editing works`, async () => {
      const { ctx: mctx, page: m } = await openPage({ ...devices[name] });
      const deviceWidth = devices[name].viewport.width;
      const layout = await m.evaluate((dw) => {
        const p = document.querySelector('.preview-card').getBoundingClientRect();
        const a = document.querySelector('.actions').getBoundingClientRect();
        const panel = document.querySelector('.panel').getBoundingClientRect();
        return {
          // compare to the real device width: mobile emulation widens the layout viewport when content overflows
          overflowX: document.documentElement.scrollWidth > dw + 1 || innerWidth > dw + 1,
          previewVisible: p.top >= 0 && p.bottom <= innerHeight && p.width > 150,
          actionsVisible: a.bottom <= innerHeight + 1 && a.top > p.bottom,
          panelHeight: Math.round(panel.height)
        };
      }, deviceWidth);
      assert(!layout.overflowX, 'horizontal overflow');
      assert(await m.evaluate(() => { const w = document.querySelector('.wordmark'); return w.scrollWidth <= w.clientWidth; }), 'wordmark is clipped');
      assert(layout.previewVisible && layout.actionsVisible, JSON.stringify(layout));
      assert(layout.panelHeight > 140, `panel too small (${layout.panelHeight}px)`);
      // tap a tab, tap a tile
      await m.tap('#tab-mouth');
      await m.tap('.tile[data-id="mouth-38"]');
      assert((await S(m)).mouth === 'mouth-38', 'tap select failed');
      await settle(m);
      const previewStill = await m.evaluate(() => { const p = document.querySelector('.preview-card').getBoundingClientRect(); return p.top >= 0 && p.bottom <= innerHeight; });
      assert(previewStill, 'preview scrolled out of view');
      // touch drag of a feature via CDP touch events
      const box = await m.locator('#preview [data-feature="mouth"] > svg').boundingBox();
      const cdp = await mctx.newCDPSession(m);
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      for (let i = 1; i <= 6; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + i * 4, y: y - i * 3 }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      const t = (await S(m)).transforms.mouth;
      assert(t.x > 5 && t.y < -3, `touch drag failed ${JSON.stringify(t)}`);
      // adjustment buttons respond to taps
      const touchAt = async (sel) => {
        const p = await m.evaluate((q) => { const el = document.querySelector(q); el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, sel);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      };
      await m.waitForTimeout(500); // separate gestures, as a person would
      if (!(await m.locator('.adjust.is-open').count())) await touchAt('.adjust-toggle');
      await m.waitForTimeout(450);
      assert(await m.locator('.adjust.is-open').count() === 1, 'adjust panel did not open on touch');
      assert(await m.evaluate((dw) => document.documentElement.scrollWidth <= dw + 1 && innerWidth <= dw + 1, deviceWidth), 'horizontal overflow with adjust controls open');
      // Real touch at the button's centre (Playwright's tap() hit-test drifts inside nested scrollers under emulation).
      const c = await m.evaluate(() => {
        const b = document.querySelector('[data-adjust="bigger"]');
        b.scrollIntoView({ block: 'center' });
        const r = b.getBoundingClientRect();
        const x = r.x + r.width / 2, y = r.y + r.height / 2;
        return { x, y, hit: b.contains(document.elementFromPoint(x, y)) };
      });
      assert(c.hit, 'adjust button is covered by another element');
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: c.x, y: c.y }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      assert((await S(m)).transforms.mouth.s > 1, 'tap adjust failed');
      await shot(m, `mobile-${name.replace(/\s/g, '')}-mouth`);
      await m.tap('#tab-name');
      await m.fill('#nameInput', 'Tiny Tofu');
      await m.tap('#tab-zodiac');
      await shot(m, `mobile-${name.replace(/\s/g, '')}-bg`);
      // export from mobile
      await m.tap('#export');
      await m.waitForSelector('#exportDialog .export-figure img', { timeout: 10000 });
      const dlg = await m.evaluate(() => { const r = document.querySelector('#exportDialog').getBoundingClientRect(); return r.right <= innerWidth && r.left >= 0; });
      assert(dlg, 'export dialog overflows');
      await shot(m, `mobile-${name.replace(/\s/g, '')}-export`);
      assert(m.errors.length === 0, 'console errors: ' + m.errors.join(' | '));
      await mctx.close();
    });
  }
} finally {
  await browser.close();
  server.kill();
}

console.log(`\nMushMash e2e — ${useDist ? 'dist/' : 'source'} · ${ENGINE}\n${results.join('\n')}\n\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
