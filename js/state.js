/**
 * Character state, undo/redo history and local persistence.
 *
 * The whole character is one small plain object, so history is a list of
 * snapshots. Every change goes through `store.commit()`, which makes undo/redo
 * cover asset swaps, colours, transforms, name edits — everything.
 */

export const FEATURES = ['eyes', 'mouth'];
export const RANDOMIZABLE = ['color', 'head', 'body', 'eyes', 'mouth', 'number', 'zodiac'];

/**
 * Eyes/mouth adjustment limits — one place to change them.
 * Scale is a multiplier on the asset's default size. Position is free: the renderer only
 * keeps the feature's centre inside the square (edgeMargin, canvas units) so it can't be lost.
 */
export const FEATURE_LIMITS = { minScale: 0.1, maxScale: 8, edgeMargin: 12 };

// v2: official art uses different ids and art-unit transforms, so V1 saves are not reused.
const STORAGE_KEY = 'mushmash.v2.character';
const PREFS_KEY = 'mushmash.v1.prefs';
const HISTORY_LIMIT = 150;

/** sp = eye spacing, -1 (touching) … 0 (as drawn) … +1 (wide); only used for eyes. */
export const identityTransform = () => ({ x: 0, y: 0, s: 1, r: 0, f: false, sp: 0 });

export function defaultState(lib) {
  const d = lib.manifest.defaults || {};
  const first = slot => lib.list(slot)[0]?.id;
  const pick = (slot, id) => (lib.get(slot, id) ? id : first(slot));
  return {
    color: lib.colors.some(c => c.id === d.color) ? d.color : lib.colors[0].id,
    head: pick('head', d.head),
    body: pick('body', d.body),
    eyes: pick('eyes', d.eyes),
    mouth: pick('mouth', d.mouth),
    number: lib.manifest.magicNumbers.includes(d.number) ? d.number : lib.manifest.magicNumbers[0],
    zodiac: pick('zodiac', d.zodiac),
    name: '',
    showName: true,
    transforms: { eyes: identityTransform(), mouth: identityTransform() }
  };
}

/**
 * Repair a saved/foreign state against the current library (assets may have been removed).
 * Only known fields are copied, so fields from older versions (V2's nose, background,
 * bgColor) are dropped silently.
 */
export function sanitizeState(raw, lib) {
  const base = defaultState(lib);
  if (!raw || typeof raw !== 'object') return base;
  const s = { ...base };
  for (const slot of ['head', 'body', 'eyes', 'mouth', 'zodiac']) {
    if (typeof raw[slot] === 'string' && lib.get(slot, raw[slot])) s[slot] = raw[slot];
  }
  if (lib.colors.some(c => c.id === raw.color)) s.color = raw.color;
  if (lib.manifest.magicNumbers.includes(raw.number)) s.number = raw.number;
  if (typeof raw.name === 'string') s.name = raw.name.slice(0, 40);
  if (typeof raw.showName === 'boolean') s.showName = raw.showName;
  for (const f of FEATURES) {
    const t = raw.transforms?.[f];
    if (t && typeof t === 'object') {
      s.transforms[f] = {
        x: num(t.x, 0, -2000, 2000), y: num(t.y, 0, -2000, 2000), // re-clamped to the canvas on render
        s: num(t.s, 1, FEATURE_LIMITS.minScale, FEATURE_LIMITS.maxScale), r: num(t.r, 0, -360, 360), f: !!t.f,
        sp: f === 'eyes' ? num(t.sp, 0, -1, 1) : 0
      };
    }
  }
  return s;
}

const num = (v, d, lo, hi) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const clone = o => JSON.parse(JSON.stringify(o));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export class Store {
  constructor(lib) {
    this.lib = lib;
    const saved = storage.read(STORAGE_KEY);
    const prefs = storage.read(PREFS_KEY) || {};
    this.state = sanitizeState(saved, lib);
    this.restored = !!saved;
    this.locks = new Set((prefs.locks || []).filter(l => RANDOMIZABLE.includes(l)));
    this.prefs = { theme: prefs.theme === 'light' ? 'light' : 'dark', adjustOpen: !!prefs.adjustOpen };
    this.past = [];
    this.future = [];
    this.listeners = new Set();
    this._coalesce = null;
  }

  subscribe(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(meta = {}) { for (const fn of this.listeners) fn(this.state, meta); }

  /**
   * Apply a change. `mutate` receives a draft copy.
   * `coalesce`: a key — consecutive commits with the same key within 1.2 s
   * share one undo step (typing a name, holding a move button…).
   */
  commit(mutate, { coalesce = null, meta = {} } = {}) {
    const before = this.state;
    const draft = clone(before);
    mutate(draft);
    if (same(draft, before)) return false;
    const now = Date.now();
    const merge = coalesce && this._coalesce && this._coalesce.key === coalesce && now - this._coalesce.t < 1200;
    if (!merge) {
      this.past.push(before);
      if (this.past.length > HISTORY_LIMIT) this.past.shift();
    }
    this._coalesce = coalesce ? { key: coalesce, t: now } : null;
    this.future = [];
    this.state = draft;
    this.save();
    this.emit({ prev: before, ...meta });
    return true;
  }

  /** Commit a change whose "before" snapshot was taken earlier (used by drag). */
  commitFrom(before, mutate, meta = {}) {
    const draft = clone(this.state);
    mutate(draft);
    this.state = draft;
    if (!same(draft, before)) {
      this.past.push(before);
      if (this.past.length > HISTORY_LIMIT) this.past.shift();
      this.future = [];
      this._coalesce = null;
      this.save();
    }
    this.emit({ prev: before, ...meta });
  }

  canUndo() { return this.past.length > 0; }
  canRedo() { return this.future.length > 0; }
  undo() {
    if (!this.canUndo()) return;
    const prev = this.state;
    this.future.push(prev);
    this.state = this.past.pop();
    this._coalesce = null;
    this.save();
    this.emit({ prev, history: 'undo' });
  }
  redo() {
    if (!this.canRedo()) return;
    const prev = this.state;
    this.past.push(prev);
    this.state = this.future.pop();
    this._coalesce = null;
    this.save();
    this.emit({ prev, history: 'redo' });
  }

  isDefault() { return same(this.state, defaultState(this.lib)); }

  toggleLock(slot) {
    if (this.locks.has(slot)) this.locks.delete(slot); else this.locks.add(slot);
    this.savePrefs();
    this.emit({ locks: true });
    return this.locks.has(slot);
  }

  setPref(key, value) { this.prefs[key] = value; this.savePrefs(); }

  save() { storage.write(STORAGE_KEY, this.state); }
  savePrefs() { storage.write(PREFS_KEY, { ...this.prefs, locks: [...this.locks] }); }
}

/** localStorage wrapper that never throws (private mode, blocked storage…). */
export const storage = {
  read(key) {
    try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : null; } catch { return null; }
  },
  write(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
  }
};
