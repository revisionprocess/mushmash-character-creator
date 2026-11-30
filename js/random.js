/**
 * Randomiser. Picks from whatever the library currently contains, respects
 * locked categories, resets unlocked feature transforms to their defaults,
 * and never touches the character's name.
 */
import { identityTransform, FEATURES } from './state.js';

const pickOther = (items, current) => {
  if (!items.length) return current;
  const pool = items.length > 1 ? items.filter(i => i !== current) : items;
  return pool[Math.floor(Math.random() * pool.length)];
};

export function randomize(draft, lib, locks) {
  const ids = slot => lib.list(slot).filter(a => a.randomizable !== false).map(a => a.id);
  for (const slot of ['head', 'body', 'eyes', 'mouth', 'nose', 'zodiac', 'background']) {
    if (!locks.has(slot)) draft[slot] = pickOther(ids(slot), draft[slot]);
  }
  if (!locks.has('color')) draft.color = pickOther(lib.colors.map(c => c.id), draft.color);
  if (!locks.has('number')) draft.number = pickOther(lib.manifest.magicNumbers, draft.number);
  if (!locks.has('background') && lib.get('background', draft.background)?.type === 'solid') {
    draft.bgColor = pickOther(lib.manifest.solidColors || [draft.bgColor], draft.bgColor);
  }
  for (const f of FEATURES) if (!locks.has(f)) draft.transforms[f] = identityTransform();
}

/* Name suggestions — purely local, just for fun. */
const START = ['Mor', 'Shroo', 'Fun', 'Spor', 'Gil', 'Cap', 'Puff', 'Mush', 'Bop', 'Zib', 'Lum', 'Wob', 'Tof', 'Pip', 'Fen', 'Bram', 'Truf', 'Chant', 'Mo', 'Nub'];
const MID = ['', '', 'a', 'i', 'o', 'el', 'er', 'um'];
const END = ['ble', 'ko', 'zle', 'bo', 'sy', 'mo', 'ty', 'pip', 'nik', 'ra', 'kins', 'let', 'by', 'doo', 'gus', 'wick'];
const TITLE = ['', '', '', '', 'Sir ', 'Lil ', 'Big ', 'Captain ', 'Professor ', 'Lady '];
const r = a => a[Math.floor(Math.random() * a.length)];

export function suggestName() {
  return `${r(TITLE)}${r(START)}${r(MID)}${r(END)}`;
}
