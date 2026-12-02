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
  const svgText = await sceneToSVGString(sceneSvg, size);
  const img = new Image();
  img.decoding = 'sync';
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgText);
  await img.decode().catch(() => new Promise((res, rej) => { img.onload = res; img.onerror = rej; }));
  // Give embedded fonts a beat to settle (Safari occasionally paints the first frame early).
  await new Promise(r => setTimeout(r, 60));

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, size, size);
  const blob = await new Promise((res, rej) => canvas.toBlob(b => (b ? res(b) : rej(new Error('PNG encoding failed'))), 'image/png'));
  return { blob, canvas };
}

export function safeFilename(name) {
  const base = (name || '').normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-').slice(0, 48);
  return `${base || 'my-shroomie'}.png`;
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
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
