/**
 * Interface: a handheld-console style creator. Category buttons (right) choose a mode;
 * the controller under the artboard (A/B, D-pad, rotate/flip, sliders) acts on that mode.
 * Also: direct dragging on the preview, dialogs and the export flow.
 */
import { icons } from './icons.js';
import { renderScene, fitName, decorateFeatures, featureTransform, clampFeature, eyeSplit, SVG_NS } from './renderer.js';
import { FEATURES, RANDOMIZABLE, FEATURE_LIMITS, defaultState, identityTransform } from './state.js';
import { randomize, suggestName } from './random.js';
import { exportPNG, safeFilename, saveFile, blobToDataURL, getDownloadsCapability, canShareFile, shareFile } from './export.js';

/**
 * Categories (order = order on screen).
 *   option  — A/B (and the D-pad) step through a list; rotate/flip/sliders don't apply
 *   feature — A/B step through designs; D-pad, rotate, flip, Scale (+ Spacing for eyes) adjust it
 *   name    — the controller becomes a name field
 */
export const CATEGORIES = [
  { key: 'color', label: 'Color', kind: 'option' },
  { key: 'head', label: 'Head', kind: 'option' },
  { key: 'body', label: 'Body', kind: 'option' },
  { key: 'eyes', label: 'Eyes', kind: 'feature' },
  { key: 'mouth', label: 'Mouth', kind: 'feature' },
  { key: 'number', label: 'Number', kind: 'option' },
  { key: 'zodiac', label: 'Zodiac', kind: 'option' },
  { key: 'name', label: 'Name', kind: 'name' }
];
const catOf = key => CATEGORIES.find(c => c.key === key);

const MOVE_STEP = 3; // art units (≈5 canvas px at the default character scale)
const SCALE_STEP = 1.08;
const ROTATE_STEP = 5;
const $ = (sel, root = document) => root.querySelector(sel);
const h = (tag, attrs = {}, html = '') => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k === 'class') n.className = v; else n.setAttribute(k, v === true ? '' : v);
  }
  if (html) n.innerHTML = html;
  return n;
};

export class App {
  constructor(lib, store) {
    this.lib = lib;
    this.store = store;
    this.tab = CATEGORIES[0].key; // Color first
    this.target = 'eyes';         // last facial feature edited (drives the selection ring)
    this.scene = null;
    this.drag = null;
    this.exportResult = null;

    this.el = {
      preview: $('#preview'),
      dock: $('#dock'),
      tabs: $('#tabs'),
      undo: $('#undo'),
      redo: $('#redo'),
      randomize: $('#randomize'),
      reset: $('#reset'),
      exportBtn: $('#export'),
      theme: $('#themeToggle'),
      toast: $('#toast')
    };
  }

  start() {
    this.applyTheme(this.store.prefs.theme);
    this.buildTabs();
    this.bindGlobal();
    this.bindPreviewDrag();
    this.buildDock();
    getDownloadsCapability(); // warm up: in the claude.ai viewer, saving goes through its downloads capability
    this.store.subscribe((state, meta) => this.onChange(state, meta));
    this.renderAll();
    document.fonts?.ready.then(() => this.renderPreview());
    if (this.store.restored) this.toast('Welcome back! Your Shroomie was restored.');
    if (this.lib.failures?.length) this.toast(`${this.lib.failures.length} asset file(s) failed to load — see console.`, 5000);
  }

  /* ------------------------------------------------------------ render */

  renderAll() {
    this.applyAccent();
    this.renderPreview();
    this.updateChrome();
  }

  onChange(state, meta = {}) {
    this.updateDock();
    if (meta.locks) { this.updateChrome(); return; }
    this.applyAccent();
    this.renderPreview(meta);
    this.updateChrome();
  }

  /**
   * Draw the preview. If some parts (eyes and mouths load on demand) are not
   * cached yet, keep the current picture until they arrive — no half-drawn characters.
   * `this.idle` always resolves once the latest state is on screen (used by export/tests).
   */
  renderPreview(meta = {}) {
    const token = (this._token = (this._token || 0) + 1);
    const wait = this.lib.ensure(this.store.state);
    if (!wait) {
      this.el.preview.classList.remove('is-loading');
      this.draw(meta);
      this.idle = Promise.resolve();
      return;
    }
    this.el.preview.classList.add('is-loading');
    if (!this.scene) this.draw(meta);
    this.idle = wait.then(() => {
      if (token !== this._token) return this.idle; // a newer change superseded this one
      this.el.preview.classList.remove('is-loading');
      this.draw(meta);
      if (this.lib.failures?.length !== this._failCount) this.reportFailures();
    });
  }

  reportFailures() {
    this._failCount = this.lib.failures?.length;
  }

  draw(meta = {}) {
    const scene = renderScene(this.lib, this.store.state);
    this.el.preview.replaceChildren(scene);
    this.scene = scene;
    fitName(scene, this.lib);
    decorateFeatures(scene, this.ringSlot());
    this.animateChanges(meta);
    this.updateDock(); // eye-spacing availability depends on the (now loaded) eye artwork
  }

  animateChanges(meta) {
    const prev = meta.prev;
    if (!prev || meta.drag) return;
    const s = this.store.state;
    const changed = [];
    for (const k of ['head', 'body', 'eyes', 'mouth']) if (prev[k] !== s[k]) changed.push(k);
    if (prev.number !== s.number) changed.push('number');
    if (prev.zodiac !== s.zodiac) changed.push('zodiac');
    if (prev.name !== s.name && !meta.typing) changed.push('name');
    const targets = (meta.random || prev.color !== s.color || changed.length > 3)
      ? ['character', 'number', 'zodiac']
      : changed;
    for (const k of targets) {
      const layer = this.scene.querySelector(`[data-layer="${k}"]`);
      if (layer) layer.classList.add('mm-pop-anim');
    }
  }

  applyAccent() {
    const { roles } = this.lib.color(this.store.state.color);
    const root = document.documentElement.style;
    root.setProperty('--accent', roles.primary);
    root.setProperty('--accent-shade', roles.shade || roles.primary);
    root.setProperty('--accent-ink', luminance(roles.primary) > 0.55 ? '#2a2321' : '#ffffff');
  }

  updateChrome() {
    const { store } = this;
    this.el.undo.disabled = !store.canUndo();
    this.el.redo.disabled = !store.canRedo();
    for (const btn of this.el.tabs.querySelectorAll('.tab')) {
      const key = btn.dataset.key;
      const active = key === this.tab;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active);
      btn.classList.toggle('is-locked', store.locks.has(key));
    }
  }

  /* ------------------------------------------------------------ tabs */

  buildTabs() {
    const frag = document.createDocumentFragment();
    for (const cat of CATEGORIES) {
      const b = h('button', {
        class: `tab${cat.kind === 'name' ? ' tab-finish' : ''}`, role: 'tab', 'data-key': cat.key,
        id: `tab-${cat.key}`, 'aria-controls': 'dock', type: 'button'
      }, `<span class="tab-label">${cat.label}</span><span class="tab-lock" aria-hidden="true">${icons.lock}</span>`);
      b.addEventListener('click', () => this.selectTab(cat.key));
      frag.appendChild(b);
    }
    this.el.tabs.replaceChildren(frag);
  }

  selectTab(key, focus = false) {
    if (this.tab === key) return;
    this.tab = key;
    if (FEATURES.includes(key)) this.target = key;
    this.updateChrome();
    this.updateDock();
    if (this.scene) decorateFeatures(this.scene, this.ringSlot());
    const btn = $(`#tab-${key}`);
    scrollWithin(this.el.tabs, btn, 'x');
    if (focus) btn?.focus();
    if (key === 'name') setTimeout(() => this.el.dock.querySelector('#nameInput')?.focus({ preventScroll: true }), 0);
  }

  /* ------------------------------------------------------------ options (what A/B step through) */

  /** The list A/B cycle through in a category: [{ id, label }]. */
  options(key) {
    if (key === 'color') return this.lib.colors.map(c => ({ id: c.id, label: c.name }));
    if (key === 'number') return this.lib.manifest.magicNumbers.map(n => ({ id: String(n), label: `Magic number ${n}` }));
    return this.lib.list(key).filter(a => a.file).map(a => ({ id: a.id, label: a.name }));
  }
  currentId(key) { const v = this.store.state[key]; return key === 'number' ? String(v) : v; }

  choose(key, id) {
    this.store.commit(d => { d[key] = key === 'number' ? Number(id) : id; });
  }

  /** A = +1, B = −1. Wraps around. Preloads the neighbours so rapid presses stay snappy. */
  step(dir) {
    const key = this.tab;
    if (catOf(key)?.kind === 'name') return;
    const list = this.options(key);
    if (!list.length) return;
    const i = list.findIndex(o => o.id === this.currentId(key));
    const next = list[((i < 0 ? 0 : i) + dir + list.length) % list.length];
    this.choose(key, next.id);
    if (FEATURES.includes(key) || key === 'head' || key === 'body') {
      const j = list.findIndex(o => o.id === next.id);
      for (const k of [j - 1, j + 1]) {
        const o = list[(k + list.length) % list.length];
        const file = this.lib.get(key, o.id)?.file;
        if (file) this.lib.load(file);
      }
    }
  }

  /** Reset for the active category: faces lose their adjustments (design kept); others go to the default. */
  resetCategory() {
    const key = this.tab;
    if (FEATURES.includes(key)) return this.adjust(key, 'reset');
    const def = defaultState(this.lib)[key];
    if (def !== undefined && def !== this.store.state[key]) this.store.commit(d => { d[key] = def; });
  }

  /** Random for the active category only (never the name). */
  randomCategory() {
    const key = this.tab;
    if (catOf(key)?.kind === 'name') return;
    const pool = this.options(key).filter(o => o.id !== this.currentId(key));
    if (pool.length) this.choose(key, pool[Math.floor(Math.random() * pool.length)].id);
  }

  /* ------------------------------------------------------------ controller (dock) */

  /** Selection ring: shown while a feature is being edited. */
  ringSlot() {
    return FEATURES.includes(this.tab) ? this.tab : this.drag ? this.target : null;
  }

  setTarget(slot) {
    if (!FEATURES.includes(slot)) return;
    this.target = slot;
    if (this.tab !== slot) this.selectTab(slot);
  }

  /**
   * The handheld-style controller under the artboard (one layout for every category):
   *   [Reset] [Random]                     readout  n / total
   *   D-pad                     (A)
   *                                   (B)
   *                         [↺] [↻] [Flip]
   *   Scale  ─────────────●──────
   *   Spacing ─────────●─────────
   * In Name mode the middle area becomes a name field (same height: nothing jumps).
   */
  buildDock() {
    const dock = this.el.dock;
    const pad = (action, inner, label, opts = {}) => {
      const b = h('button', { class: `pad-btn ${opts.cls || ''}`, type: 'button', 'data-adjust': action, 'aria-label': label, title: label }, inner);
      this.bindRepeat(b, (n) => this.control(action, n), opts.repeat ?? true);
      return b;
    };

    const top = h('div', { class: 'dock-row dock-top' });
    const reset = h('button', { class: 'act-btn', type: 'button', 'data-action': 'cat-reset' }, `${icons.reset}<span>Reset</span>`);
    reset.addEventListener('click', () => this.resetCategory());
    const random = h('button', { class: 'act-btn', type: 'button', 'data-action': 'cat-random' }, `${icons.dice}<span>Random</span>`);
    random.addEventListener('click', () => this.randomCategory());
    const lock = h('button', { class: 'lock-mini', type: 'button', 'data-action': 'lock', 'aria-pressed': 'false' });
    lock.addEventListener('click', () => {
      const locked = this.store.toggleLock(this.tab);
      this.toast(locked ? `${catOf(this.tab).label} locked — Randomize will keep it.` : `${catOf(this.tab).label} unlocked.`);
    });
    const readout = h('div', { class: 'readout', 'aria-live': 'polite' }, '<span class="ro-label"></span><span class="ro-count"></span>');
    top.append(reset, random, h('span', { class: 'dock-spacer' }), readout, lock);

    const mid = h('div', { class: 'dock-mid' });
    const dpad = h('div', { class: 'dpad', role: 'group', 'aria-label': 'Direction pad' });
    dpad.append(
      pad('up', icons.up, 'Up', { cls: 'd-up' }),
      pad('left', icons.left, 'Left', { cls: 'd-left' }),
      h('span', { class: 'd-center', 'aria-hidden': 'true' }),
      pad('right', icons.right, 'Right', { cls: 'd-right' }),
      pad('down', icons.down, 'Down', { cls: 'd-down' })
    );
    const ab = h('div', { class: 'ab' });
    const abBtn = (letter, dir, label) => {
      const b = h('button', { class: `ab-btn ab-${letter.toLowerCase()}`, type: 'button', 'data-action': letter, 'aria-label': label, title: label }, `<span>${letter}</span>`);
      this.bindRepeat(b, () => this.step(dir), false);
      return b;
    };
    ab.append(abBtn('A', 1, 'Next option'), abBtn('B', -1, 'Previous option'));
    const turn = h('div', { class: 'turn', role: 'group', 'aria-label': 'Rotate and flip' });
    turn.append(
      pad('ccw', icons.rotateCCW, 'Rotate left'),
      pad('cw', icons.rotateCW, 'Rotate right'),
      pad('flip', '<span>Flip</span>', 'Flip horizontally', { cls: 'pad-word', repeat: false })
    );
    const right = h('div', { class: 'dock-right' });
    right.append(ab, turn);
    mid.append(dpad, right);

    const endGesture = () => { this.store._coalesce = null; };
    const sliderRow = (label, cls, attrs) => {
      const row = h('label', { class: `dock-row dock-slider ${cls}` }, `<span class="dock-label">${label}</span>`);
      const input = h('input', { type: 'range', class: 'dock-range', ...attrs });
      input.addEventListener('change', endGesture);
      row.appendChild(input);
      return { row, input };
    };
    const scale = sliderRow('Scale', 'dock-scale', { min: 0, max: 1000, step: 1, 'aria-label': 'Scale' });
    scale.input.addEventListener('input', () => {
      const slot = this.tab;
      if (!FEATURES.includes(slot)) return;
      const v = sliderToScale(Number(scale.input.value));
      this.store.commit(d => { d.transforms[slot] = clampFeature(this.lib, d, slot, { ...d.transforms[slot], s: v }); }, { coalesce: `size-${slot}`, meta: { drag: true } });
    });
    const spacing = sliderRow('Spacing', 'dock-spacing', { min: -100, max: 100, step: 1, 'aria-label': 'Eye spacing', list: 'mm-sp-ticks' });
    spacing.input.addEventListener('input', () => {
      if (this.tab !== 'eyes') return;
      const v = Math.abs(Number(spacing.input.value)) <= 3 ? 0 : Number(spacing.input.value) / 100;
      this.store.commit(d => { d.transforms.eyes.sp = v; }, { coalesce: 'eye-spacing', meta: { drag: true } });
    });
    spacing.row.appendChild(h('datalist', { id: 'mm-sp-ticks' }, '<option value="0"></option>'));
    const controls = h('div', { class: 'dock-controls' });
    controls.append(mid, scale.row, spacing.row);

    // Name mode: same footprint as the controls
    const name = h('div', { class: 'dock-name', hidden: true });
    name.innerHTML = `
      <label class="name-field">
        <span class="dock-label">Name</span>
        <input id="nameInput" type="text" maxlength="40" placeholder="Name your Shroomie" autocomplete="off" autocapitalize="words" spellcheck="false" enterkeyhint="done">
      </label>
      <div class="name-tools">
        <label class="switch-row"><span>Show name on artwork</span><input id="showName" type="checkbox" role="switch"><span class="switch" aria-hidden="true"><span></span></span></label>
        <button class="act-btn suggest" type="button" title="Suggest a name">${icons.dice}<span>Suggest</span></button>
      </div>
      <p class="name-file">Saves as <b class="filename"></b></p>`;
    const input = name.querySelector('#nameInput');
    input.addEventListener('input', () => this.store.commit(d => { d.name = input.value; }, { coalesce: 'name', meta: { typing: true } }));
    input.addEventListener('keydown', e => { if (e.key === 'Enter') input.blur(); });
    name.querySelector('#showName').addEventListener('change', e => this.store.commit(d => { d.showName = e.target.checked; }));
    name.querySelector('.suggest').addEventListener('click', () => { const n = suggestName(); this.store.commit(d => { d.name = n; d.showName = true; }); input.value = n; });

    const body = h('div', { class: 'dock-body' });
    body.append(controls, name);
    dock.replaceChildren(top, body);
    this.updateDock();
  }

  /** D-pad, rotate and flip — what they do depends on the active category. */
  control(action, n) {
    const key = this.tab, kind = catOf(key)?.kind;
    if (kind === 'feature') return this.adjust(key, action, n);
    if (kind === 'option' && ['up', 'down', 'left', 'right'].includes(action)) {
      if (n && n % 3) return; // holding a direction browses at a calm pace
      this.step(action === 'right' || action === 'down' ? 1 : -1);
    }
  }

  /** Reflect the active category + state in the controller. */
  updateDock() {
    const dock = this.el.dock;
    if (!dock?.firstChild) return;
    const s = this.store.state, key = this.tab, kind = catOf(key)?.kind;
    const isFace = kind === 'feature', isName = kind === 'name';
    dock.dataset.mode = kind; dock.dataset.cat = key;

    // readout: current option + counter
    const list = isName ? [] : this.options(key);
    const i = list.findIndex(o => o.id === this.currentId(key));
    let label = isName ? 'Name' : (list[i]?.label ?? '—');

    if (key === 'zodiac') { const z = this.lib.get('zodiac', s.zodiac); label = `${z?.name ?? '—'}`; }
    if (key === 'number') label = `Number ${s.number}`;
    dock.querySelector('.ro-label').textContent = label;
    const suit = key === 'color' ? `${this.lib.suitFor(s.color)?.name ?? ''} · ` : '';
    dock.querySelector('.ro-count').textContent = isName ? '' : `${suit}${i + 1} / ${list.length}`;

    // top row
    const reset = dock.querySelector('[data-action="cat-reset"]'), random = dock.querySelector('[data-action="cat-random"]');
    reset.disabled = isName || (isFace ? isDefaultT(s.transforms[key]) : defaultState(this.lib)[key] === s[key]);
    reset.title = isFace ? `Reset the ${key}’ position, size, rotation, flip${key === 'eyes' ? ' and spacing' : ''}` : `Back to the default ${catOf(key)?.label.toLowerCase()}`;
    random.disabled = isName;
    random.title = `Random ${catOf(key)?.label.toLowerCase()}`;
    const lock = dock.querySelector('[data-action="lock"]');
    const lockable = RANDOMIZABLE.includes(key), locked = this.store.locks.has(key);
    lock.hidden = !lockable;
    lock.setAttribute('aria-pressed', locked);
    lock.innerHTML = locked ? icons.lock : icons.unlock;
    lock.title = locked ? 'Locked: Randomize keeps this. Click to unlock' : 'Lock: keep this when you press Randomize';
    lock.setAttribute('aria-label', lock.title);

    // controls vs name field
    dock.querySelector('.dock-controls').toggleAttribute('inert', isName);
    dock.querySelector('.dock-controls').classList.toggle('is-hidden', isName);
    dock.querySelector('.dock-name').hidden = !isName;
    dock.querySelectorAll('.ab-btn').forEach(b => { b.disabled = isName; });
    dock.querySelectorAll('.dpad .pad-btn').forEach(b => { b.disabled = isName; });
    const dirs = { up: 'Up', down: 'Down', left: 'Left', right: 'Right' };
    dock.querySelectorAll('.dpad .pad-btn').forEach(b => {
      const a = b.dataset.adjust;
      b.title = isFace ? `Move ${key} ${a}` : (a === 'right' || a === 'down' ? 'Next option' : 'Previous option');
      b.setAttribute('aria-label', isFace ? `Move ${dirs[a].toLowerCase()}` : b.title);
    });
    dock.querySelectorAll('.turn .pad-btn').forEach(b => { b.disabled = !isFace; });
    const t = isFace ? s.transforms[key] : null;
    dock.querySelector('[data-adjust="flip"]').setAttribute('aria-pressed', !!t?.f);
    const scale = dock.querySelector('.dock-scale input');
    scale.disabled = !isFace;
    dock.querySelector('.dock-scale').classList.toggle('is-disabled', !isFace);
    if (document.activeElement !== scale) scale.value = scaleToSlider(t ? t.s : 1);
    scale.setAttribute('aria-valuetext', t ? `${Math.round(t.s * 100)}%` : 'not used here');
    const split = eyeSplit(this.lib, this.lib.get('eyes', s.eyes));
    const canSp = key === 'eyes' && split.ok;
    const spRow = dock.querySelector('.dock-spacing'), sp = spRow.querySelector('input');
    sp.disabled = !canSp;
    spRow.classList.toggle('is-disabled', !canSp);
    spRow.title = key !== 'eyes' ? 'Spacing is for the eyes' : canSp || split.reason === 'loading' ? 'Move the eyes closer together or farther apart' : 'These eyes are drawn as one piece, so their spacing can’t change';
    if (document.activeElement !== sp) sp.value = key === 'eyes' ? Math.round((s.transforms.eyes.sp || 0) * 100) : 0;

    // name field
    const input = dock.querySelector('#nameInput');
    if (document.activeElement !== input) input.value = s.name;
    dock.querySelector('#showName').checked = s.showName;
    dock.querySelector('.filename').textContent = safeFilename(s.name);
  }

  /**
   * Press = act once; hold = repeat, speeding up the longer it is held (one undo step per hold).
   * `fn(n)` receives the repeat count so steps can grow too.
   */
  bindRepeat(button, fn, repeat) {
    let timer = null, n = 0;
    const stop = () => {
      const wasActive = timer !== null || button.classList.contains('is-pressed');
      clearTimeout(timer); timer = null; n = 0;
      button.classList.remove('is-pressed');
      if (wasActive) this.store._coalesce = null; // a finished press/hold is one undo step
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
      window.removeEventListener('blur', stop);
      document.removeEventListener('visibilitychange', stop);
    };
    const tick = () => { fn(++n); timer = setTimeout(tick, Math.max(25, 90 - n * 4)); };
    button.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || button.disabled) return;
      e.preventDefault(); // no text selection / focus stealing while holding
      button.classList.add('is-pressed');
      // release anywhere (or leaving the tab) stops at once, even if the pointer slid off the button
      window.addEventListener('pointerup', stop);
      window.addEventListener('pointercancel', stop);
      window.addEventListener('blur', stop);
      document.addEventListener('visibilitychange', stop);
      fn(0);
      if (repeat) timer = setTimeout(tick, 350);
    });
    ['pointerup', 'pointerleave', 'pointercancel', 'lostpointercapture'].forEach(ev => button.addEventListener(ev, stop));
    button.addEventListener('click', (e) => { if (e.detail === 0) fn(0); }); // keyboard activation
    button.addEventListener('contextmenu', e => e.preventDefault());
  }


  /** n = how long the button has been held (repeat count): steps grow up to 4× while holding. */
  adjust(slot, action, n = 0) {
    if (!this.lib.get(slot, this.store.state[slot])?.file) return;
    const boost = Math.min(4, 1 + n / 8);
    this.store.commit(d => {
      let t = { ...d.transforms[slot] };
      switch (action) {
        case 'up': t.y -= MOVE_STEP * boost; break;
        case 'down': t.y += MOVE_STEP * boost; break;
        case 'left': t.x -= MOVE_STEP * boost; break;
        case 'right': t.x += MOVE_STEP * boost; break;
        case 'bigger': t.s *= SCALE_STEP ** boost; break;
        case 'smaller': t.s /= SCALE_STEP ** boost; break;
        case 'cw': t.r = wrapDeg(t.r + ROTATE_STEP); break;
        case 'ccw': t.r = wrapDeg(t.r - ROTATE_STEP); break;
        case 'flip': t.f = !t.f; break;
        case 'reset': t = identityTransform(); break;
      }
      t = clampFeature(this.lib, d, slot, t); // free placement; centre stays inside the square
      for (const k of ['x', 'y', 's', 'r', 'sp']) t[k] = Math.round((t[k] || 0) * 1000) / 1000;
      d.transforms[slot] = t;
    }, { coalesce: ['flip', 'reset'].includes(action) ? null : `adjust-${slot}-${action}`, meta: { drag: true } });
  }
  /* ------------------------------------------------------------ preview drag */

  bindPreviewDrag() {
    const host = this.el.preview;
    host.addEventListener('pointerdown', (e) => {
      const g = e.target.closest?.('[data-feature]');
      if (!g || (e.pointerType === 'mouse' && e.button !== 0)) return;
      const slot = g.dataset.feature;
      e.preventDefault();
      const headGroup = this.scene.querySelector('[data-features]'); // features live in head coordinates
      const inv = headGroup.getScreenCTM()?.inverse();
      if (!inv) return;
      const toLocal = (ev) => new DOMPoint(ev.clientX, ev.clientY).matrixTransform(inv);
      this.drag = {
        id: e.pointerId, slot, g, toLocal, start: toLocal(e), moved: false,
        before: JSON.parse(JSON.stringify(this.store.state)),
        t0: { ...this.store.state.transforms[slot] }, t: null, sx: e.clientX, sy: e.clientY
      };
      host.setPointerCapture(e.pointerId);
      host.classList.add('is-dragging');
      this.setTarget(slot); // grabbing a feature switches to its category
      decorateFeatures(this.scene, slot);
    });
    host.addEventListener('pointermove', (e) => {
      const d = this.drag;
      if (!d || e.pointerId !== d.id) return;
      if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 4) return;
      d.moved = true;
      const p = d.toLocal(e);
      d.t = clampFeature(this.lib, this.store.state, d.slot, { ...d.t0, x: round1(d.t0.x + p.x - d.start.x), y: round1(d.t0.y + p.y - d.start.y) });
      d.g.setAttribute('transform', featureTransform(this.lib, this.store.state, d.slot, d.t));
    });
    const end = (e) => {
      const d = this.drag;
      if (!d || e.pointerId !== d.id) return;
      this.drag = null;
      host.classList.remove('is-dragging');
      try { host.releasePointerCapture(e.pointerId); } catch { /* already released */ }
      if (d.moved && d.t) this.store.commitFrom(d.before, s => { s.transforms[d.slot] = d.t; }, { drag: true });
    };
    host.addEventListener('pointerup', end);
    host.addEventListener('pointercancel', end);
  }

  /* ------------------------------------------------------------ global actions */

  bindGlobal() {
    const { el, store } = this;
    el.undo.addEventListener('click', () => store.undo());
    el.redo.addEventListener('click', () => store.redo());
    el.randomize.addEventListener('click', () => this.doRandomize());
    el.reset.addEventListener('click', () => this.confirmReset());
    el.exportBtn.addEventListener('click', () => this.openExport());
    el.theme.addEventListener('change', () => {
      const theme = el.theme.checked ? 'light' : 'dark';
      this.applyTheme(theme);
      store.setPref('theme', theme);
    });

    document.addEventListener('keydown', (e) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) && document.activeElement.type !== 'checkbox';
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z' && !typing) { e.preventDefault(); e.shiftKey ? store.redo() : store.undo(); return; }
      if (mod && e.key.toLowerCase() === 'y' && !typing) { e.preventDefault(); store.redo(); return; }
      if (typing || mod || document.querySelector('dialog[open]')) return;
      // sliders and buttons keep their own keys (a focused slider uses the arrows itself)
      if (e.target.matches?.('input[type="range"]')) return;
      const kind = catOf(this.tab)?.kind;
      const arrows = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
      if (arrows[e.key] && kind !== 'name') { e.preventDefault(); this.control(arrows[e.key], 0); return; }
      const k = e.key.toLowerCase();
      if ((k === 'a' || k === 'b') && kind !== 'name') { e.preventDefault(); this.step(k === 'a' ? 1 : -1); pressFlash(this.el.dock.querySelector(`.ab-${k}`)); return; }
      if (kind === 'feature') {
        const map = { '+': 'bigger', '=': 'bigger', '-': 'smaller', '[': 'ccw', ']': 'cw' };
        if (map[e.key]) { e.preventDefault(); this.adjust(this.tab, map[e.key]); }
      }
    });
  }

  doRandomize() {
    const btn = this.el.randomize;
    btn.classList.remove('is-rolling'); void btn.offsetWidth; btn.classList.add('is-rolling');
    this.store.commit(d => randomize(d, this.lib, this.store.locks), { meta: { random: true } });
  }

  applyTheme(theme) {
    document.documentElement.dataset.theme = theme;
    this.el.theme.checked = theme === 'light';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#f6f2ea' : '#0f1117');
  }

  async confirmReset() {
    if (this.store.isDefault()) { this.toast('Already fresh as a mushroom!'); return; }
    const ok = await this.dialog({
      title: 'Start over?',
      body: 'This resets every part of your Shroomie, including its name. Locks stay as they are. (You can still undo.)',
      confirm: 'Reset', cancel: 'Keep editing', danger: true
    });
    if (ok) {
      this.store.commit(d => Object.assign(d, defaultState(this.lib)), { meta: { random: true } });
      this.toast('Fresh Shroomie ready.');
    }
  }

  /* ------------------------------------------------------------ export */

  /**
   * Export: render the 2048² PNG, show it, then save it the way this environment allows.
   * Guarded against double clicks; every outcome is reported — nothing fails silently.
   */
  async openExport() {
    if (this._exporting) return;
    this._exporting = true;
    const triggers = [this.el.exportBtn];
    const setBusy = (busy) => triggers.forEach(b => {
      b.disabled = busy;
      b.classList.toggle('is-busy', busy);
      b.setAttribute('aria-busy', busy);
      const label = b.querySelector('span');
      if (label) { label.dataset.label ??= label.textContent; label.textContent = busy ? 'Exporting…' : label.dataset.label; }
    });
    const dlg = $('#exportDialog');
    const s = this.store.state;
    const filename = safeFilename(s.name);
    const body = $('.export-body', dlg);
    const actions = $('.export-actions', dlg);
    body.innerHTML = `<div class="export-loading"><span class="spinner"></span><p>Painting your Shroomie…</p></div>`;
    actions.innerHTML = '';
    $('.export-title', dlg).textContent = s.name.trim() ? `${s.name.trim()} is ready!` : 'Your Shroomie is ready!';
    setBusy(true);
    if (!dlg.open) dlg.showModal();
    try {
      await this.idle; // every selected part must be on screen first
      const { blob } = await exportPNG(this.scene, 2048);
      const preview = await blobToDataURL(blob); // data: URL — blob: images are blocked on some hosts
      const isTransparent = !this.lib.manifest.layout.canvasColor;
      body.innerHTML = `<figure class="export-figure${isTransparent ? ' is-transparent' : ''}"><img alt="Your exported Shroomie (2048 × 2048 PNG)" src="${preview}"></figure>
        <p class="export-meta">${esc(filename)} · 2048 × 2048 PNG · ${(blob.size / 1024).toFixed(0)} KB${isTransparent ? ' · transparent' : ''}</p>
        <p class="export-status" role="status" aria-live="polite"></p>`;
      const status = $('.export-status', body);
      const say = (msg, kind = '') => { status.textContent = msg; status.dataset.kind = kind; };

      const dl = h('button', { class: 'btn btn-primary btn-lg', type: 'button' }, `${icons.download}<span>Download PNG</span>`);
      dl.addEventListener('click', async () => {
        if (dl.disabled) return;
        dl.disabled = true;
        say('Saving…');
        try {
          const r = await saveFile(blob, filename);
          if (r.confirmed) { say(`Saved ${filename}.`, 'ok'); this.toast('Saved!'); }
          else say(`Download started: ${filename}. If nothing appears, right-click (or long-press) the picture above and choose “Save Image”.`, 'info');
        } catch (err) {
          if (err.cancelled) say('Save cancelled.');
          else { console.error(err); say(`Couldn’t save: ${err.message} You can still right-click (or long-press) the picture to save it.`, 'error'); this.toast('Saving failed — see the export window.'); }
        } finally {
          dl.disabled = false;
        }
      });
      actions.appendChild(dl);
      if (canShareFile(blob, filename)) {
        const sh = h('button', { class: 'btn btn-ghost btn-lg', type: 'button' }, `${icons.share}<span>Share / Save</span>`);
        sh.addEventListener('click', async () => {
          try { await shareFile(blob, filename, s.name || 'My Shroomie'); say('Shared.', 'ok'); }
          catch (err) { if (err?.name !== 'AbortError') say('Sharing isn’t available here — use Download PNG.', 'error'); }
        });
        actions.appendChild(sh);
      }
    } catch (err) {
      console.error(err);
      body.innerHTML = `<p class="export-error" role="alert">Sorry — the PNG couldn’t be created. ${esc(err.message || String(err))}</p>`;
      const retry = h('button', { class: 'btn btn-primary btn-lg', type: 'button' }, `${icons.reset}<span>Try again</span>`);
      retry.addEventListener('click', () => this.openExport());
      actions.appendChild(retry);
      this.toast('Export failed — see the export window.');
    } finally {
      setBusy(false);
      this._exporting = false;
    }
  }

  /* ------------------------------------------------------------ dialogs + toast */

  dialog({ title, body, confirm = 'OK', cancel = 'Cancel', danger = false }) {
    const dlg = $('#confirmDialog');
    $('h2', dlg).textContent = title;
    $('p', dlg).textContent = body;
    const ok = $('[data-ok]', dlg), no = $('[data-cancel]', dlg);
    ok.textContent = confirm; no.textContent = cancel;
    ok.classList.toggle('btn-danger', danger);
    return new Promise(resolve => {
      const done = (v) => { dlg.close(); resolve(v); };
      ok.onclick = () => done(true);
      no.onclick = () => done(false);
      dlg.oncancel = (e) => { e.preventDefault(); done(false); };
      dlg.showModal();
      no.focus();
    });
  }

  toast(msg, ms = 2400) {
    const t = this.el.toast;
    t.textContent = msg;
    t.classList.add('is-visible');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => t.classList.remove('is-visible'), ms);
  }
}

/* ------------------------------------------------------------ helpers */
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const round1 = v => Math.round(v * 10) / 10;
const wrapDeg = d => ((d + 540) % 360) - 180;
const pressFlash = (b) => { if (!b) return; b.classList.add('is-pressed'); setTimeout(() => b.classList.remove('is-pressed'), 120); };
const isDefaultT = (x) => x.x === 0 && x.y === 0 && x.s === 1 && x.r === 0 && !x.f && !(x.sp || 0);
const LOG_RANGE = Math.log(FEATURE_LIMITS.maxScale / FEATURE_LIMITS.minScale);
const scaleToSlider = s => Math.round(Math.log(s / FEATURE_LIMITS.minScale) / LOG_RANGE * 1000);
const sliderToScale = v => Math.round(FEATURE_LIMITS.minScale * Math.exp(v / 1000 * LOG_RANGE) * 1000) / 1000;
function toHex6(c) {
  if (/^#[0-9a-f]{3}$/i.test(c)) return '#' + c.slice(1).split('').map(x => x + x).join('');
  return c.slice(0, 7);
}
function luminance(hex) {
  const c = toHex6(hex).slice(1);
  const [r, g, b] = [0, 2, 4].map(i => parseInt(c.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Bring `el` into view inside its own scroll container only — never scrolls the page
 * (scrollIntoView would, on layouts where the page itself scrolls).
 */
function scrollWithin(container, el, axis = 'y') {
  if (!container || !el) return;
  const c = container.getBoundingClientRect(), r = el.getBoundingClientRect();
  if (axis === 'x') {
    if (container.scrollWidth <= container.clientWidth) return;
    if (r.left < c.left) container.scrollLeft -= c.left - r.left + 8;
    else if (r.right > c.right) container.scrollLeft += r.right - c.right + 8;
  } else {
    if (container.scrollHeight <= container.clientHeight) return;
    if (r.top < c.top) container.scrollTop -= c.top - r.top + 8;
    else if (r.bottom > c.bottom) container.scrollTop += r.bottom - c.bottom + 8;
  }
}
