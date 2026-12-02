/**
 * Interface: category tabs, thumbnail libraries, feature adjustment controls,
 * direct dragging on the preview, finishing step (name + export), dialogs.
 */
import { icons } from './icons.js';
import { renderScene, fitName, decorateFeatures, featureTransform, clampFeature, eyeSplit, SVG_NS } from './renderer.js';
import { FEATURES, RANDOMIZABLE, FEATURE_LIMITS, defaultState, identityTransform } from './state.js';
import { randomize, suggestName } from './random.js';
import { exportPNG, safeFilename, saveFile, blobToDataURL, getDownloadsCapability, canShareFile, shareFile } from './export.js';

/** Category definitions — order is the order shown in the UI. */
export const CATEGORIES = [
  { key: 'color', label: 'Color', title: 'Choose a color', kind: 'color' },
  { key: 'head', label: 'Head', title: 'Pick a head', kind: 'asset', thumb: 'fit' },
  { key: 'body', label: 'Body', title: 'Pick a body', kind: 'asset', thumb: 'fit' },
  { key: 'eyes', label: 'Eyes', title: 'Pick some eyes', kind: 'feature' },
  { key: 'mouth', label: 'Mouth', title: 'Pick a mouth', kind: 'feature' },
  { key: 'number', label: 'Number', title: 'Magic number', kind: 'number' },
  { key: 'zodiac', label: 'Zodiac', title: 'Zodiac sign', kind: 'zodiac' },
  { key: 'name', label: 'Name', title: 'Name & export', kind: 'finish' }
];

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
    this.target = 'eyes';         // feature the command box under the artboard is editing
    this.panelKey = '';
    this.scene = null;
    this.drag = null;
    this.exportResult = null;

    this.el = {
      preview: $('#preview'),
      dock: $('#dock'),
      tabs: $('#tabs'),
      panel: $('#panel'),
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
    this.renderPanel();
    this.updateChrome();
  }

  onChange(state, meta = {}) {
    this.updateDock();
    if (meta.locks) { this.updateChrome(); this.renderPanel(); return; }
    this.applyAccent();
    this.renderPreview(meta);
    this.renderPanel();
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
      btn.tabIndex = active ? 0 : -1;
      btn.classList.toggle('is-locked', store.locks.has(key));
    }
  }

  /* ------------------------------------------------------------ tabs */

  buildTabs() {
    const frag = document.createDocumentFragment();
    for (const cat of CATEGORIES) {
      const b = h('button', {
        class: `tab${cat.kind === 'finish' ? ' tab-finish' : ''}`, role: 'tab', 'data-key': cat.key,
        id: `tab-${cat.key}`, 'aria-controls': 'panel', type: 'button'
      }, `<span class="tab-icon">${icons[cat.key]}</span><span class="tab-label">${cat.label}</span><span class="tab-lock" aria-hidden="true">${icons.lock}</span>`);
      b.addEventListener('click', () => this.selectTab(cat.key));
      frag.appendChild(b);
    }
    this.el.tabs.replaceChildren(frag);
    this.el.tabs.addEventListener('keydown', (e) => {
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
      const keys = CATEGORIES.map(c => c.key);
      let i = keys.indexOf(this.tab);
      if (e.key === 'Home') i = 0;
      else if (e.key === 'End') i = keys.length - 1;
      else i = (i + (e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1) + keys.length) % keys.length;
      e.preventDefault();
      this.selectTab(keys[i], true);
    });
  }

  selectTab(key, focus = false) {
    if (this.tab === key) return;
    this.tab = key;
    this.updateChrome();
    this.renderPanel();
    if (FEATURES.includes(key)) this.setTarget(key, false);
    decorateFeatures(this.scene, this.ringSlot());
    const btn = $(`#tab-${key}`);
    scrollWithin(this.el.tabs, btn, 'x');
    if (focus) btn?.focus();
  }

  /* ------------------------------------------------------------ panel */

  renderPanel() {
    const cat = CATEGORIES.find(c => c.key === this.tab);
    const s = this.store.state;
    // Rebuild only when what thumbnails *look like* changes; otherwise just patch.
    const key = [cat.key, s.color, cat.key === 'color' ? `${s.head}` : ''].join('|');
    if (key !== this.panelKey) {
      this.panelKey = key;
      const scroller = this.el.panel;
      const keepScroll = scroller.dataset.tab === cat.key ? scroller.scrollTop : 0;
      scroller.replaceChildren(this.buildPanel(cat));
      scroller.dataset.tab = cat.key;
      scroller.setAttribute('aria-labelledby', `tab-${cat.key}`);
      scroller.scrollTop = keepScroll;
      requestAnimationFrame(() => {
        this.fitThumbnails();
        // long libraries (64 eyes…): bring the current pick into view when the tab opens
        if (!keepScroll) scrollWithin(scroller, scroller.querySelector('.tile.is-selected'));
      });
    }
    this.patchPanel(cat);
  }

  buildPanel(cat) {
    const wrap = h('div', { class: `panel-inner panel-${cat.kind}` });
    const s = this.store.state;
    if (cat.kind === 'finish') { wrap.appendChild(this.buildFinish()); return wrap; }

    const header = h('div', { class: 'panel-head' });
    const count = this.countFor(cat);
    header.appendChild(h('div', { class: 'panel-title' }, `<h2>${cat.title}</h2><span class="count">${count}</span>`));
    if (RANDOMIZABLE.includes(cat.key)) {
      const lock = h('button', { class: 'lock-btn', type: 'button', 'data-action': 'lock', 'aria-pressed': 'false' });
      lock.addEventListener('click', () => {
        const locked = this.store.toggleLock(cat.key);
        this.toast(locked ? `${cat.label} locked — Randomize will keep it.` : `${cat.label} unlocked.`);
      });
      header.appendChild(lock);
    }
    wrap.appendChild(header);

    const grid = h('div', { class: `grid grid-${cat.kind}`, role: 'listbox', 'aria-label': cat.title });
    const roles = this.lib.color(s.color).roles;
    const add = (id, label, art, extraClass = '', sub = '') => {
      const b = h('button', { class: `tile ${extraClass}`, type: 'button', role: 'option', 'data-id': id, title: label, 'aria-label': label });
      const artBox = h('span', { class: 'tile-art' });
      if (art) artBox.appendChild(art);
      b.appendChild(artBox);
      b.appendChild(h('span', { class: 'tile-label' }, `${esc(label)}${sub ? `<small>${esc(sub)}</small>` : ''}`));
      b.appendChild(h('span', { class: 'tile-check', 'aria-hidden': 'true' }, icons.check));
      b.addEventListener('click', () => this.choose(cat.key, id));
      grid.appendChild(b);
    };

    if (cat.kind === 'asset' || cat.kind === 'feature') {
      for (const a of this.lib.list(cat.key)) {
        // Heads/bodies: live vector thumbnails in the chosen colour. Features: the optimised
        // SVG file as a lazy <img> (tiny, cached, and reused when the part is picked).
        const art = !a.file ? h('span', { class: 'tile-none' }, icons.none)
          : cat.thumb === 'fit' ? this.thumb(a.file, roles, 1.12)
          : a.thumbnail ? h('img', { src: `assets/${a.thumbnail}`, alt: '', loading: 'lazy', decoding: 'async', draggable: 'false' })
          : this.thumb(a.file, roles, 1.5);
        add(a.id, a.name, art, a.file ? '' : 'tile-empty');
      }
    } else if (cat.kind === 'color') {
      const head = this.lib.get('head', s.head);
      for (const c of this.lib.colors) {
        const art = head ? this.thumb(head.file, c.roles, 1.12) : null;
        add(c.id, c.name, art, 'tile-color');
        grid.lastChild.style.setProperty('--swatch', c.roles.primary);
      }
    } else if (cat.kind === 'number') {
      for (const n of this.lib.manifest.magicNumbers) {
        const art = h('span', { class: 'num-art' }, String(n));
        add(String(n), `Number ${n}`, art, 'tile-number');
      }
    } else if (cat.kind === 'zodiac') {
      for (const z of this.lib.list('zodiac')) add(z.id, z.name, this.thumb(z.file, roles, false), 'tile-zodiac', z.dates);
    }
    wrap.appendChild(grid);

    return wrap;
  }

  countFor(cat) {
    if (cat.kind === 'color') return `${this.lib.colors.length} colors`;
    if (cat.kind === 'number') return 'Every Shroomie has one';
    if (cat.kind === 'zodiac') return '12 signs';
    const n = this.lib.list(cat.key).filter(a => a.file || a.type).length;
    return `${n} ${n === 1 ? 'option' : 'options'}`;
  }

  patchPanel(cat) {
    const s = this.store.state;
    const p = this.el.panel;
    const current = cat.kind === 'color' ? s.color : cat.kind === 'number' ? String(s.number) : s[cat.key];
    p.querySelectorAll('.tile').forEach(t => {
      const sel = t.dataset.id === current;
      t.classList.toggle('is-selected', sel);
      t.setAttribute('aria-selected', sel);
    });
    const lock = p.querySelector('[data-action="lock"]');
    if (lock) {
      const locked = this.store.locks.has(cat.key);
      lock.setAttribute('aria-pressed', locked);
      lock.classList.toggle('is-locked', locked);
      lock.innerHTML = `${locked ? icons.lock : icons.unlock}<span>${locked ? 'Locked' : 'Lock'}</span>`;
      lock.title = locked ? 'Unlock: Randomize may change this' : 'Lock: keep this when randomizing';
    }
    if (cat.kind === 'finish') {
      const input = p.querySelector('#nameInput');
      if (input && document.activeElement !== input) input.value = s.name;
      const show = p.querySelector('#showName');
      if (show) show.checked = s.showName;
      const fn = p.querySelector('.filename');
      if (fn) fn.textContent = safeFilename(s.name);
      const sum = p.querySelector('.summary');
      if (sum) sum.innerHTML = this.summaryHTML();
    }
  }

  /** Build a thumbnail <svg>. `fit` (a padding factor) crops it around the drawn artwork. */
  thumb(file, roles, fit, thumbnailPath, cover = false) {
    if (thumbnailPath) return h('img', { src: `assets/${thumbnailPath}`, alt: '', loading: 'lazy', draggable: 'false' });
    const tpl = this.lib.template(file);
    if (!tpl) return h('span', { class: 'tile-none' }, icons.none);
    const art = this.lib.instantiate(file, roles);
    const [x, y, w, hh] = tpl.viewBox;
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', tpl.viewBox.join(' '));
    svg.setAttribute('preserveAspectRatio', cover ? 'xMidYMid slice' : 'xMidYMid meet');
    svg.setAttribute('aria-hidden', 'true');
    art.setAttribute('x', x); art.setAttribute('y', y); art.setAttribute('width', w); art.setAttribute('height', hh);
    const g = document.createElementNS(SVG_NS, 'g');
    g.appendChild(art);
    svg.appendChild(g);
    if (fit) { svg.dataset.fit = file; svg.dataset.pad = fit; }
    return svg;
  }

  /** Crop head/body thumbnails to their drawn bounds (measured once per file). */
  fitThumbnails() {
    this._bbox ??= new Map();
    this.el.panel.querySelectorAll('svg[data-fit]').forEach(svg => {
      const file = svg.dataset.fit;
      const pad = Number(svg.dataset.pad) || 1.12;
      const key = `${file}|${pad}`;
      let vb = this._bbox.get(key);
      if (!vb) {
        try {
          const b = svg.firstChild.getBBox();
          if (!b.width) return;
          const side = Math.max(b.width, b.height, 40) * pad;
          vb = [b.x + b.width / 2 - side / 2, b.y + b.height / 2 - side / 2, side, side].map(n => Math.round(n));
          this._bbox.set(key, vb);
        } catch { return; }
      }
      svg.setAttribute('viewBox', vb.join(' '));
    });
  }

  /* ------------------------------------------------------------ command box (dock) */

  /** Selection ring: shown while a feature tab is open or the command box is in use. */
  ringSlot() {
    return FEATURES.includes(this.tab) || this._dockActive || this.drag ? this.target : null;
  }

  setTarget(slot, redraw = true) {
    if (!FEATURES.includes(slot)) return;
    this.target = slot;
    this.updateDock();
    if (redraw && this.scene) decorateFeatures(this.scene, this.ringSlot());
  }

  /**
   * The transformation command box, docked directly under the artboard so a part can be
   * picked in the panel and adjusted without scrolling. One box for both features.
   */
  buildDock() {
    const dock = this.el.dock;
    const btn = (action, inner, label, opts = {}) => {
      const b = h('button', { class: `pad-btn ${opts.cls || ''}`, type: 'button', 'data-adjust': action, 'aria-label': label, title: label }, inner);
      this.bindRepeat(b, (n) => this.adjust(this.target, action, n), opts.repeat ?? true);
      return b;
    };

    // Row 1 — which feature · Reset · Random
    const top = h('div', { class: 'dock-row dock-top' });
    const seg = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Feature to adjust' });
    for (const slot of FEATURES) {
      const b = h('button', { class: 'seg-btn', type: 'button', role: 'radio', 'data-target': slot },
        `${icons[slot]}<span>${slot === 'eyes' ? 'Eyes' : 'Mouth'}</span>`);
      b.addEventListener('click', () => this.setTarget(slot));
      seg.appendChild(b);
    }
    const reset = h('button', { class: 'act-btn', type: 'button', 'data-adjust': 'reset', title: 'Reset this feature’s position, size, rotation, flip and spacing' }, `${icons.reset}<span>Reset</span>`);
    reset.addEventListener('click', () => this.adjust(this.target, 'reset'));
    const random = h('button', { class: 'act-btn', type: 'button', 'data-action': 'feature-random', title: 'Pick a different design for this feature' }, `${icons.dice}<span>Random</span>`);
    random.addEventListener('click', () => this.randomFeature(this.target));
    top.append(seg, h('span', { class: 'dock-spacer' }), reset, random);

    // Row 2 — D-pad (one controller piece, four buttons) · rotate left · rotate right · flip
    const mid = h('div', { class: 'dock-row dock-mid' });
    const dpad = h('div', { class: 'dpad', role: 'group', 'aria-label': 'Move' });
    dpad.append(
      btn('up', icons.up, 'Move up', { cls: 'd-up' }),
      btn('left', icons.left, 'Move left', { cls: 'd-left' }),
      h('span', { class: 'd-center', 'aria-hidden': 'true' }),
      btn('right', icons.right, 'Move right', { cls: 'd-right' }),
      btn('down', icons.down, 'Move down', { cls: 'd-down' })
    );
    const turn = h('div', { class: 'turn', role: 'group', 'aria-label': 'Rotate and flip' });
    turn.append(
      btn('ccw', icons.rotateCCW, 'Rotate left', { cls: 'big-btn' }),
      btn('cw', icons.rotateCW, 'Rotate right', { cls: 'big-btn' }),
      btn('flip', `${icons.flip}<span>Flip</span>`, 'Flip horizontally', { cls: 'big-btn big-text', repeat: false })
    );
    mid.append(dpad, turn);

    // Rows 3–4 — sliders (one undo step per drag: releasing closes the step)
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
      const slot = this.target, v = sliderToScale(Number(scale.input.value));
      this.store.commit(d => { d.transforms[slot] = clampFeature(this.lib, d, slot, { ...d.transforms[slot], s: v }); }, { coalesce: `size-${slot}`, meta: { drag: true } });
    });
    const spacing = sliderRow('Spacing', 'dock-spacing', { min: -100, max: 100, step: 1, 'aria-label': 'Eye spacing', list: 'mm-sp-ticks' });
    spacing.input.addEventListener('input', () => {
      if (this.target !== 'eyes') return;
      const v = Math.abs(Number(spacing.input.value)) <= 3 ? 0 : Number(spacing.input.value) / 100; // gentle snap to "as drawn"
      this.store.commit(d => { d.transforms.eyes.sp = v; }, { coalesce: 'eye-spacing', meta: { drag: true } });
    });
    spacing.row.appendChild(h('datalist', { id: 'mm-sp-ticks' }, '<option value="0"></option>'));

    dock.replaceChildren(top, mid, scale.row, spacing.row);
    // the selection ring shows while the panel is in use
    const ring = () => decorateFeatures(this.scene, this.ringSlot());
    dock.addEventListener('pointerenter', () => { this._dockActive = true; ring(); });
    dock.addEventListener('pointerleave', () => { this._dockActive = dock.contains(document.activeElement); ring(); });
    dock.addEventListener('focusin', () => { this._dockActive = true; ring(); });
    dock.addEventListener('focusout', (e) => { if (!dock.contains(e.relatedTarget)) { this._dockActive = false; ring(); } });
    this.updateDock();
  }

  /** Reflect the current target + its own saved values in the panel (nothing is reset on switch). */
  updateDock() {
    const dock = this.el.dock;
    if (!dock?.firstChild) return;
    const s = this.store.state, slot = this.target, t = s.transforms[slot];
    dock.dataset.target = slot;
    dock.querySelectorAll('.seg-btn').forEach(b => b.setAttribute('aria-checked', b.dataset.target === slot));
    const isDefault = (x) => x.x === 0 && x.y === 0 && x.s === 1 && x.r === 0 && !x.f && !(x.sp || 0);
    dock.querySelector('[data-adjust="reset"]').disabled = isDefault(t);
    dock.querySelector('[data-adjust="flip"]').setAttribute('aria-pressed', t.f);
    const scale = dock.querySelector('.dock-scale input');
    if (document.activeElement !== scale) scale.value = scaleToSlider(t.s);
    scale.setAttribute('aria-valuetext', `${Math.round(t.s * 100)}%`);
    scale.title = `${slot === 'eyes' ? 'Eyes' : 'Mouth'} size: ${Math.round(t.s * 100)}%`;
    // spacing: eyes only, and only for designs whose two eyes are separate pieces
    const split = eyeSplit(this.lib, this.lib.get('eyes', s.eyes));
    const can = slot === 'eyes' && split.ok;
    const row = dock.querySelector('.dock-spacing');
    const sp = row.querySelector('input');
    sp.disabled = !can;
    row.classList.toggle('is-disabled', !can);
    row.title = slot !== 'eyes' ? 'Spacing adjusts the eyes — switch to Eyes'
      : split.ok || split.reason === 'loading' ? 'Move the eyes closer together or farther apart'
      : 'These eyes are drawn as one piece, so their spacing can’t change';
    if (document.activeElement !== sp) sp.value = Math.round((s.transforms.eyes.sp || 0) * 100);
  }

  /** Panel "Random": a different design for the active feature only (its adjustments are kept). */
  randomFeature(slot) {
    const ids = this.lib.list(slot).filter(a => a.randomizable !== false).map(a => a.id);
    const pool = ids.filter(id => id !== this.store.state[slot]);
    if (!pool.length) return;
    const id = pool[Math.floor(Math.random() * pool.length)];
    this.store.commit(d => { d[slot] = id; });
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

  buildFinish() {
    const s = this.store.state;
    const box = h('div', { class: 'finish' });
    box.innerHTML = `
      <div class="finish-step">Final step</div>
      <h2 class="finish-title">Name your Shroomie</h2>
      <div class="name-field">
        <input id="nameInput" type="text" maxlength="40" placeholder="e.g. Sir Puffkins" autocomplete="off" autocapitalize="words" spellcheck="false" enterkeyhint="done" aria-label="Shroomie name">
        <button class="icon-btn suggest" type="button" title="Suggest a name" aria-label="Suggest a name">${icons.dice}</button>
      </div>
      <label class="switch-row">
        <span>Show name on artwork</span>
        <input id="showName" type="checkbox" role="switch">
        <span class="switch" aria-hidden="true"><span></span></span>
      </label>
      <div class="summary"></div>
      <button class="btn btn-primary btn-xl" type="button" data-action="export">${icons.download}<span>Export PNG</span></button>
      <p class="export-meta">2048 × 2048 · lossless PNG · <span class="filename"></span></p>`;
    const input = box.querySelector('#nameInput');
    input.value = s.name;
    input.addEventListener('input', () => this.store.commit(d => { d.name = input.value; }, { coalesce: 'name', meta: { typing: true } }));
    input.addEventListener('keydown', e => { if (e.key === 'Enter') input.blur(); });
    box.querySelector('.suggest').addEventListener('click', () => {
      const n = suggestName();
      this.store.commit(d => { d.name = n; d.showName = true; });
      input.value = n;
    });
    box.querySelector('#showName').addEventListener('change', e => this.store.commit(d => { d.showName = e.target.checked; }));
    box.querySelector('[data-action="export"]').addEventListener('click', () => this.openExport());
    return box;
  }

  summaryHTML() {
    const s = this.store.state;
    const c = this.lib.color(s.color);
    const z = this.lib.get('zodiac', s.zodiac);
    const chip = (label, val, sw) => `<span class="chip">${sw ? `<i style="background:${sw}"></i>` : ''}<b>${esc(label)}</b>${esc(val)}</span>`;
    return [
      chip('Head', this.lib.get('head', s.head)?.name ?? '—'),
      chip('Body', this.lib.get('body', s.body)?.name ?? '—'),
      chip('', c.name, c.roles.primary),
      chip('No.', String(s.number)),
      chip('', z?.name ?? '—')
    ].join('');
  }

  choose(slot, id) {
    if (FEATURES.includes(slot)) this.setTarget(slot); // picking eyes/mouth from the library points the panel at it
    this.store.commit(d => {
      if (slot === 'color') d.color = id;
      else if (slot === 'number') d.number = Number(id);
      else d[slot] = id;
    });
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
      this.setTarget(slot, false); // the command box follows whatever you grab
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
      if ((FEATURES.includes(this.tab) || this._dockActive) && !e.target.closest?.('.tabs')) {
        const map = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', '+': 'bigger', '=': 'bigger', '-': 'smaller', '[': 'ccw', ']': 'cw' };
        if (map[e.key]) { e.preventDefault(); this.adjust(this.target, map[e.key]); }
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
    const triggers = [this.el.exportBtn, ...this.el.panel.querySelectorAll('[data-action="export"]')];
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
