/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Achatar PDF: rasteriza cada página a um canvas (via pdf.js) e reembute como
// imagem num PDF novo. Isso resolve dois problemas de pré-impressão:
//  • Fontes inacessíveis → viram pixels (equivalente a "converter fonte para curva").
//  • Inconsistências de espaço de cor → página inteira convertida pixel a pixel.
//
// Modo RGB: embute como PNG sem perda.
// Modo CMYK: converte RGBA→CMYK com fórmula padrão, embute como stream raw
//            DeviceCMYK comprimido via FlateDecode.

import { releasePage } from '../lib/pdfPages.js';

const MAX_CANVAS = 8192;  // limite de segurança do canvas

// Conversa com o worker do Achatar (uma página por vez — memória controlada).
async function flattenInWorker(pdfjsDoc, { dpi, colorMode, onProgress }) {
  const worker = new Worker(new URL('../workers/flatten.worker.js', import.meta.url), { type: 'module' });
  let seq = 0;
  const call = (msg, transfer = []) => new Promise((resolve, reject) => {
    const id = ++seq;
    const onMsg = ({ data }) => {
      if (data.id !== id) return;
      worker.removeEventListener('message', onMsg);
      data.error ? reject(new Error(data.error)) : resolve(data);
    };
    worker.addEventListener('message', onMsg);
    worker.onerror = e => reject(new Error(e?.message || 'erro no worker'));
    worker.postMessage({ ...msg, id }, transfer);
  });
  try {
    await call({ type: 'init' });
    const total = pdfjsDoc.numPages;
    for (let i = 1; i <= total; i++) {
      onProgress(Math.round(((i - 1) / total) * 95), `Página ${i} de ${total}`);
      const pdfPage = await pdfjsDoc.getPage(i);
      const origVp  = pdfPage.getViewport({ scale: 1 });
      const actualDpi = clampDpi(dpi, origVp.width, origVp.height);
      const renderVp  = pdfPage.getViewport({ scale: actualDpi / 72 });
      const canvas = document.createElement('canvas');
      canvas.width  = Math.max(1, Math.round(renderVp.width));
      canvas.height = Math.max(1, Math.round(renderVp.height));
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await pdfPage.render({ canvasContext: ctx, viewport: renderVp, background: 'rgba(255,255,255,1)' }).promise;
      releasePage(pdfPage);
      const bitmap = await createImageBitmap(canvas);
      canvas.width = 0; canvas.height = 0;
      await call({ type: 'page', bitmap, pageW: origVp.width, pageH: origVp.height, colorMode }, [bitmap]);
    }
    onProgress(97, 'Montando o PDF…');
    const { bytes } = await call({ type: 'finish' });
    onProgress(100, 'Concluído');
    return bytes;
  } finally {
    worker.terminate();
  }
}

function clampDpi(requested, wPt, hPt) {
  const maxByW = wPt > 0 ? (MAX_CANVAS / (wPt / 72)) : requested;
  const maxByH = hPt > 0 ? (MAX_CANVAS / (hPt / 72)) : requested;
  return Math.max(72, Math.min(requested, Math.floor(Math.min(maxByW, maxByH))));
}

async function deflateZlib(data) {
  // 'deflate' = zlib-wrapped DEFLATE (RFC 1950) — compatível com FlateDecode do PDF.
  //
  // IMPORTANTE: escrever TODO o buffer e só então ler a saída trava (deadlock de
  // backpressure) quando o dado passa de ~alguns MB — o writer.write() nunca
  // resolve porque o readable enche e ninguém consome. Numa folha imposta em
  // 300 DPI (dezenas de MB de CMYK cru) isso congelava o "Achatar". A solução é
  // ler e escrever CONCORRENTEMENTE: pipe do dado pelo compressor e drenar via
  // Response, que cuida do backpressure sozinho. Validado até 268 MB.
  const stream = new Blob([data]).stream().pipeThrough(new CompressionStream('deflate'));
  const buf    = await new Response(stream).arrayBuffer();
  return new Uint8Array(buf);
}

function rgbaToDeviceCmyk(imageData) {
  const { data, width, height } = imageData;
  const out = new Uint8Array(width * height * 4);
  for (let i = 0, j = 0; i < data.length; i += 4, j += 4) {
    const r = data[i] / 255, g = data[i + 1] / 255, b = data[i + 2] / 255;
    const k   = 1 - Math.max(r, g, b);
    const inv = 1 - k;
    out[j]     = Math.round(inv > 0 ? ((1 - r - k) / inv) * 255 : 0); // C
    out[j + 1] = Math.round(inv > 0 ? ((1 - g - k) / inv) * 255 : 0); // M
    out[j + 2] = Math.round(inv > 0 ? ((1 - b - k) / inv) * 255 : 0); // Y
    out[j + 3] = Math.round(k * 255);                                    // K
  }
  return out;
}

async function embedCmykPage(outDoc, outPage, canvas, pageW, pageH) {
  const {
    PDFName, PDFNumber, PDFRawStream,
    pushGraphicsState, popGraphicsState,
    concatTransformationMatrix, drawObject,
  } = window.PDFLib;

  const imageData = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
  const rawCmyk   = rgbaToDeviceCmyk(imageData);
  const compressed = await deflateZlib(rawCmyk);

  const pdfCtx  = outDoc.context;
  const imgDict = pdfCtx.obj({
    Type:             PDFName.of('XObject'),
    Subtype:          PDFName.of('Image'),
    Width:            PDFNumber.of(canvas.width),
    Height:           PDFNumber.of(canvas.height),
    ColorSpace:       PDFName.of('DeviceCMYK'),
    BitsPerComponent: PDFNumber.of(8),
    Filter:           PDFName.of('FlateDecode'),
    Length:           PDFNumber.of(compressed.length),
  });

  const imgRef  = pdfCtx.register(PDFRawStream.of(imgDict, compressed));
  const xObjDict = pdfCtx.obj({});
  xObjDict.set(PDFName.of('CMYKImg'), imgRef);
  outPage.node.Resources().set(PDFName.of('XObject'), xObjDict);

  outPage.pushOperators(
    pushGraphicsState(),
    concatTransformationMatrix(pageW, 0, 0, pageH, 0, 0),
    drawObject('CMYKImg'),
    popGraphicsState(),
  );
}

/**
 * Achata todas as páginas de um PDF para imagens rasterizadas.
 *
 * @param {Uint8Array} _srcBytes   bytes do PDF original (não usado diretamente — mantido para compatibilidade)
 * @param {object}     pdfjsDoc    documento pdf.js para renderizar as páginas
 * @param {object}     opts
 * @param {number}     opts.dpi         resolução em DPI (padrão 300)
 * @param {'rgb'|'cmyk'} opts.colorMode espaço de cor de saída (padrão 'rgb')
 * @param {function}   opts.onProgress  callback (pct: number, msg: string)
 * @returns {Promise<Uint8Array>}  bytes do PDF achatado
 */
export async function flattenPDF(_srcBytes, pdfjsDoc, opts = {}) {
  const { dpi = 300, colorMode = 'rgb', onProgress = () => {} } = opts;

  // Caminho preferido: só o DESENHO da página fica aqui (o pdf.js já desenha em
  // pedaços); pixels, CMYK, compressão e montagem do PDF vão para um worker.
  if (typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined' && typeof createImageBitmap === 'function') {
    try {
      return await flattenInWorker(pdfjsDoc, { dpi, colorMode, onProgress });
    } catch (e) {
      console.warn('[PDFall Achatar] worker falhou, usando a thread principal:', e?.message ?? e);
    }
  }

  const { PDFDocument } = window.PDFLib;
  const outDoc = await PDFDocument.create();
  const total  = pdfjsDoc.numPages;

  for (let i = 1; i <= total; i++) {
    onProgress(Math.round(((i - 1) / total) * 95), `Página ${i} de ${total}`);
    // Cede o controle para o navegador pintar o progresso e não parecer travado
    // durante a conversão pixel a pixel (que bloqueia a thread principal).
    await new Promise(r => setTimeout(r, 0));

    const pdfPage = await pdfjsDoc.getPage(i);
    const origVp  = pdfPage.getViewport({ scale: 1 });
    const pageW   = origVp.width;   // pts na escala 1:1 (72 dpi)
    const pageH   = origVp.height;

    const actualDpi = clampDpi(dpi, pageW, pageH);
    const renderVp  = pdfPage.getViewport({ scale: actualDpi / 72 });

    const canvas = document.createElement('canvas');
    canvas.width  = Math.max(1, Math.round(renderVp.width));
    canvas.height = Math.max(1, Math.round(renderVp.height));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await pdfPage.render({ canvasContext: ctx, viewport: renderVp, background: 'rgba(255,255,255,1)' }).promise;
    releasePage(pdfPage);

    const outPage = outDoc.addPage([pageW, pageH]);

    let cmykOk = false;
    if (colorMode === 'cmyk') {
      try {
        await embedCmykPage(outDoc, outPage, canvas, pageW, pageH);
        cmykOk = true;
      } catch (err) {
        console.warn('[PDFall Achatar] embedding CMYK falhou, usando RGB PNG:', err?.message ?? err);
      }
    }

    if (!cmykOk) {
      // RGB: PNG sem perda via toBlob
      const blob     = await new Promise(res => canvas.toBlob(res, 'image/png'));
      const pngBytes = new Uint8Array(await blob.arrayBuffer());
      const pdfImg   = await outDoc.embedPng(pngBytes);
      outPage.drawImage(pdfImg, { x: 0, y: 0, width: pageW, height: pageH });
    }

    // Liberar memória do canvas
    canvas.width = 0;
    canvas.height = 0;
  }

  onProgress(100, 'Concluído');
  return outDoc.save();
}
