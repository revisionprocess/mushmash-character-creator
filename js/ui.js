/**
 * Interface: category tabs, thumbnail libraries, feature adjustment controls,
 * direct dragging on the preview, finishing step (name + export), dialogs.
 */
import { icons } from './icons.js';
import { renderScene, fitName, decorateFeatures, featureTransform, SVG_NS } from './renderer.js';
import { FEATURES, RANDOMIZABLE, defaultState, identityTransform } from './state.js';
import { randomize, suggestName } from './random.js';
import { exportPNG, safeFilename, downloadBlob, canShareFile, shareFile } from './export.js';

/** Category definitions — order is the order shown in the UI. */
export const CATEGORIES = [
  { key: 'head', label: 'Head', title: 'Pick a head', kind: 'asset', thumb: 'fit' },
  { key: 'body', label: 'Body', title: 'Pick a body', kind: 'asset', thumb: 'fit' },
  { key: 'eyes', label: 'Eyes', title: 'Pick some eyes', kind: 'feature' },
  { key: 'mouth', label: 'Mouth', title: 'Pick a mouth', kind: 'feature' },
  { key: 'nose', label: 'Nose', title: 'Pick a nose', kind: 'feature' },
  { key: 'color', label: 'Color', title: 'Choose a color', kind: 'color' },
  { key: 'number', label: 'Number', title: 'Magic number', kind: 'number' },
  { key: 'zodiac', label: 'Zodiac', title: 'Zodiac sign', kind: 'zodiac' },
  { key: 'background', label: 'Scene', title: 'Background', kind: 'background' },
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
    this.tab = 'head';
    this.panelKey = '';
    this.scene = null;
    this.drag = null;
    this.exportResult = null;

    this.el = {
      preview: $('#preview'),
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
    if (meta.locks) { this.updateChrome(); this.renderPanel(); return; }
    this.applyAccent();
    this.renderPreview(meta);
    this.renderPanel();
    this.updateChrome();
  }

  /**
   * Draw the preview. If some parts (eyes, mouths, backgrounds load on demand) are not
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
    decorateFeatures(scene, FEATURES.includes(this.tab) ? this.tab : null);
    this.animateChanges(meta);
  }

  animateChanges(meta) {
    const prev = meta.prev;
    if (!prev || meta.drag) return;
    const s = this.store.state;
    const changed = [];
    for (const k of ['head', 'body', 'eyes', 'mouth', 'nose', 'background']) if (prev[k] !== s[k]) changed.push(k);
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
    decorateFeatures(this.scene, FEATURES.includes(key) ? key : null);
    const btn = $(`#tab-${key}`);
    btn?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
    if (focus) btn?.focus();
  }

  /* ------------------------------------------------------------ panel */

  renderPanel() {
    const cat = CATEGORIES.find(c => c.key === this.tab);
    const s = this.store.state;
    // Rebuild only when what thumbnails *look like* changes; otherwise just patch.
    const key = [cat.key, s.color, cat.key === 'color' ? `${s.head}` : '', cat.key === 'background' ? s.background === 'solid' : ''].join('|');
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
        if (!keepScroll) scroller.querySelector('.tile.is-selected')?.scrollIntoView({ block: 'nearest' });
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
    } else if (cat.kind === 'background') {
      for (const b of this.lib.list('background')) {
        let art;
        if (b.type === 'transparent') art = h('span', { class: 'bg-art bg-checker' });
        else if (b.type === 'solid') { art = h('span', { class: 'bg-art bg-solid' }); }
        else if (b.type === 'image') {
          art = h('img', { class: 'bg-art bg-img', src: `assets/${b.thumbnail || b.file}`, alt: '', loading: 'lazy', decoding: 'async', draggable: 'false', style: `background:${b.base || '#fff'}` });
        }
        else art = this.thumb(b.file, roles, false, b.thumbnail, true);
        add(b.id, b.name, art, 'tile-bg');
      }
    }
    wrap.appendChild(grid);

    if (cat.kind === 'background' && s.background === 'solid') wrap.appendChild(this.buildSolidPicker());
    if (cat.kind === 'feature') wrap.appendChild(this.buildAdjust(cat.key));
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
    p.querySelectorAll('.bg-solid').forEach(e => e.style.setProperty('--solid', s.bgColor));
    p.querySelectorAll('.swatch').forEach(sw => sw.classList.toggle('is-selected', !!sw.dataset.color && sw.dataset.color.toLowerCase() === s.bgColor.toLowerCase()));
    const solidCustom = p.querySelector('.swatch-custom input');
    if (solidCustom) solidCustom.value = toHex6(s.bgColor);
    if (cat.kind === 'feature') {
      const t = s.transforms[cat.key];
      const modified = JSON.stringify(t) !== JSON.stringify(identityTransform());
      const reset = p.querySelector('[data-adjust="reset"]');
      if (reset) reset.disabled = !modified;
      const flip = p.querySelector('[data-adjust="flip"]');
      if (flip) flip.setAttribute('aria-pressed', t.f);
      const hasArt = !!this.lib.get(cat.key, s[cat.key])?.file;
      p.querySelector('.adjust')?.classList.toggle('is-disabled', !hasArt);
      p.querySelector('.adjust-badge')?.toggleAttribute('hidden', !modified);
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

  buildSolidPicker() {
    const box = h('div', { class: 'solid-picker' }, '<h3>Solid color</h3>');
    const row = h('div', { class: 'swatches' });
    for (const c of this.lib.manifest.solidColors || []) {
      const b = h('button', { class: 'swatch', type: 'button', 'data-color': c, 'aria-label': `Background ${c}`, style: `--c:${c}` });
      b.addEventListener('click', () => this.store.commit(d => { d.bgColor = c; }));
      row.appendChild(b);
    }
    const custom = h('label', { class: 'swatch swatch-custom', title: 'Custom color', 'data-color': '' }, `${icons.color}<input type="color" aria-label="Custom background color">`);
    const input = custom.querySelector('input');
    input.addEventListener('input', () => this.store.commit(d => { d.bgColor = input.value; }, { coalesce: 'bgcolor' }));
    row.appendChild(custom);
    box.appendChild(row);
    return box;
  }

  buildAdjust(slot) {
    const open = this.store.prefs.adjustOpen;
    const box = h('div', { class: `adjust${open ? ' is-open' : ''}` });
    const toggle = h('button', { class: 'adjust-toggle', type: 'button', 'aria-expanded': open },
      `${icons.sliders}<span>Adjust position</span><span class="adjust-badge" hidden>edited</span><span class="chev">${icons.down}</span>`);
    toggle.addEventListener('click', () => {
      const now = !box.classList.contains('is-open');
      box.classList.toggle('is-open', now);
      toggle.setAttribute('aria-expanded', now);
      if (now) body.addEventListener('transitionend', () => box.scrollIntoView({ block: 'nearest' }), { once: true });
      this.store.setPref('adjustOpen', now);
    });
    box.appendChild(toggle);

    const body = h('div', { class: 'adjust-body' });
    const btn = (action, icon, label, cls = '') => {
      const b = h('button', { class: `pad-btn ${cls}`, type: 'button', 'data-adjust': action, 'aria-label': label, title: label }, icon);
      this.bindRepeat(b, () => this.adjust(slot, action), !['flip', 'reset'].includes(action));
      return b;
    };
    const dpad = h('div', { class: 'dpad' });
    dpad.append(btn('up', icons.up, 'Move up', 'd-up'), btn('left', icons.left, 'Move left', 'd-left'),
      h('span', { class: 'd-center', 'aria-hidden': 'true' }, icons.move),
      btn('right', icons.right, 'Move right', 'd-right'), btn('down', icons.down, 'Move down', 'd-down'));
    const tools = h('div', { class: 'tools' });
    const pair = (label, a, b) => { const g = h('div', { class: 'tool-pair' }); g.append(a, b); g.appendChild(h('span', { class: 'tool-label' }, label)); return g; };
    tools.append(
      pair('Size', btn('smaller', icons.smaller, 'Smaller'), btn('bigger', icons.bigger, 'Bigger')),
      pair('Rotate', btn('ccw', icons.rotateCCW, 'Rotate counter-clockwise'), btn('cw', icons.rotateCW, 'Rotate clockwise')),
      pair('Flip · Reset', btn('flip', icons.flip, 'Flip horizontally'), btn('reset', icons.reset, `Reset ${slot}`))
    );
    body.append(dpad, tools);
    box.appendChild(body);
    box.appendChild(h('p', { class: 'hint' }, `${icons.sparkle}<span>Tip: drag the ${slot} right on your Shroomie.</span>`));
    return box;
  }

  /** Press = act once; hold = repeat (one undo step per hold). */
  bindRepeat(button, fn, repeat) {
    let timer = null, interval = null;
    const stop = () => { clearTimeout(timer); clearInterval(interval); timer = interval = null; };
    button.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || button.disabled) return;
      e.preventDefault();
      fn();
      if (repeat) timer = setTimeout(() => { interval = setInterval(fn, 60); }, 380);
    });
    ['pointerup', 'pointerleave', 'pointercancel', 'blur'].forEach(ev => button.addEventListener(ev, stop));
    button.addEventListener('click', (e) => { if (e.detail === 0) fn(); }); // keyboard activation
    button.addEventListener('contextmenu', e => e.preventDefault());
  }

  adjust(slot, action) {
    if (!this.lib.get(slot, this.store.state[slot])?.file) return;
    this.store.commit(d => {
      const t = d.transforms[slot];
      switch (action) {
        case 'up': t.y -= MOVE_STEP; break;
        case 'down': t.y += MOVE_STEP; break;
        case 'left': t.x -= MOVE_STEP; break;
        case 'right': t.x += MOVE_STEP; break;
        case 'bigger': t.s = Math.min(4, t.s * SCALE_STEP); break;
        case 'smaller': t.s = Math.max(0.25, t.s / SCALE_STEP); break;
        case 'cw': t.r = wrapDeg(t.r + ROTATE_STEP); break;
        case 'ccw': t.r = wrapDeg(t.r - ROTATE_STEP); break;
        case 'flip': t.f = !t.f; break;
        case 'reset': d.transforms[slot] = identityTransform(); break;
      }
      for (const k of ['x', 'y', 's', 'r']) if (d.transforms[slot][k] !== undefined) d.transforms[slot][k] = Math.round(d.transforms[slot][k] * 1000) / 1000;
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
      const headGroup = this.scene.querySelector('[data-head]');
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
      if (this.tab !== slot) this.selectTab(slot);
      decorateFeatures(this.scene, slot);
    });
    host.addEventListener('pointermove', (e) => {
      const d = this.drag;
      if (!d || e.pointerId !== d.id) return;
      if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 4) return;
      d.moved = true;
      const p = d.toLocal(e);
      d.t = { ...d.t0, x: round1(d.t0.x + p.x - d.start.x), y: round1(d.t0.y + p.y - d.start.y) };
      d.t.x = clamp(d.t.x, -150, 150); d.t.y = clamp(d.t.y, -150, 150);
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
      if (FEATURES.includes(this.tab) && !e.target.closest?.('.tabs')) {
        const map = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', '+': 'bigger', '=': 'bigger', '-': 'smaller', '[': 'ccw', ']': 'cw' };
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

  async openExport() {
    const dlg = $('#exportDialog');
    const s = this.store.state;
    const filename = safeFilename(s.name);
    const body = $('.export-body', dlg);
    const actions = $('.export-actions', dlg);
    body.innerHTML = `<div class="export-loading"><span class="spinner"></span><p>Painting your Shroomie…</p></div>`;
    actions.innerHTML = '';
    $('.export-title', dlg).textContent = s.name.trim() ? `${s.name.trim()} is ready!` : 'Your Shroomie is ready!';
    if (!dlg.open) dlg.showModal();
    try {
      await this.idle; // the selected background / parts must be on screen first
      const { blob } = await exportPNG(this.scene, 2048);
      this.exportResult = { blob, filename };
      const url = URL.createObjectURL(blob);
      const isTransparent = this.lib.get('background', s.background)?.type === 'transparent';
      body.innerHTML = `<figure class="export-figure${isTransparent ? ' is-transparent' : ''}"><img alt="Exported Shroomie" src="${url}"></figure>
        <p class="export-meta">${esc(filename)} · 2048 × 2048 · ${(blob.size / 1024).toFixed(0)} KB${isTransparent ? ' · transparent' : ''}</p>`;
      const dl = h('button', { class: 'btn btn-primary btn-lg', type: 'button' }, `${icons.download}<span>Download</span>`);
      dl.addEventListener('click', () => { downloadBlob(blob, filename); this.toast('Saved! Check your downloads.'); });
      actions.appendChild(dl);
      if (canShareFile(blob, filename)) {
        const sh = h('button', { class: 'btn btn-ghost btn-lg', type: 'button' }, `${icons.share}<span>Share / Save</span>`);
        sh.addEventListener('click', async () => {
          try { await shareFile(blob, filename, s.name || 'My Shroomie'); } catch (err) { if (err?.name !== 'AbortError') this.toast('Sharing is not available — use Download.'); }
        });
        actions.appendChild(sh);
        body.insertAdjacentHTML('beforeend', '<p class="export-tip">On phones, “Share / Save” lets you save straight to Photos.</p>');
      }
      dlg.addEventListener('close', () => URL.revokeObjectURL(url), { once: true });
    } catch (err) {
      console.error(err);
      body.innerHTML = `<p class="export-error">Sorry — the export failed in this browser. (${esc(err.message || String(err))})</p>`;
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
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round1 = v => Math.round(v * 10) / 10;
const wrapDeg = d => ((d + 540) % 360) - 180;
function toHex6(c) {
  if (/^#[0-9a-f]{3}$/i.test(c)) return '#' + c.slice(1).split('').map(x => x + x).join('');
  return c.slice(0, 7);
}
function luminance(hex) {
  const c = toHex6(hex).slice(1);
  const [r, g, b] = [0, 2, 4].map(i => parseInt(c.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
