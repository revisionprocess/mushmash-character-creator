/** Inline stroke icons (24×24). Using SVG keeps them crisp and theme-aware. */
const wrap = (body, extra = '') =>
  `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"${extra}>${body}</svg>`;
const dot = (x, y, r = 1.35) => `<circle cx="${x}" cy="${y}" r="${r}" fill="currentColor" stroke="none"/>`;

export const icons = {
  head: wrap('<path d="M2.8 12.2C2.8 7 7 3.5 12 3.5s9.2 3.5 9.2 8.7c0 1-1 1.5-2.1 1.3-2.3-.4-4.7-.6-7.1-.6s-4.8.2-7.1.6c-1.1.2-2.1-.3-2.1-1.3z"/><path d="M8.8 13.4v4.2a3.2 3.2 0 0 0 6.4 0v-4.2"/>'),
  body: wrap('<path d="M9 4.5h6l1.3 9H7.7z"/><path d="M8.3 8.5 4 11.5M15.7 8.5 20 11.5M10 13.5v6.5M14 13.5v6.5"/>'),
  eyes: wrap('<path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="2.8"/>'),
  mouth: wrap('<path d="M4 9.5c1.8 5 4.8 7.5 8 7.5s6.2-2.5 8-7.5"/><path d="M4 9.5h16"/>'),
  nose: wrap('<path d="M12.5 4c0 5-4.5 8.5-4.5 11.5a2.8 2.8 0 0 0 4 2.2 2.8 2.8 0 0 0 4-2.2"/>'),
  color: wrap('<path d="M12 3s7 7.3 7 11.8a7 7 0 0 1-14 0C5 10.3 12 3 12 3z"/><path d="M9 15a3 3 0 0 0 3 3"/>'),
  number: wrap(`<rect x="4" y="4" width="16" height="16" rx="4.5"/>${dot(8.7, 8.7)}${dot(12, 12)}${dot(15.3, 15.3)}`),
  zodiac: wrap('<path d="M12 2.8l2.5 5.6 6.1.7-4.5 4.1 1.2 6L12 16.2l-5.3 3 1.2-6-4.5-4.1 6.1-.7z"/>'),
  background: wrap('<rect x="3" y="4" width="18" height="16" rx="3.5"/><circle cx="9" cy="9.5" r="1.8"/><path d="m20.5 15.5-4.8-4.8L6.5 20"/>'),
  name: wrap('<path d="M3.5 11.6V5.5a2 2 0 0 1 2-2h6.1l8.9 8.9-8.1 8.1z"/>' + dot(8, 8, 1.5)),
  undo: wrap('<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>'),
  redo: wrap('<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>'),
  dice: wrap(`<rect x="3" y="3" width="18" height="18" rx="4.5"/>${dot(8, 8, 1.5)}${dot(16, 8, 1.5)}${dot(12, 12, 1.5)}${dot(8, 16, 1.5)}${dot(16, 16, 1.5)}`),
  reset: wrap('<path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1L3.5 8.5"/><path d="M3.5 3.5v5h5"/>'),
  download: wrap('<path d="M12 3.5v12M7 10.5l5 5 5-5"/><path d="M4.5 20.5h15"/>'),
  share: wrap('<path d="M12 3.5v12M7.5 8 12 3.5 16.5 8"/><path d="M5 12.5v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/>'),
  lock: wrap('<rect x="5" y="10.5" width="14" height="10.5" rx="2.8"/><path d="M8 10.5V7.3a4 4 0 0 1 8 0v3.2"/>'),
  unlock: wrap('<rect x="5" y="10.5" width="14" height="10.5" rx="2.8"/><path d="M8 10.5V7.3a4 4 0 0 1 7.6-1.8"/>'),
  up: wrap('<path d="m6 15 6-6 6 6"/>'),
  down: wrap('<path d="m6 9 6 6 6-6"/>'),
  left: wrap('<path d="m15 6-6 6 6 6"/>'),
  right: wrap('<path d="m9 6 6 6-6 6"/>'),
  bigger: wrap('<circle cx="11" cy="11" r="7"/><path d="M8 11h6M11 8v6M20.5 20.5 16 16"/>'),
  smaller: wrap('<circle cx="11" cy="11" r="7"/><path d="M8 11h6M20.5 20.5 16 16"/>'),
  rotateCW: wrap('<path d="M20 12a8 8 0 1 1-2.4-5.7L20 8.5"/><path d="M20 3.5v5h-5"/>'),
  rotateCCW: wrap('<path d="M4 12a8 8 0 1 0 2.4-5.7L4 8.5"/><path d="M4 3.5v5h5"/>'),
  flip: wrap('<path d="M12 3v18" stroke-dasharray="2 3"/><path d="M8.5 7 3.5 17h5z"/><path d="M15.5 7l5 10h-5z"/>'),
  move: wrap('<path d="M12 3v18M3 12h18M12 3 9.5 5.5M12 3l2.5 2.5M12 21l-2.5-2.5M12 21l2.5-2.5M3 12l2.5-2.5M3 12l2.5 2.5M21 12l-2.5-2.5M21 12l-2.5 2.5"/>'),
  sliders: wrap('<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>'),
  check: wrap('<path d="m5 12.5 4.5 4.5L19 7.5"/>', ' stroke-width="3"'),
  close: wrap('<path d="M6 6l12 12M18 6 6 18"/>'),
  sun: wrap('<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4"/>'),
  moon: wrap('<path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z"/>'),
  none: wrap('<circle cx="12" cy="12" r="8"/><path d="M6.5 17.5l11-11"/>'),
  sparkle: wrap('<path d="M12 3c.6 4.2 2.8 6.4 7 7-4.2.6-6.4 2.8-7 7-.6-4.2-2.8-6.4-7-7 4.2-.6 6.4-2.8 7-7z"/>'),
  arrowRight: wrap('<path d="M5 12h14M13 6l6 6-6 6"/>')
};
