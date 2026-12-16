/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
import { PT_PER_MM, initBoxesFromDetection } from '../utils/geometry.js';
import { detectImageDpi, createPdfFromImage } from '../utils/imageToPdf.js';

const DEBUG = false;
const log = (...a) => DEBUG && console.log(...a);

export async function analyzeImage(file, onProgress) {
  onProgress('Lendo imagem…');
  const bytes = await file.arrayBuffer();

  const u8          = new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 8192));
  const detectedDpi = detectImageDpi(u8);
  const dpi         = detectedDpi || 300;
  const dpiSource   = detectedDpi ? 'metadados do arquivo' : 'padrão (300 DPI assumido)';

  const imageSrc = URL.createObjectURL(new Blob([bytes], { type: file.type }));
  const { widthPx, heightPx } = await new Promise((resolve, reject) => {
    const img = new Image();
    img.onload  = () => resolve({ widthPx: img.naturalWidth, heightPx: img.naturalHeight });
    img.onerror = () => reject(new Error('Não foi possível carregar a imagem'));
    img.src = imageSrc;
  });

  const widthMm  = (widthPx  / dpi) * 25.4;
  const heightMm = (heightPx / dpi) * 25.4;
  log(`[PDFall image] ${widthPx}×${heightPx}px @ ${dpi}DPI (${dpiSource}) → ${widthMm.toFixed(1)}×${heightMm.toFixed(1)}mm`);

  onProgress('Convertendo imagem para PDF…');
  const isPng = file.type === 'image/png' || /\.png$/i.test(file.name);
  const { pdfBytes, pdfjsDoc } = await createPdfFromImage(bytes, isPng, widthMm, heightMm);

  const mediaRect = { x: 0, y: 0, w: widthMm * PT_PER_MM, h: heightMm * PT_PER_MM };

  const baseState = {
    fileType:      'image',
    imageSrc,
    imagePx:       { w: widthPx, h: heightPx },
    imageDpi:      dpi,
    dpiSource,
    media:         { w: widthMm, h: heightMm },
    mediaRect,
    trim:          { w: widthMm, h: heightMm },
    trimRect:      { x: 0, y: 0, w: mediaRect.w, h: mediaRect.h },
    bleed:         0,
    detectedBleed: null,
    method:        'custom',
    marksInfo:     null,
    formatSug:     null,
    pages:         1,
    pdfjsDoc,
    pdfBytes,
  };

  const boxes = initBoxesFromDetection(baseState);
  return { ...baseState, boxes, activeBox: 'trim' };
}
