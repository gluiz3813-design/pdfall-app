/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Worker do "Achatar": recebe cada página JÁ desenhada (ImageBitmap) e faz a
// parte pesada FORA da thread da tela — ler pixels, converter para CMYK (ou
// RGB), comprimir (FlateDecode) e montar/salvar o PDF. Antes isso congelava a
// tela por vários segundos por página.
import { PDFDocument, PDFName, PDFNumber, PDFRawStream, pushGraphicsState, popGraphicsState, concatTransformationMatrix, drawObject } from 'pdf-lib';

let outDoc = null;
let seq = 0;

async function deflate(data) {
  // Pipe concorrente (sem deadlock de backpressure) — mesmo método do flattenPDF.
  const stream = new Blob([data]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// Mesma fórmula do flattenPDF (rgbaToDeviceCmyk) — resultado idêntico.
function toCmyk(data, n) {
  const out = new Uint8Array(n * 4);
  for (let i = 0, j = 0; j < out.length; i += 4, j += 4) {
    const r = data[i] / 255, g = data[i + 1] / 255, b = data[i + 2] / 255;
    const k = 1 - Math.max(r, g, b);
    const inv = 1 - k;
    out[j]     = Math.round(inv > 0 ? ((1 - r - k) / inv) * 255 : 0);
    out[j + 1] = Math.round(inv > 0 ? ((1 - g - k) / inv) * 255 : 0);
    out[j + 2] = Math.round(inv > 0 ? ((1 - b - k) / inv) * 255 : 0);
    out[j + 3] = Math.round(k * 255);
  }
  return out;
}

// RGB sem perda direto em FlateDecode (dispensa codificar/decodificar PNG).
function toRgb(data, n) {
  const out = new Uint8Array(n * 3);
  for (let i = 0, j = 0; j < out.length; i += 4, j += 3) {
    out[j] = data[i]; out[j + 1] = data[i + 1]; out[j + 2] = data[i + 2];
  }
  return out;
}

async function addPage({ bitmap, pageW, pageH, colorMode }) {
  const w = bitmap.width, h = bitmap.height;
  const oc = new OffscreenCanvas(w, h);
  const c = oc.getContext('2d');
  c.fillStyle = '#ffffff'; c.fillRect(0, 0, w, h);
  c.drawImage(bitmap, 0, 0);
  bitmap.close();
  const px = c.getImageData(0, 0, w, h).data;
  const cmyk = colorMode === 'cmyk';
  const raw = cmyk ? toCmyk(px, w * h) : toRgb(px, w * h);
  oc.width = 0; oc.height = 0;
  const compressed = await deflate(raw);

  const page = outDoc.addPage([pageW, pageH]);
  const ctx = outDoc.context;
  const imgRef = ctx.register(PDFRawStream.of(ctx.obj({
    Type: PDFName.of('XObject'), Subtype: PDFName.of('Image'),
    Width: PDFNumber.of(w), Height: PDFNumber.of(h),
    ColorSpace: PDFName.of(cmyk ? 'DeviceCMYK' : 'DeviceRGB'),
    BitsPerComponent: PDFNumber.of(8), Filter: PDFName.of('FlateDecode'),
    Length: PDFNumber.of(compressed.length),
  }), compressed));
  const name = `Img${++seq}`;
  const xo = ctx.obj({}); xo.set(PDFName.of(name), imgRef);
  page.node.Resources().set(PDFName.of('XObject'), xo);
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(pageW, 0, 0, pageH, 0, 0), drawObject(name), popGraphicsState());
}

self.onmessage = async ({ data }) => {
  try {
    if (data.type === 'init') { outDoc = await PDFDocument.create(); seq = 0; self.postMessage({ id: data.id, ok: true }); return; }
    if (data.type === 'page') { await addPage(data); self.postMessage({ id: data.id, ok: true }); return; }
    if (data.type === 'finish') {
      const bytes = await outDoc.save();
      outDoc = null;
      self.postMessage({ id: data.id, ok: true, bytes }, [bytes.buffer]);
    }
  } catch (e) {
    self.postMessage({ id: data.id, error: e?.message ?? String(e) });
  }
};
