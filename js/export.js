/**
 * PNG export. The live preview <svg> is cloned, stripped of interface helpers,
 * given an embedded copy of the font, rasterised onto a 2048×2048 canvas and
 * encoded as a lossless PNG. The canvas is transparent (real alpha) unless
 * manifest layout.canvasColor sets a fill colour.
 */

const FONT_URL = 'assets/fonts/fredoka-latin.woff2';
let fontDataUrl = null;

async function getFontDataUrl() {
  if (fontDataUrl !== null) return fontDataUrl;
  try {
    const buf = await (await fetch(FONT_URL)).arrayBuffer();
    let bin = '';
    const bytes = new Uint8Array(buf);
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    fontDataUrl = `data:font/woff2;base64,${btoa(bin)}`;
  } catch {
    fontDataUrl = '';
  }
  return fontDataUrl;
}

/** Serialise the preview to a self-contained SVG string (also handy for debugging). */
export async function sceneToSVGString(sceneSvg, size) {
  const clone = sceneSvg.cloneNode(true);
  clone.querySelectorAll('.mm-ui').forEach(n => n.remove());
  clone.querySelectorAll('.mm-pop-anim').forEach(n => n.classList.remove('mm-pop-anim'));
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', size);
  clone.setAttribute('height', size);
  const font = await getFontDataUrl();
  if (font) {
    const style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
    style.textContent = `@font-face{font-family:'Fredoka';font-weight:300 700;src:url(${font}) format('woff2');}`;
    clone.insertBefore(style, clone.firstChild);
  }
  return new XMLSerializer().serializeToString(clone);
}

export async function exportPNG(sceneSvg, size = 2048) {
  if (!sceneSvg) throw new Error('Nothing to export yet — the character is still loading.');
  await document.fonts?.ready; // the name/number font must be ready before measuring/serialising
  const svgText = await sceneToSVGString(sceneSvg, size);
  const img = new Image();
  img.decoding = 'sync';
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgText);
  await img.decode().catch(() => new Promise((res, rej) => {
    if (img.complete && img.naturalWidth) return res();
    img.onload = res;
    img.onerror = () => rej(new Error('The browser could not render the artwork for export.'));
  }));
  // Give embedded fonts a beat to settle (Safari occasionally paints the first frame early).
  await new Promise(r => setTimeout(r, 60));

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, size, size);
  const blob = await canvasToPNG(canvas);
  if (!blob || !blob.size) throw new Error('The browser produced an empty image.');
  return { blob, canvas };
}

/** canvas.toBlob, with a toDataURL fallback for browsers where toBlob is missing or yields null. */
async function canvasToPNG(canvas) {
  const viaBlob = await new Promise(res => {
    try { canvas.toBlob(b => res(b), 'image/png'); } catch { res(null); }
  });
  if (viaBlob && viaBlob.size) return viaBlob;
  const url = canvas.toDataURL('image/png');
  if (!url.startsWith('data:image/png')) throw new Error('This browser could not encode a PNG.');
  return (await fetch(url)).blob();
}

/** "Sir Puffkins!" → "sir-puffkins.png"; unnamed → "mushmash-character.png". */
export function safeFilename(name) {
  const base = (name || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9\s_-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 48);
  return `${base || 'mushmash-character'}.png`;
}

/** Read a Blob as a data: URL (used to show the finished PNG without blob: URLs, which some hosts block). */
export function blobToDataURL(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error || new Error('Could not read the image.'));
    r.readAsDataURL(blob);
  });
}

/**
 * The claude.ai artifact viewer blocks ordinary downloads; it offers a `downloads`
 * capability instead. Resolves its namespace, or null on every other host
 * (GitHub Pages, local, …). Memoised; never rejects.
 */
let downloadsCap;
export function getDownloadsCapability() {
  if (downloadsCap) return downloadsCap;
  const use = window.claude?.use;
  downloadsCap = typeof use === 'function'
    ? Promise.race([window.claude.use('downloads'), new Promise(r => setTimeout(() => r(null), 10000))]).catch(() => null)
    : Promise.resolve(null);
  return downloadsCap;
}

/**
 * Save the PNG the best way this environment allows. Never reports success it can't know.
 * Resolves { method: 'claude' | 'browser', confirmed: boolean }; rejects with a readable Error,
 * or an Error with `.cancelled = true` if the viewer declined.
 */
export async function saveFile(blob, filename) {
  const cap = await getDownloadsCapability();
  if (cap) {
    try {
      await cap.save({ filename, data: blob });
      return { method: 'claude', confirmed: true };
    } catch (err) {
      const code = err?.code;
      if (code === 'declined') { const e = new Error('Save cancelled.'); e.cancelled = true; throw e; }
      if (code === 'rate_limited') throw new Error('A save is already waiting for confirmation.');
      if (code === 'host_unavailable') throw new Error('This app cannot save files here. Open the creator in a browser to download.');
      // unavailable / not granted / unknown: fall back to a normal browser download below
    }
  }
  downloadBlob(blob, filename);
  return { method: 'browser', confirmed: false };
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Revoking too early cancels slow downloads (notably in Safari); a minute is plenty.
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export function canShareFile(blob, filename) {
  try {
    const file = new File([blob], filename, { type: 'image/png' });
    return !!(navigator.canShare && navigator.canShare({ files: [file] }));
  } catch { return false; }
}

export async function shareFile(blob, filename, title) {
  const file = new File([blob], filename, { type: 'image/png' });
  await navigator.share({ files: [file], title });
}
