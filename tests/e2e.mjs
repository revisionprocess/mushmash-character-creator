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
        const neckOK = Math.abs(h.anchors.neck[0] + m.e - bn[0]) < 0.01 && Math.abs(h.anchors.neck[1] + m.f - bn[1] - (b.headOffsetY || 0)) < 0.01;
        // whole character inside the canvas and clear of the bottom name strip
        const ch = scene.querySelector('[data-character]').getBBox();
        const ct = scene.querySelector('[data-character]').transform.baseVal.consolidate().matrix;
        const x0 = ct.a * ch.x + ct.e, y0 = ct.d * ch.y + ct.f, x1 = x0 + ct.a * ch.width, y1 = y0 + ct.d * ch.height;
        const inside = x0 >= 60 && y0 >= 60 && x1 <= 940 && y1 <= 875; // clear of the name banner
        // layering: body behind head for every combination; features always on top
        const layers = [...scene.querySelectorAll('[data-character] > [data-layer], [data-character] > [data-features]')].map(n => n.dataset.layer || 'features');
        const orderOK = layers.join() === 'body,head,features';
        out.push({ combo: `${h.id}+${b.id}`, ok: !!headArt && !!bodyArt && neckOK && inside && orderOK, box: [x0, y0, x1, y1].map(Math.round), layers: layers.join('>'), scale: +ct.a.toFixed(3) });
      }
      return out;
    });
    const bad = report.filter(r => !r.ok);
    assert(report.length === 25, `expected 25 combos, got ${report.length}`);
    assert(!bad.length, 'bad combos: ' + bad.map(b => `${b.combo}${JSON.stringify(b.box)} ${b.layers}`).join(', '));
    assert(new Set(report.map(r => r.scale)).size === 1, 'every combination should use the same scale: ' + [...new Set(report.map(r => r.scale))]);
  });

  await test('V5 chibi fit: Butterfly/Lotus/Meditator heads sit lower; Prowler/Brawler unchanged; faces move with the head', async () => {
    const r = await page.evaluate(async () => {
      const { lib, store, app } = window.MushMash; const out = {};
      store.commit(d => { d.transforms.eyes = { x: 7, y: -4, s: 1.3, r: 8, f: true, sp: 0.3 }; d.transforms.mouth = { x: -2, y: 5, s: 0.9, r: -6, f: false, sp: 0 }; });
      for (const b of lib.list('body')) for (const h of lib.list('head')) {
        store.commit(d => { d.body = b.id; d.head = h.id; }); await app.idle;
        const head = document.querySelector('#preview [data-head]').transform.baseVal.consolidate().matrix;
        const feats = document.querySelector('#preview [data-features]').transform.baseVal.consolidate().matrix;
        const bn = b.neckOverrides?.[h.id] || b.anchors.neck;
        out[`${b.id}|${h.id}`] = { dy: +(head.f - (bn[1] - h.anchors.neck[1])).toFixed(2), sameGroup: head.e === feats.e && head.f === feats.f };
      }
      return { out, t: store.state.transforms, offsets: Object.fromEntries(lib.list('body').map(b => [b.id, b.headOffsetY || 0])) };
    });
    assert(r.offsets['body-04'] === 0 && r.offsets['body-05'] === 0, 'Prowler/Brawler must have no offset');
    for (const id of ['body-01', 'body-02', 'body-03']) assert(r.offsets[id] > 0 && r.offsets[id] <= 40, `${id} offset ${r.offsets[id]} should be a small positive nudge`);
    for (const [k, v] of Object.entries(r.out)) {
      const body = k.split('|')[0];
      assert(v.dy === r.offsets[body], `${k}: head lowered by ${v.dy}, expected ${r.offsets[body]}`);
      assert(v.sameGroup, `${k}: facial features did not move with the head`);
    }
    assert(r.t.eyes.x === 7 && r.t.eyes.sp === 0.3 && r.t.eyes.f === true && r.t.mouth.y === 5, 'switching bodies changed facial adjustments');
    await page.evaluate(async () => { const { store, app } = window.MushMash; store.commit(d => { d.transforms.eyes = { x: 0, y: 0, s: 1, r: 0, f: false, sp: 0 }; d.transforms.mouth = { x: 0, y: 0, s: 1, r: 0, f: false, sp: 0 }; }); await app.idle; });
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
    assert(await page.getAttribute('#dock .seg-btn[data-target="eyes"]', 'aria-checked') === 'true', 'command box should be editing the eyes');
    const t0 = await page.getAttribute('#preview [data-feature="eyes"]', 'transform');
    for (const a of ['right', 'right', 'down', 'cw', 'flip']) await page.click(`#dock [data-adjust="${a}"]`);
    await page.locator('#dock .dock-scale input').fill('620'); await settle(page);
    let t = (await S(page)).transforms.eyes;
    assert(t.x === 6 && t.y === 3, `move wrong: ${JSON.stringify(t)}`);
    assert(t.s > 1.45 && t.s < 1.56, `scale wrong: ${t.s}`); // log slider: 620/1000 of 0.1×…8× ≈ 1.51×
    assert(t.r === 5 && t.f === true, `rotate/flip wrong: ${JSON.stringify(t)}`);
    const t1 = await page.getAttribute('#preview [data-feature="eyes"]', 'transform');
    assert(t1 !== t0 && /scale\(-/.test(t1), 'DOM transform not updated / not flipped');
    for (const a of ['left', 'up', 'ccw']) await page.click(`#dock [data-adjust="${a}"]`);
    const s = await S(page);
    assert(s.transforms.mouth.x === 0 && s.transforms.mouth.s === 1, 'other features were affected');
    await page.click('#dock [data-adjust="reset"]');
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
    assert(await page.evaluate(() => window.MushMash.app.target) === 'mouth', 'dragging should point the command box at the mouth');
    assert(await page.getAttribute('#dock .seg-btn[data-target="mouth"]', 'aria-checked') === 'true', 'command box does not show Mouth');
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
    await page.click('#dock [data-adjust="reset"]'); await settle(page);
    const t0 = (await S(page)).transforms.eyes;
    assert(t0.x === 0 && t0.y === 0 && t0.s === 1, 'reset did not restore the eyes');

    // mouth: slider to max and min, buttons respect the limits, overlaps cap and body
    await page.click('#tab-mouth');
    const limits = await page.evaluate(async () => (await import('./js/state.js')).FEATURE_LIMITS);
    await page.locator('#dock .dock-scale input').fill('1000'); await settle(page);
    let ms = (await S(page)).transforms.mouth.s;
    assert(Math.abs(ms - limits.maxScale) < 0.01, `slider max → ${ms}`);
    const big = await page.locator('#preview [data-feature="mouth"] > svg').boundingBox();
    const head2 = await page.locator('#preview [data-head] > svg').boundingBox();
    assert(big.width > head2.width * 0.9, 'mouth at max size should be able to overlap well beyond the stem');
    await page.keyboard.press('Escape'); await page.hover('#dock'); await page.keyboard.press('+'); ms = (await S(page)).transforms.mouth.s;
    assert(ms <= limits.maxScale + 1e-9, `bigger exceeded max: ${ms}`);
    await page.locator('#dock .dock-scale input').fill('0'); await settle(page);
    ms = (await S(page)).transforms.mouth.s;
    assert(Math.abs(ms - limits.minScale) < 0.001, `slider min → ${ms}`);
    await page.hover('#dock'); await page.keyboard.press('-'); ms = (await S(page)).transforms.mouth.s;
    assert(ms >= limits.minScale - 1e-9, `smaller went below min: ${ms}`);
    // size changes keep the centre fixed
    await page.locator('#dock .dock-scale input').fill('600'); await settle(page);
    const c1 = await page.locator('#preview [data-feature="mouth"] > svg').boundingBox();
    await page.locator('#dock .dock-scale input').fill('800'); await settle(page);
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
    assert((await page.textContent('.filename')) === 'professor-wobblebottom-the-magnificent.png', 'filename');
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
    await page.click('#dock [data-adjust="flip"]');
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
    await page.evaluate(() => window.MushMash.store.commit(d => { d.transforms.mouth = { x: 10, y: -4, s: 1.2, r: 15, f: true, sp: 0 }; }));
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
    const path = await download.path();
    const sharp = (await import('sharp')).default;
    const meta = await sharp(path).metadata();
    assert(meta.format === 'png' && meta.width === 2048 && meta.height === 2048 && meta.hasAlpha, `downloaded file is not a 2048² PNG: ${JSON.stringify({ f: meta.format, w: meta.width, h: meta.height })}`);
    const status = await page.textContent('#exportDialog .export-status');
    assert(/gloop\.png/.test(status) && !/^Saved/.test(status), `status should name the file without claiming a confirmed save: "${status}"`);
    assert(download.suggestedFilename() === 'gloop.png', `filename ${download.suggestedFilename()}`);
    const dims = await page.evaluate(() => { const i = document.querySelector('#exportDialog img'); return [i.naturalWidth, i.naturalHeight]; });
    assert(dims[0] === 2048 && dims[1] === 2048, `dialog image ${dims}`);
    await shot(page, 'desktop-export');
    await page.click('#exportDialog .dialog-close');
  });

  await test('V4 panel: four rows as sketched — Eyes|Mouth · Reset · Random / D-pad cross · ↺ ↻ Flip / Scale / Spacing', async () => {
    const r = await page.evaluate(() => {
      const q = s => document.querySelector(s), b = s => q(s).getBoundingClientRect();
      const rows = [...q('#dock').children].map(n => n.className);
      const order = ['.seg-btn[data-target="eyes"]', '.seg-btn[data-target="mouth"]', '[data-adjust="reset"]', '[data-action="feature-random"]'].map(s => b('#dock ' + s));
      const u = b('#dock .d-up'), d = b('#dock .d-down'), l = b('#dock .d-left'), g = b('#dock .d-right'), c = b('#dock .d-center');
      const turn = ['ccw', 'cw', 'flip'].map(a => b(`#dock .turn [data-adjust="${a}"]`));
      const pad = b('#dock .dpad'), dock = b('#dock'), pv = b('.preview-card');
      return {
        rows,
        topOrder: order.every((r, i) => !i || r.left >= order[i - 1].right - 1) && order[2].left > (dock.left + dock.right) / 2,
        cross: u.bottom <= c.top + 1 && d.top >= c.bottom - 1 && l.right <= c.left + 1 && g.left >= c.right - 1 && Math.abs((u.left + u.right) / 2 - (c.left + c.right) / 2) < 1 && Math.abs((l.top + l.bottom) / 2 - (c.top + c.bottom) / 2) < 1,
        padLeft: pad.left - dock.left < 20, turnRight: dock.right - turn[2].right < 20,
        turnOrder: turn[0].right <= turn[1].left && turn[1].right <= turn[2].left && Math.abs(turn[0].top - turn[1].top) < 1,
        bigTargets: turn.every(t => t.height >= 44),
        sliderLabels: [...document.querySelectorAll('#dock .dock-slider .dock-label')].map(e => e.textContent).join(','),
        slidersAligned: Math.abs(b('#dock .dock-scale input').left - b('#dock .dock-spacing input').left) < 1 && Math.abs(b('#dock .dock-scale input').width - b('#dock .dock-spacing input').width) < 1,
        noSizeButtons: !q('#dock [data-adjust="bigger"], #dock [data-adjust="smaller"]'),
        under: dock.top >= pv.bottom && Math.abs(dock.width - pv.width) < 1
      };
    });
    assert(r.rows.length === 4 && /dock-top/.test(r.rows[0]) && /dock-mid/.test(r.rows[1]) && /dock-scale/.test(r.rows[2]) && /dock-spacing/.test(r.rows[3]), 'rows: ' + r.rows.join(' | '));
    assert(r.topOrder, 'top row should be Eyes, Mouth … Reset, Random (right side)');
    assert(r.cross && r.padLeft, 'D-pad is not a cross on the left');
    assert(r.turnOrder && r.turnRight && r.bigTargets, 'rotate left, rotate right, flip should sit in a row on the right, large');
    assert(r.sliderLabels === 'Scale,Spacing' && r.slidersAligned && r.noSizeButtons, 'sliders: ' + JSON.stringify(r));
    assert(r.under, 'panel not under the artboard at its width');
  });

  await test('V4 panel: switching Eyes/Mouth keeps each feature’s values; library picks switch the mode', async () => {
    await commit(page, { eyes: 'eyes-41', mouth: 'mouth-17', head: 'head-05', body: 'body-01' });
    await page.evaluate(() => window.MushMash.store.commit(d => {
      d.transforms.eyes = { x: 9, y: -6, s: 1.5, r: 10, f: true, sp: 0.4 };
      d.transforms.mouth = { x: -3, y: 12, s: 0.7, r: -15, f: false, sp: 0 };
    }));
    await settle(page);
    const read = () => page.evaluate(() => ({ scale: document.querySelector('#dock .dock-scale input').value, sp: document.querySelector('#dock .dock-spacing input').value, spOff: document.querySelector('#dock .dock-spacing input').disabled, flip: document.querySelector('#dock [data-adjust="flip"]').getAttribute('aria-pressed') }));
    await page.click('#dock .seg-btn[data-target="eyes"]');
    const e = await read();
    await page.click('#dock .seg-btn[data-target="mouth"]');
    const m = await read();
    assert(await page.getAttribute('#dock .seg-btn[data-target="mouth"]', 'aria-checked') === 'true' && await page.getAttribute('#dock .seg-btn[data-target="eyes"]', 'aria-checked') === 'false', 'only one mode active');
    assert(e.scale !== m.scale && e.flip === 'true' && m.flip === 'false', 'controls do not reflect each feature: ' + JSON.stringify({ e, m }));
    assert(!e.spOff && m.spOff, 'spacing should be enabled for (splittable) eyes and disabled for the mouth');
    await page.click('#dock .seg-btn[data-target="eyes"]');
    const st = await S(page);
    assert(st.transforms.eyes.x === 9 && st.transforms.eyes.sp === 0.4 && st.transforms.mouth.y === 12 && st.transforms.mouth.s === 0.7, 'switching modes changed values');
    // picking a mouth in the library points the panel at the mouth
    await page.click('#tab-mouth'); await page.click('#dock .seg-btn[data-target="eyes"]');
    await page.click('#panel .tile[data-id="mouth-30"]'); await settle(page);
    assert(await page.evaluate(() => window.MushMash.app.target) === 'mouth', 'picking a mouth should activate Mouth mode');
    await page.click('#tab-eyes'); await page.click('#dock .seg-btn[data-target="mouth"]');
    await page.click('#panel .tile[data-id="eyes-12"]'); await settle(page);
    assert(await page.evaluate(() => window.MushMash.app.target) === 'eyes', 'picking eyes should activate Eyes mode');
  });

  await test('V4 panel: Reset only the active feature; Random only swaps the active feature’s design', async () => {
    await page.evaluate(() => window.MushMash.store.commit(d => {
      d.transforms.eyes = { x: 9, y: -6, s: 1.5, r: 10, f: true, sp: 0.4 };
      d.transforms.mouth = { x: -3, y: 12, s: 0.7, r: -15, f: false, sp: 0 };
    }));
    await page.click('#dock .seg-btn[data-target="mouth"]');
    const before = await S(page);
    await page.click('#dock [data-adjust="reset"]');
    let s = await S(page);
    assert(JSON.stringify(s.transforms.mouth) === JSON.stringify({ x: 0, y: 0, s: 1, r: 0, f: false, sp: 0 }), 'mouth not reset');
    assert(JSON.stringify(s.transforms.eyes) === JSON.stringify(before.transforms.eyes) && s.mouth === before.mouth, 'reset touched the eyes or the mouth design');
    for (let i = 0; i < 5; i++) {
      const b = await S(page);
      await page.click('#dock [data-action="feature-random"]'); await settle(page);
      s = await S(page);
      const changed = Object.keys(s).filter(k => k !== 'transforms' && JSON.stringify(s[k]) !== JSON.stringify(b[k]));
      assert(changed.join() === 'mouth' && s.mouth !== b.mouth, `Random changed ${changed.join(',') || 'nothing'}`);
      assert(JSON.stringify(s.transforms) === JSON.stringify(b.transforms), 'Random changed adjustments');
    }
    await page.click('#dock .seg-btn[data-target="eyes"]');
    const b = await S(page);
    await page.click('#dock [data-action="feature-random"]'); await settle(page);
    s = await S(page);
    assert(s.eyes !== b.eyes && s.mouth === b.mouth && s.head === b.head && s.color === b.color, 'Eyes Random should change only the eyes');
  });

  await test('V4 panel: D-pad moves all four ways; holding repeats, releasing stops at once', async () => {
    await page.click('#dock .seg-btn[data-target="mouth"]');
    await page.evaluate(() => document.querySelector('#dock [data-adjust="reset"]').click()); // no-op when already at defaults (button disabled)
    const t = async () => (await S(page)).transforms.mouth;
    for (const [a, k, sign] of [['up', 'y', -1], ['down', 'y', 1], ['left', 'x', -1], ['right', 'x', 1]]) {
      const b = (await t())[k]; await page.click(`#dock .dpad [data-adjust="${a}"]`); const n = (await t())[k];
      assert(Math.sign(n - b) === sign, `${a} moved ${k} by ${n - b}`);
    }
    // hold "right" for ~1.2 s → many steps; release → no further movement
    const box = await page.locator('#dock .dpad [data-adjust="right"]').boundingBox();
    const x0 = (await t()).x;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down();
    await page.waitForTimeout(1200);
    const pressed = await page.evaluate(() => document.querySelector('#dock .dpad [data-adjust="right"]').classList.contains('is-pressed'));
    await page.mouse.up();
    const x1 = (await t()).x; await page.waitForTimeout(500); const x2 = (await t()).x;
    assert(x1 - x0 > 30, `holding did not repeat (moved ${x1 - x0})`);
    assert(x2 === x1, `kept moving after release (${x2 - x1})`);
    assert(pressed, 'no pressed-state feedback while holding');
    // release outside the button also stops it
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down();
    await page.waitForTimeout(500); await page.mouse.move(box.x + 300, box.y - 200); await page.mouse.up();
    const y1 = (await t()).x; await page.waitForTimeout(400);
    assert((await t()).x === y1, 'kept moving after releasing outside the button');
    // one hold = one undo step
    const depth = await page.evaluate(() => window.MushMash.store.past.length);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down(); await page.waitForTimeout(800); await page.mouse.up();
    assert(await page.evaluate(() => window.MushMash.store.past.length) === depth + 1, 'a hold should be a single undo step');
    // no text got selected while holding
    assert(await page.evaluate(() => String(getSelection())) === '', 'text was selected while holding');
  });

  await test('V4 panel: rotate left/right around the feature centre; Flip toggles; scales stay independent', async () => {
    await page.click('#dock .seg-btn[data-target="eyes"]');
    await page.evaluate(() => document.querySelector('#dock [data-adjust="reset"]').click());
    const centre = () => page.evaluate(() => { const r = document.querySelector('#preview [data-feature="eyes"] > svg').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
    const c0 = await centre();
    await page.click('#dock [data-adjust="cw"]'); await page.click('#dock [data-adjust="cw"]');
    assert((await S(page)).transforms.eyes.r === 10, 'rotate right');
    await page.click('#dock [data-adjust="ccw"]');
    assert((await S(page)).transforms.eyes.r === 5, 'rotate left');
    const c1 = await centre();
    assert(Math.hypot(c1[0] - c0[0], c1[1] - c0[1]) < 1.5, 'rotation moved the feature centre');
    await page.click('#dock [data-adjust="flip"]'); assert((await S(page)).transforms.eyes.f === true, 'flip');
    await page.click('#dock [data-adjust="flip"]'); assert((await S(page)).transforms.eyes.f === false, 'flip back');
    assert(await page.evaluate(() => window.MushMash.store.state.transforms.mouth.r) === 0, 'rotation leaked to the mouth');
    // independent scales + one undo step per slider drag
    await page.click('#dock .seg-btn[data-target="mouth"]');
    await page.locator('#dock .dock-scale input').fill('300'); await settle(page);
    await page.click('#dock .seg-btn[data-target="eyes"]');
    const depth = await page.evaluate(() => window.MushMash.store.past.length);
    const slider = await page.locator('#dock .dock-scale input').boundingBox();
    await page.mouse.move(slider.x + slider.width * 0.55, slider.y + slider.height / 2); await page.mouse.down();
    for (let i = 1; i <= 10; i++) await page.mouse.move(slider.x + slider.width * (0.55 + i * 0.03), slider.y + slider.height / 2);
    await page.mouse.up(); await settle(page);
    const s = await S(page);
    assert(s.transforms.eyes.s > 1.5 && s.transforms.mouth.s < 0.7, `scales not independent: eyes ${s.transforms.eyes.s}, mouth ${s.transforms.mouth.s}`);
    assert(await page.evaluate(() => window.MushMash.store.past.length) === depth + 1, 'a slider drag should be one undo step');
  });

  await test('layout: no header branding; artboard top aligns with the panel; command box sits directly under the artboard', async () => {
    const r = await page.evaluate(() => {
      const b = s => document.querySelector(s)?.getBoundingClientRect();
      const pc = b('.preview-card'), ed = b('.editor'), dk = b('#dock'), ac = b('.actions');
      return {
        header: !!document.querySelector('header, .topbar, .brand, .wordmark'),
        brandText: /MushMash|Character Creator/.test([...document.querySelectorAll('.app *')].filter(e => e.children.length === 0).map(e => e.textContent).join(' ')),
        topAlign: Math.abs(pc.top - ed.top), dockGap: dk.top - pc.bottom, dockW: Math.abs(dk.width - pc.width), dockLeft: Math.abs(dk.left - pc.left),
        actionsBelow: ac.top >= dk.bottom, inPanel: !!document.querySelector('#panel [data-adjust], #panel .adjust')
      };
    });
    assert(!r.header && !r.brandText, 'header/branding still present');
    assert(r.topAlign < 1, `artboard top is ${r.topAlign}px off the panel top`);
    assert(r.dockGap >= 0 && r.dockGap <= 16 && r.dockW < 1 && r.dockLeft < 1 && r.actionsBelow, 'command box not directly under the artboard: ' + JSON.stringify(r));
    assert(!r.inPanel, 'an old command box is still inside the customisation panel');
    // the controls stay reachable while browsing a long library
    await page.click('#tab-eyes');
    await page.evaluate(() => { const p = document.querySelector('#panel'); p.scrollTop = p.scrollHeight; });
    const vis = await page.evaluate(() => { const r = document.querySelector('#dock [data-adjust="up"]').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; });
    assert(vis, 'command box scrolled out of view while browsing eyes');
  });

  await test('layering: body behind head and features in front, for every body (Meditator stays centred)', async () => {
    const r = await page.evaluate(async () => {
      const { lib, store, app } = window.MushMash; const out = [];
      for (const b of lib.list('body')) {
        store.commit(d => { d.body = b.id; d.head = 'head-05'; }); await app.idle;
        const ch = document.querySelector('#preview [data-character]');
        out.push([...ch.children].map(n => n.dataset.layer || 'features').join('>'));
      }
      return { orders: out, neck: lib.get('body', 'body-03').anchors.neck };
    });
    assert(r.orders.every(o => o === 'body>head>features'), r.orders.join(' | '));
    assert(r.neck[0] === 141 && r.neck[1] === 22, 'Meditator position changed: ' + r.neck);
    // the export uses the same order (it is a clone of this scene)
    const exportOrder = await page.evaluate(async () => {
      const { sceneToSVGString } = await import('./js/export.js');
      const doc = new DOMParser().parseFromString(await sceneToSVGString(document.querySelector('#preview svg'), 2048), 'image/svg+xml');
      return [...doc.querySelector('[data-character]').children].map(n => n.getAttribute('data-layer') || 'features').join('>');
    });
    assert(exportOrder === 'body>head>features', 'export order: ' + exportOrder);
  });

  await test('eye spacing: 51 of 64 designs support it; eyes move symmetrically, centre fixed, no stretching', async () => {
    const report = await page.evaluate(async () => {
      const { lib } = window.MushMash; const { eyeSplit } = await import('./js/renderer.js');
      const out = { ok: [], no: [] };
      for (const a of lib.list('eyes')) { await lib.load(a.file); (eyeSplit(lib, a).ok ? out.ok : out.no).push(a.id); }
      return out;
    });
    console.log(`      eye spacing unsupported (${report.no.length}): ${report.no.join(', ')}`);
    assert(report.ok.length === 51 && report.no.length === 13, `${report.ok.length} supported / ${report.no.length} not`);
    await commit(page, { head: 'head-05', body: 'body-01', eyes: 'eyes-41', mouth: 'mouth-17', name: '' });
    await page.evaluate(() => window.MushMash.store.commit(d => { d.transforms.eyes = { x: 0, y: 0, s: 1, r: 0, f: false, sp: 0 }; }));
    await settle(page);
    const measure = () => page.evaluate(() => {
      const g = document.querySelector('#preview [data-feature="eyes"] > svg');
      const parts = [...g.querySelectorAll('circle, ellipse, path')].map(e => e.getBoundingClientRect()).filter(r => r.width);
      const all = g.getBoundingClientRect();
      const mid = all.x + all.width / 2;
      const L = parts.filter(r => r.x + r.width / 2 < mid), R = parts.filter(r => r.x + r.width / 2 >= mid);
      const span = rs => [Math.min(...rs.map(r => r.left)), Math.max(...rs.map(r => r.right))];
      return { mid, L: span(L), R: span(R), wL: span(L)[1] - span(L)[0], wR: span(R)[1] - span(R)[0] };
    });
    const m0 = await measure();
    await page.click('#tab-eyes');
    await page.locator('#dock .dock-spacing input').fill('100'); await settle(page);
    const m1 = await measure();
    assert(Math.abs(m1.mid - m0.mid) < 1, `pair centre moved ${m1.mid - m0.mid}px`);
    assert(m1.L[0] < m0.L[0] - 3 && m1.R[1] > m0.R[1] + 3, 'eyes did not move apart');
    assert(Math.abs((m0.L[0] - m1.L[0]) - (m1.R[1] - m0.R[1])) < 1, 'eyes did not move symmetrically');
    assert(Math.abs(m1.wL - m0.wL) < 0.5 && Math.abs(m1.wR - m0.wR) < 0.5, 'an eye was stretched');
    await page.locator('#dock .dock-spacing input').fill('-100'); await settle(page);
    const m2 = await measure();
    assert(m2.L[1] > m0.L[1] && m2.R[0] < m0.R[0] && m2.L[1] <= m2.R[0] + 1, 'eyes did not move closer (or crossed over)');
    // stored, undoable, saved, and the reset button restores "as drawn"
    assert((await S(page)).transforms.eyes.sp === -1, 'spacing not stored');
    await page.click('#undo'); assert((await S(page)).transforms.eyes.sp === 1, 'undo did not restore previous spacing');
    await page.click('#redo'); assert((await S(page)).transforms.eyes.sp === -1, 'redo failed');
    await page.click('#dock [data-adjust="reset"]'); assert((await S(page)).transforms.eyes.sp === 0, 'Reset should restore the drawn spacing');
    // export carries the spacing
    await page.locator('#dock .dock-spacing input').fill('100'); await settle(page);
    const inPng = await page.evaluate(async () => {
      const { sceneToSVGString } = await import('./js/export.js');
      return (await sceneToSVGString(document.querySelector('#preview svg'), 2048)).includes('data-eye="left"');
    });
    assert(inPng, 'spacing groups missing from the export SVG');
    // unsupported design: control disabled with an explanation, artwork untouched
    await commit(page, { eyes: 'eyes-34' });
    const off = await page.evaluate(() => ({
      disabled: document.querySelector('#dock .dock-spacing input').disabled,
      note: /one piece/.test(document.querySelector('#dock .dock-spacing').title),
      wrapped: !!document.querySelector('#preview [data-eye]')
    }));
    assert(off.disabled && off.note && !off.wrapped, 'unsupported eyes: ' + JSON.stringify(off));
    await page.click('#randomize'); assert((await S(page)).transforms.eyes.sp === 0, 'randomize should reset spacing');
  });

  await test('export works in a sandboxed viewer: claude.ai downloads capability receives the PNG; plain sandbox never fakes success', async () => {
    const harness = `<!doctype html><body style="margin:0"><iframe id="f" src="${URL}" sandbox="allow-scripts allow-same-origin allow-modals" style="width:1400px;height:880px;border:0"></iframe>`;
    for (const mode of ['claude', 'plain']) {
      const c2 = await browser.newContext({ viewport: { width: 1400, height: 880 }, acceptDownloads: true });
      if (mode === 'claude') await c2.addInitScript((port) => {
        if (location.port !== port) return;
        window.__saved = [];
        window.claude = { use: async (n) => (n === 'downloads' ? Object.freeze({ save: async ({ filename, data }) => { const u = new Uint8Array(await data.arrayBuffer()); window.__saved.push({ filename, size: u.length, sig: String.fromCharCode(...u.slice(1, 4)) }); return { status: 'saved' }; } }) : null) };
      }, String(PORT));
      const p2 = await c2.newPage();
      const errs = []; p2.on('pageerror', e => errs.push(e.message));
      let downloads = 0; p2.on('download', () => downloads++);
      await p2.setContent(harness);
      const fr = await (await p2.waitForSelector('#f')).contentFrame();
      await fr.waitForSelector('body.is-ready');
      await fr.evaluate(() => window.MushMash.store.commit(d => { d.name = 'Peep'; }));
      await fr.click('#export');
      await fr.click('#export', { force: true, trial: false }).catch(() => {}); // a second click must be ignored
      await fr.waitForSelector('#exportDialog .export-figure img', { timeout: 15000 });
      await fr.click('#exportDialog .export-actions .btn-primary');
      await fr.waitForFunction(() => { const t = document.querySelector('.export-status')?.textContent.trim(); return t && t !== 'Saving…'; }, null, { timeout: 5000 });
      const status = await fr.textContent('.export-status');
      if (mode === 'claude') {
        const saved = await fr.evaluate(() => window.__saved);
        assert(saved.length === 1 && saved[0].filename === 'peep.png' && saved[0].sig === 'PNG' && saved[0].size > 50000, 'capability save: ' + JSON.stringify(saved));
        assert(/^Saved peep\.png/.test(status), `status: ${status}`);
      } else {
        assert(downloads === 0, 'expected the sandbox to block the download');
        assert(!/^Saved/.test(status) && /Save Image/.test(status), `plain sandbox must not claim success: "${status}"`);
      }
      const img = await fr.evaluate(() => { const i = document.querySelector('#exportDialog img'); return [i.naturalWidth, i.naturalHeight, i.src.slice(0, 15)]; });
      assert(img[0] === 2048 && img[1] === 2048 && img[2] === 'data:image/png;', 'dialog image should be the full 2048² PNG (data URL): ' + img);
      assert(errs.length === 0, errs.join(' | '));
      await c2.close();
    }
  });

  await test('export: busy state, no duplicate exports, and visible errors when PNG creation fails', async () => {
    await page.reload(); await page.waitForSelector('body.is-ready'); await page.waitForSelector('#splash', { state: 'detached' });
    // double click → only one export runs
    const runs = await page.evaluate(async () => {
      const app = window.MushMash.app; let n = 0; const orig = app.openExport.bind(app);
      const btn = document.querySelector('#export');
      btn.click(); btn.click(); btn.click();
      const busy = btn.getAttribute('aria-busy') === 'true' && btn.disabled;
      await new Promise(r => { const t = setInterval(() => { if (!app._exporting) { clearInterval(t); r(); } }, 50); });
      return { busy, restored: !btn.disabled && btn.getAttribute('aria-busy') === 'false', imgs: document.querySelectorAll('#exportDialog .export-figure img').length };
    });
    assert(runs.busy && runs.restored && runs.imgs === 1, 'busy/duplicate guard: ' + JSON.stringify(runs));
    await page.click('#exportDialog .dialog-close');
    // force the encoder to fail → readable error, retry button, toast, button restored
    const fail = await page.evaluate(async () => {
      const proto = HTMLCanvasElement.prototype; const tb = proto.toBlob, td = proto.toDataURL;
      proto.toBlob = function () { throw new Error('boom'); }; proto.toDataURL = () => 'data:,';
      await window.MushMash.app.openExport();
      proto.toBlob = tb; proto.toDataURL = td;
      return { error: document.querySelector('#exportDialog .export-error')?.textContent || '', retry: !!document.querySelector('#exportDialog .export-actions .btn'), toast: document.querySelector('#toast').textContent, btn: !document.querySelector('#export').disabled };
    });
    assert(/couldn.t be created/i.test(fail.error) && fail.retry && /Export failed/.test(fail.toast) && fail.btn, 'failure handling: ' + JSON.stringify(fail));
    await page.click('#exportDialog .export-actions .btn'); // "Try again" now succeeds
    await page.waitForSelector('#exportDialog .export-figure img', { timeout: 15000 });
    await page.click('#exportDialog .dialog-close');
    page.errors.length = 0; // the console.error from the deliberate failure above is expected
  });

  await test('exports match the preview across colours, names, transforms, transparent and solid canvas', async () => {
    const sharp = (await import('sharp')).default;
    const cases = [
      { color: 'red', name: 'Peep', showName: true, canvas: '#ffffff', head: 'head-01', body: 'body-03', t: { x: 20, y: -10, s: 1.6, r: 10, f: true, sp: 0.5 } },
      { color: 'yellow', name: 'Puff', showName: false, canvas: '#d9e3cc', head: 'head-03', body: 'body-04', t: { x: -40, y: 30, s: 0.6, r: -20, f: false, sp: -0.6 } },
      { color: 'blue', name: '', showName: true, canvas: '#ffffff', head: 'head-04', body: 'body-02', t: { x: 0, y: 0, s: 1, r: 0, f: false, sp: 0 } },
      { color: 'green', name: 'Rue', showName: true, canvas: null, head: 'head-02', body: 'body-05', t: { x: 60, y: 80, s: 2.2, r: 0, f: false, sp: 1 } }
    ];
    await page.click('#tab-zodiac');
    for (const c of cases) {
      await page.evaluate(async (c) => {
        const { lib, store, app } = window.MushMash;
        lib.manifest.layout.canvasColor = c.canvas;
        store.commit(d => { Object.assign(d, { color: c.color, name: c.name, showName: c.showName, head: c.head, body: c.body, eyes: 'eyes-01', mouth: 'mouth-33', number: 5, zodiac: 'scorpio' }); d.transforms.eyes = { ...c.t }; d.transforms.mouth = { ...c.t, sp: 0, x: -c.t.x }; });
        await app.idle;
      }, c);
      await page.waitForTimeout(600); // let the "pop" animation on changed parts finish before the screenshot
      const shotBuf = await page.locator('#preview').screenshot();
      const exported = await page.evaluate(async () => {
        const { exportPNG } = await import('./js/export.js');
        const { blob } = await exportPNG(document.querySelector('#preview svg'), 2048);
        return [...new Uint8Array(await blob.arrayBuffer())];
      });
      const meta = await sharp(Buffer.from(exported)).metadata();
      assert(meta.width === 2048 && meta.height === 2048 && meta.format === 'png', `${c.color}: not 2048² PNG`);
      if (c.canvas) {
        const { width: W, height: H } = await sharp(shotBuf).metadata();
        const a = await sharp(shotBuf).removeAlpha().raw().toBuffer();
        const b = await sharp(Buffer.from(exported)).resize(W, H).flatten({ background: '#ffffff' }).removeAlpha().raw().toBuffer();
        let sum = 0, n = 0;
        for (let y = 12; y < H - 12; y++) for (let x = 12; x < W - 12; x++) { const i = (y * W + x) * 3; for (let k = 0; k < 3; k++) { sum += Math.abs(a[i + k] - b[i + k]); n++; } }
        assert(sum / n < 4, `${c.color}/${c.name || 'unnamed'}: export differs from preview (${(sum / n).toFixed(2)})`);
      } else {
        const corner = await sharp(Buffer.from(exported)).extract({ left: 0, top: 0, width: 4, height: 4 }).raw().toBuffer();
        assert(corner[3] === 0, 'transparent canvas exported opaque');
      }
    }
    await page.evaluate(async () => { const { lib, app } = window.MushMash; lib.manifest.layout.canvasColor = null; app.renderPreview(); await app.idle; });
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
        return { preview: vis('.preview-card'), dock: vis('#dock'), actions: vis('.actions'), tabs: vis('#tabs'), editor: vis('.editor'), side: p.right <= e.left, size: Math.round(p.width),
          overflow: document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight + 1 };
      });
      // the V4 panel is taller, so the artboard is smaller on short screens (≥ 340 px at 1280×720)
      assert(r.preview && r.dock && r.actions && r.tabs && r.editor && r.side && !r.overflow && r.size >= (h <= 720 ? 340 : 400), JSON.stringify(r));
      assert(await p2.evaluate(() => [...document.querySelectorAll('#dock *')].every(e => { const r = e.getBoundingClientRect(), d = document.querySelector('#dock').getBoundingClientRect(); return !r.width || (r.right <= d.right + 0.5 && r.left >= d.left - 0.5); })), 'a panel control spills outside the panel');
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
      // command box sits under the artboard, before the customisation panel
      assert(await m.evaluate(() => { const d = document.querySelector('#dock').getBoundingClientRect(), p = document.querySelector('.preview-card').getBoundingClientRect(), e = document.querySelector('.editor').getBoundingClientRect(); return d.top >= p.bottom - 1 && d.bottom <= e.top + 1; }), 'command box is not between the artboard and the panel');
      assert(layout.previewVisible && layout.actionsVisible, JSON.stringify(layout));
      assert(layout.panelHeight > 140, `panel too small (${layout.panelHeight}px)`);
      // tap a tab, tap a tile
      await m.tap('#tab-mouth');
      await m.tap('.tile[data-id="mouth-38"]');
      assert((await S(m)).mouth === 'mouth-38', 'tap select failed');
      await settle(m);
      // mobile (paused): the page scrolls; come back to the artboard for the drag test
      await m.evaluate(() => window.scrollTo(0, 0)); await m.waitForTimeout(200);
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
      assert(await m.evaluate((dw) => document.documentElement.scrollWidth <= dw + 1 && innerWidth <= dw + 1, deviceWidth), 'horizontal overflow with the command box');
      // Real touch at the button's centre (Playwright's tap() hit-test drifts inside nested scrollers under emulation).
      const c = await m.evaluate(() => {
        const b = document.querySelector('#dock [data-adjust="cw"]');
        b.scrollIntoView({ block: 'center' });
        const r = b.getBoundingClientRect();
        const x = r.x + r.width / 2, y = r.y + r.height / 2;
        return { x, y, hit: b.contains(document.elementFromPoint(x, y)) };
      });
      assert(c.hit, 'adjust button is covered by another element');
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: c.x, y: c.y }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      assert((await S(m)).transforms.mouth.r === 5, 'tap rotate failed');
      assert(await m.evaluate(() => [...document.querySelectorAll('#dock .act-btn, #dock .seg-btn')].every(b => b.textContent.trim())), 'a panel button lost its label on this phone');
      // D-pad stays a cross on phones
      assert(await m.evaluate(() => { const r = k => document.querySelector(`#dock .dpad .d-${k}`).getBoundingClientRect(); const u = r('up'), d = r('down'), l = r('left'), g = r('right'); return u.bottom <= l.top + 1 && d.top >= l.bottom - 1 && l.right <= g.left && Math.abs((u.left + u.right) / 2 - (d.left + d.right) / 2) < 1 && u.width >= 36; }), 'D-pad is not a cross on this phone');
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
