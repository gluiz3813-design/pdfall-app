// Testa o motor próprio de conversão vetorial RGB/Cinza → CMYK
// (src/utils/vectorCMYK.js — substituto do -sColorConversionStrategy=CMYK do GS).
// Uso: node tests/test-vector-cmyk.mjs
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import path from 'path';
import zlib from 'zlib';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(__dirname, '..', 'package.json'));
const PDFLib = require('pdf-lib');
globalThis.window = { PDFLib };
const { PDFDocument, PDFName } = PDFLib;

const { convertVectorColorsToCMYK, rgbToCMYK, grayToCMYK, cmykReportSummary } =
  await import('../src/utils/vectorCMYK.js');

let fail = 0;
const check = (l, c) => { console.log(`${c ? '✓' : '✗ FALHOU'} ${l}`); if (!c) fail++; };
const near = (a, b, t = 1e-3) => Math.abs(a - b) < t;

// ── 1. Fórmula de conversão ──────────────────────────────────────────────────
{
  check('rgbToCMYK(1,0,0) = [0,1,1,0] (vermelho)', (() => {
    const [c, m, y, k] = rgbToCMYK(1, 0, 0);
    return near(c, 0) && near(m, 1) && near(y, 1) && near(k, 0);
  })());
  check('rgbToCMYK(0,0,0) = [0,0,0,1] (preto)', (() => {
    const [c, m, y, k] = rgbToCMYK(0, 0, 0);
    return near(c, 0) && near(m, 0) && near(y, 0) && near(k, 1);
  })());
  check('rgbToCMYK(1,1,1) = [0,0,0,0] (branco)', rgbToCMYK(1, 1, 1).every(v => near(v, 0)));
  check('rgbToCMYK(0.5,0.5,0.5) = cinza 50% no canal K', (() => {
    const [c, m, y, k] = rgbToCMYK(0.5, 0.5, 0.5);
    return near(c, 0) && near(m, 0) && near(y, 0) && near(k, 0.5);
  })());
  check('grayToCMYK(0.25) = [0,0,0,0.75]', (() => {
    const [c, m, y, k] = grayToCMYK(0.25);
    return near(k, 0.75) && near(c, 0) && near(m, 0) && near(y, 0);
  })());
}

// ── Helpers ───────────────────────────────────────────────────────────────────
async function makePDF(contentStr, { resources = null, compress = true } = {}) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const raw = Buffer.from(contentStr, 'latin1');
  const data = compress ? zlib.deflateSync(raw) : raw;
  const dict = { Length: data.length };
  if (compress) dict.Filter = 'FlateDecode';
  const stream = doc.context.stream(new Uint8Array(data), dict);
  const ref = doc.context.register(stream);
  page.node.set(PDFName.of('Contents'), ref);
  if (resources) page.node.set(PDFName.of('Resources'), doc.context.obj(resources));
  return new Uint8Array(await doc.save({ useObjectStreams: false }));
}

async function getContentText(bytes, pageIndex = 0) {
  const doc = await PDFDocument.load(bytes, { throwOnInvalidObject: false });
  const page = doc.getPage(pageIndex);
  const cVal = page.node.get(PDFName.of('Contents'));
  const refs = typeof cVal.size === 'function'
    ? Array.from({ length: cVal.size() }, (_, k) => cVal.get(k)) : [cVal];
  let text = '';
  for (const r of refs) {
    const s = doc.context.lookup(r);
    const f = s.dict.get(PDFName.of('Filter'))?.toString() ?? '';
    const b = Buffer.from(s.contents);
    text += (f.includes('Flate') ? zlib.inflateSync(b) : b).toString('latin1') + '\n';
  }
  return text;
}

// ── 2. Operadores básicos rg/RG/g/G ─────────────────────────────────────────
{
  const src = await makePDF('1 0 0 rg 10 10 100 50 re f 0 0 1 RG 4 w 10 100 m 200 100 l S 0.25 g 30 30 20 20 re f 0.6 G 50 50 m 90 90 l S');
  const { bytes, report } = await convertVectorColorsToCMYK(src);
  const out = await getContentText(bytes);
  check('rg vermelho → "0 1 1 0 k"', /(^|\s)0 1 1 0 k(\s|$)/.test(out));
  check('RG azul → "1 1 0 0 K"', /(^|\s)1 1 0 0 K(\s|$)/.test(out));
  check('g 0.25 → "0 0 0 0.75 k"', /(^|\s)0 0 0 0\.75 k(\s|$)/.test(out));
  check('G 0.6 → "0 0 0 0.4 K"', /(^|\s)0 0 0 0\.4 K(\s|$)/.test(out));
  check('nenhum rg/RG/g/G restante', !/\s(rg|RG)\s/.test(out) && !/\d\s+g\s/.test(out) && !/\d\s+G\s/.test(out));
  check('geometria intacta (re/m/l preservados)', out.includes('10 10 100 50 re') && /200 100 l/.test(out));
  check('relatório: 2 fill + 2 stroke/gray', report.rgbFill === 1 && report.rgbStroke === 1 && report.gray === 2);
}

// ── 3. cs/scn com DeviceRGB e ICCBased N=3; Separation preservado ───────────
{
  const src = await (async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([595, 842]);
    const iccStream = doc.context.stream(new Uint8Array([0, 1, 2, 3]), { Length: 4, N: 3 });
    const iccRef = doc.context.register(iccStream);
    const tint = doc.context.obj({ FunctionType: 2, Domain: [0, 1], C0: [0, 0, 0, 0], C1: [1, 0, 0, 0], N: 1 });
    const resources = doc.context.obj({
      ColorSpace: {
        CS0: doc.context.obj([PDFName.of('ICCBased'), iccRef]),
        CS1: PDFName.of('DeviceRGB'),
        SEP0: doc.context.obj([PDFName.of('Separation'), PDFName.of('Corte'), PDFName.of('DeviceCMYK'), tint]),
      },
    });
    const content = '/CS0 cs 1 0 0 scn 0 0 50 50 re f /CS1 cs 0 1 0 sc 60 0 50 50 re f /SEP0 cs 0.8 scn 120 0 50 50 re f';
    const raw = Buffer.from(content, 'latin1');
    const stream = doc.context.stream(new Uint8Array(raw), { Length: raw.length });
    page.node.set(PDFName.of('Contents'), doc.context.register(stream));
    page.node.set(PDFName.of('Resources'), resources);
    return new Uint8Array(await doc.save({ useObjectStreams: false }));
  })();

  const { bytes, report } = await convertVectorColorsToCMYK(src);
  const out = await getContentText(bytes);
  check('scn sob ICC N=3 → k (vermelho)', /(^|\s)0 1 1 0 k(\s|$)/.test(out));
  check('sc sob /DeviceRGB → k (verde)', /(^|\s)1 0 1 0 k(\s|$)/.test(out));
  check('Separation preservado (0.8 scn intacto)', /\/SEP0 cs 0\.8 scn/.test(out));
  check('relatório: 1 op especial preservado', report.skippedColorOps === 1);
}

// ── 4. Inline image preservada byte a byte; array TJ com ] em string ─────────
{
  const imgData = 'BI /W 2 /H 2 /CS /RGB /BPC 8 ID \x01\x02\x03\xfa\xfb\xfc\x11\x12\x13\x21\x22\x23 EI';
  const tj = '[(a]b) -120 (c\\)d)] TJ';
  const src = await makePDF(`1 0 0 rg BT /F1 12 Tf ${tj} ET ${imgData} 0 1 0 rg 5 5 10 10 re f`, { compress: false });
  const { bytes, report } = await convertVectorColorsToCMYK(src);
  const out = await getContentText(bytes);
  check('inline image preservada byte a byte', out.includes('\x01\x02\x03\xfa\xfb\xfc\x11\x12\x13\x21\x22\x23'));
  check('inline image contada no relatório', report.inlineImages === 1);
  check('TJ com "]" dentro de string preservado', out.includes('[(a]b) -120 (c\\)d)] TJ') || out.includes('[(a]b) -120 (c\\)d)]'));
  check('conversões em volta da inline image ocorreram', /(^|\s)0 1 1 0 k(\s|$)/.test(out) && /(^|\s)1 0 1 0 k(\s|$)/.test(out));
}

// ── 5. Form XObject: conteúdo interno convertido; imagem RGB contada ─────────
{
  const src = await (async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([595, 842]);
    const formContent = Buffer.from('0 0 1 rg 0 0 40 40 re f', 'latin1');
    const form = doc.context.stream(new Uint8Array(formContent), {
      Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 40, 40], Length: formContent.length,
    });
    const formRef = doc.context.register(form);
    const img = doc.context.stream(new Uint8Array([255, 0, 0]), {
      Type: 'XObject', Subtype: 'Image', Width: 1, Height: 1,
      ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Length: 3,
    });
    const imgRef = doc.context.register(img);
    const resources = doc.context.obj({ XObject: { Fm0: formRef, Im0: imgRef } });
    const content = Buffer.from('q /Fm0 Do Q q 100 0 0 100 50 50 cm /Im0 Do Q', 'latin1');
    const stream = doc.context.stream(new Uint8Array(content), { Length: content.length });
    page.node.set(PDFName.of('Contents'), doc.context.register(stream));
    page.node.set(PDFName.of('Resources'), resources);
    return new Uint8Array(await doc.save({ useObjectStreams: false }));
  })();

  const { bytes, report } = await convertVectorColorsToCMYK(src);
  const doc = await PDFDocument.load(bytes, { throwOnInvalidObject: false });
  const page = doc.getPage(0);
  const xobj = doc.context.lookup(page.node.Resources().lookup(PDFName.of('XObject')));
  const formStream = doc.context.lookup(xobj.get(PDFName.of('Fm0')));
  const f = formStream.dict.get(PDFName.of('Filter'))?.toString() ?? '';
  const fb = Buffer.from(formStream.contents);
  const formTxt = (f.includes('Flate') ? zlib.inflateSync(fb) : fb).toString('latin1');
  check('conteúdo do Form XObject convertido (azul → 1 1 0 0 k)', /(^|\s)1 1 0 0 k(\s|$)/.test(formTxt));
  const imgStream = doc.context.lookup(xobj.get(PDFName.of('Im0')));
  check('imagem RGB preservada (bytes e ColorSpace intactos)',
    Buffer.from(imgStream.contents).equals(Buffer.from([255, 0, 0])) &&
    imgStream.dict.get(PDFName.of('ColorSpace')).toString() === '/DeviceRGB');
  check('relatório: 1 imagem RGB detectada', report.rgbImages === 1);
}

// ── 6. q/Q: estado de colorspace restaurado ──────────────────────────────────
{
  const src = await makePDF('/CS1 cs q /CS2 cs 0.5 sc Q 1 0 0 sc 0 0 9 9 re f', {
    resources: { ColorSpace: { CS1: 'DeviceRGB', CS2: 'DeviceGray' } }, compress: false,
  });
  const { bytes } = await convertVectorColorsToCMYK(src);
  const out = await getContentText(bytes);
  check('dentro do q/Q: gray 0.5 sc → k', /(^|\s)0 0 0 0\.5 k(\s|$)/.test(out));
  check('após Q restaura RGB: "1 0 0 sc" (3 args) → 0 1 1 0 k', /(^|\s)0 1 1 0 k(\s|$)/.test(out));
}

// ── 7. Saída permanece 100% parseável pelo pdf.js (validador independente) ───
{
  globalThis.DOMMatrix ??= class DOMMatrix { constructor() { this.a=1; this.b=0; this.c=0; this.d=1; this.e=0; this.f=0; } };
  globalThis.ImageData ??= class ImageData { constructor(w, h) { this.width=w; this.height=h; this.data=new Uint8ClampedArray(w*h*4); } };
  globalThis.Path2D   ??= class Path2D { moveTo(){} lineTo(){} rect(){} closePath(){} };
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const src = await makePDF('1 0 0 rg 10 10 100 50 re f 0.3 0.6 0.9 RG 2 w 10 100 m 200 100 l S BT (ol\\341!) Tj ET');
  const { bytes } = await convertVectorColorsToCMYK(src);
  const task = pdfjs.getDocument({ data: bytes.slice(0), useWorkerFetch: false, isEvalSupported: false });
  const doc = await task.promise;
  const page = await doc.getPage(1);
  const opList = await page.getOperatorList();
  check('pdf.js parseia a saída sem erro', opList.fnArray.length > 0);
  const OPS = pdfjs.OPS;
  const colorOps = ['setFillRGBColor', 'setFillCMYKColor', 'setFillColor', 'setFillColorN',
                    'setStrokeRGBColor', 'setStrokeCMYKColor', 'setStrokeColor', 'setStrokeColorN']
    .map(n => OPS[n]).filter(v => v !== undefined);
  const hasColor = opList.fnArray.some(fn => colorOps.includes(fn));
  check('pdf.js reconhece os operadores de cor da saída', hasColor);
  await task.destroy();
}

// ── 8. PDF sem nada para converter: passa ileso ──────────────────────────────
{
  const src = await makePDF('0.1 0.2 0.3 0.4 k 0 0 30 30 re f');
  const { report } = await convertVectorColorsToCMYK(src);
  check('PDF já-CMYK: zero conversões, zero skips',
    report.rgbFill + report.rgbStroke + report.gray === 0 && report.skippedColorOps === 0);
}

console.log('\nresumo exemplo:', cmykReportSummary({ rgbFill: 2, rgbStroke: 1, gray: 0, rgbImages: 1, inlineImages: 0, shadings: 0, skippedColorOps: 0, streamsChanged: 1, streamsSkipped: 0 }));
console.log(fail === 0 ? '\n══ CMYK VETORIAL PRÓPRIO: OK ══' : `\n${fail} FALHA(S)`);
process.exit(fail ? 1 : 0);
