/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
import { PT_PER_MM } from './geometry.js';

function readJpegDpi(u8) {
  if (u8.length < 18 || u8[0] !== 0xFF || u8[1] !== 0xD8) return null;
  let i = 2;
  while (i + 3 < u8.length) {
    if (u8[i] !== 0xFF) break;
    const marker = u8[i + 1];
    if (marker === 0xFF) { i++; continue; }
    const segLen = (u8[i + 2] << 8) | u8[i + 3];
    if (marker === 0xE0 && segLen >= 14) {
      if (u8[i+4]===0x4A && u8[i+5]===0x46 && u8[i+6]===0x49 && u8[i+7]===0x46 && u8[i+8]===0x00) {
        const units = u8[i + 11];
        const xDens = (u8[i + 12] << 8) | u8[i + 13];
        if (xDens > 0) {
          if (units === 1) return xDens;
          if (units === 2) return Math.round(xDens * 2.54);
        }
      }
    }
    if (marker === 0xDA) break;
    i += 2 + segLen;
  }
  return null;
}

function readPngDpi(u8) {
  if (u8.length < 8 || u8[0] !== 0x89 || u8[1] !== 0x50 || u8[2] !== 0x4E || u8[3] !== 0x47) return null;
  let i = 8;
  while (i + 11 < u8.length) {
    const len  = ((u8[i] << 24) >>> 0) | (u8[i+1] << 16) | (u8[i+2] << 8) | u8[i+3];
    const type = String.fromCharCode(u8[i+4], u8[i+5], u8[i+6], u8[i+7]);
    if (type === 'pHYs' && len >= 9) {
      const pxX  = ((u8[i+8] << 24) >>> 0) | (u8[i+9] << 16) | (u8[i+10] << 8) | u8[i+11];
      const unit = u8[i + 16];
      if (unit === 1 && pxX > 0) return Math.round(pxX / 39.3701);
    }
    if (type === 'IDAT') break;
    i += 12 + len;
  }
  return null;
}

/** Detecta DPI de cabeçalho JPEG ou PNG. Retorna null se não encontrado. */
export function detectImageDpi(u8Header) {
  return readJpegDpi(u8Header) || readPngDpi(u8Header) || null;
}

/**
 * Converte bytes de imagem em um PDF de uma página com a imagem embutida.
 * widthMm/heightMm definem o tamanho da página em mm.
 * Retorna { pdfBytes: Uint8Array, pdfjsDoc }
 */
export async function createPdfFromImage(imageBytes, isPng, widthMm, heightMm) {
  const { PDFDocument } = window.PDFLib;
  const pageW = widthMm * PT_PER_MM;
  const pageH = heightMm * PT_PER_MM;

  const pdfDoc = await PDFDocument.create();
  const page   = pdfDoc.addPage([pageW, pageH]);
  const emb    = isPng ? await pdfDoc.embedPng(imageBytes) : await pdfDoc.embedJpg(imageBytes);
  page.drawImage(emb, { x: 0, y: 0, width: pageW, height: pageH });

  const pdfBytes = await pdfDoc.save();
  const pdfjsDoc = await window.pdfjsLib.getDocument({ data: pdfBytes.slice(0) }).promise;
  return { pdfBytes, pdfjsDoc };
}
