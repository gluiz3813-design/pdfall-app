/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
import { detectImageDpi, createPdfFromImage } from './imageToPdf.js';
import { releasePage } from '../lib/pdfPages.js';

const DEBUG = false;
const log = (...a) => DEBUG && console.log(...a);

let _itemId = 0;
export const newCombineId = () => `cf-${++_itemId}`;

export async function renderPageThumb(pdfjsDoc, size = 68) {
  const page = await pdfjsDoc.getPage(1);
  const vp0  = page.getViewport({ scale: 1 });
  const scale = size / Math.max(vp0.width, vp0.height);
  const vp    = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width  = Math.round(vp.width);
  canvas.height = Math.round(vp.height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  releasePage(page);
  return canvas.toDataURL('image/png');
}

/**
 * Converte um File (PDF ou imagem) em um item de combinação com:
 * { id, fileName, fileType, pdfBytes, pdfjsDoc, pageCount, thumbUrl }
 */
export async function fileToItem(file) {
  const id    = newCombineId();
  const bytes = await file.arrayBuffer();
  const isImg = /^image\/(jpeg|png)$/.test(file.type) || /\.(jpe?g|png)$/i.test(file.name);

  let pdfBytes, pdfjsDoc, pageCount;

  if (isImg) {
    const u8  = new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 8192));
    const dpi = detectImageDpi(u8) || 300;
    const src = URL.createObjectURL(new Blob([bytes], { type: file.type }));
    const { widthPx, heightPx } = await new Promise((res, rej) => {
      const img = new Image();
      img.onload  = () => { URL.revokeObjectURL(src); res({ widthPx: img.naturalWidth, heightPx: img.naturalHeight }); };
      img.onerror = () => { URL.revokeObjectURL(src); rej(new Error('Imagem inválida')); };
      img.src = src;
    });
    const widthMm  = (widthPx / dpi) * 25.4;
    const heightMm = (heightPx / dpi) * 25.4;
    const isPng    = file.type === 'image/png' || /\.png$/i.test(file.name);
    const result   = await createPdfFromImage(bytes, isPng, widthMm, heightMm);
    pdfBytes  = result.pdfBytes;
    pdfjsDoc  = result.pdfjsDoc;
    pageCount = 1;
    log(`[PDFall Combinar] Imagem "${file.name}": ${widthPx}×${heightPx}px @ ${dpi}DPI → ${widthMm.toFixed(1)}×${heightMm.toFixed(1)}mm`);
  } else {
    // IMPORTANTE: pdf.js transfere (detach) o ArrayBuffer passado em `data` para
    // o worker. Se passássemos um view sobre `bytes`, `pdfBytes` ficaria detached
    // e o PDFDocument.load do combinar quebraria ("Cannot perform Construct on a
    // detached ArrayBuffer"). Guardamos uma cópia própria em pdfBytes e passamos
    // OUTRA cópia ao pdf.js.
    pdfBytes  = new Uint8Array(bytes);
    pdfjsDoc  = await window.pdfjsLib.getDocument({ data: pdfBytes.slice() }).promise;
    pageCount = pdfjsDoc.numPages;
  }

  let thumbUrl;
  try { thumbUrl = await renderPageThumb(pdfjsDoc); }
  finally {
    // O pdfjsDoc só serve para a miniatura. Mantê-lo aberto prendia uma cópia
    // INTEIRA do arquivo no worker do pdf.js por item — com dezenas de arquivos
    // (ou arquivos grandes) a memória estourava e a aba travava.
    try { await pdfjsDoc.destroy(); } catch { /* */ }
  }
  return { id, fileName: file.name, fileType: isImg ? 'image' : 'pdf', pdfBytes, pdfjsDoc: null, pageCount, thumbUrl };
}

/**
 * Combina um array de items em um único PDF.
 * Retorna Uint8Array com os bytes do PDF gerado.
 */
export async function combineItems(items) {
  const { PDFDocument } = window.PDFLib;
  const outDoc     = await PDFDocument.create();
  const totalPages = items.reduce((s, it) => s + it.pageCount, 0);
  log(
    `[PDFall Combinar] ${items.length} arquivo(s) → ${totalPages} página(s) total: ` +
    items.map(it => `"${it.fileName}" (${it.pageCount}p)`).join(', ')
  );

  const orderLog = [];
  let globalPage  = 1;

  for (const item of items) {
    const srcDoc = await PDFDocument.load(item.pdfBytes, { ignoreEncryption: true });
    const indices = Array.from({ length: item.pageCount }, (_, i) => i);
    const copied  = await outDoc.copyPages(srcDoc, indices);
    copied.forEach(p => {
      outDoc.addPage(p);
      // Cada página passa a descrever seu PRÓPRIO tamanho via TrimBox — essencial
      // para documentos de tamanhos MISTOS: assim sangria e repetição usam a
      // dimensão de cada página, não a da primeira. Preserva TrimBox real (menor
      // que o MediaBox) já existente na fonte.
      try {
        const mb = p.getMediaBox();
        let tb; try { tb = p.getTrimBox(); } catch { tb = null; }
        const hasRealTrim = tb && (
          Math.abs(tb.width  - mb.width)  > 0.5 || Math.abs(tb.height - mb.height) > 0.5 ||
          Math.abs(tb.x - mb.x) > 0.5      || Math.abs(tb.y - mb.y) > 0.5
        );
        if (!hasRealTrim) p.setTrimBox(mb.x, mb.y, mb.width, mb.height);
      } catch (e) {
        log('[PDFall Combinar] não foi possível definir TrimBox por página:', e?.message ?? e);
      }
    });
    for (let i = 0; i < item.pageCount; i++) {
      orderLog.push(`  ${globalPage++}. ${item.fileName} pág ${i + 1}`);
    }
  }
  log('[PDFall Combinar] Ordem final:\n' + orderLog.join('\n'));
  return outDoc.save();
}
