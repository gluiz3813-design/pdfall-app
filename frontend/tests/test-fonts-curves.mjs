// Testa o motor próprio de FONTES → CURVAS (src/utils/fontsToCurves.js).
// Validação estrutural + PIXEL A PIXEL (pdf.js renderiza antes/depois e
// compara a tinta) + arquivo pesado + fontes não suportadas preservadas.
// Uso: node tests/test-fonts-curves.mjs
import fs from 'fs';
import zlib from 'zlib';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import path from 'path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(__dirname, '..', 'package.json'));
const PDFLib = require('pdf-lib');
const fontkit = require('@pdf-lib/fontkit');
globalThis.window = { PDFLib };
const { PDFDocument, PDFName, rgb, StandardFonts } = PDFLib;

const { convertTextToCurves, curvesReportSummary } = await import('../src/utils/fontsToCurves.js');
const { convertVectorColorsToCMYK } = await import('../src/utils/vectorCMYK.js');

let fail = 0;
const check = (l, c) => { console.log(`${c ? '✓' : '✗ FALHOU'} ${l}`); if (!c) fail++; };

// Fixtures OFL (SIL Open Font License) embutidas — rodam em qualquer SO
const TTF = path.join(__dirname, 'fixtures', 'LiberationSans-Regular.ttf');
const OTF = path.join(__dirname, 'fixtures', 'SourceSansPro-Regular.otf');

// ── render + comparação de tinta (pdf.js + canvas) ───────────────────────────
const { createCanvas, ImageData: NID, Path2D: NP2, DOMMatrix: NDM } = require('@napi-rs/canvas');
globalThis.ImageData = NID; globalThis.Path2D = NP2; globalThis.DOMMatrix = NDM;
// pdf.js detecta 'window' (setado p/ pdf-lib) e pede rAF — shim p/ Node
window.requestAnimationFrame = cb => setTimeout(cb, 0);
window.cancelAnimationFrame = id => clearTimeout(id);
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');

async function render(bytes, pageNum = 1, scale = 3) {
  const task = pdfjs.getDocument({ data: bytes.slice(0), useWorkerFetch: false, isEvalSupported: false, disableFontFace: true });
  const doc = await task.promise;
  const page = await doc.getPage(pageNum);
  const vp = page.getViewport({ scale });
  const canvas = createCanvas(Math.ceil(vp.width), Math.ceil(vp.height));
  const c = canvas.getContext('2d');
  c.fillStyle = 'white'; c.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: c, viewport: vp, canvas }).promise;
  const img = c.getImageData(0, 0, canvas.width, canvas.height);
  await task.destroy();
  return img;
}

function inkIoU(a, b) {
  let inter = 0, union = 0, inkA = 0, inkB = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    const la = (a.data[i] + a.data[i+1] + a.data[i+2]) / 3;
    const lb = (b.data[i] + b.data[i+1] + b.data[i+2]) / 3;
    const ia = la < 200, ib = lb < 200;
    if (ia) inkA++; if (ib) inkB++;
    if (ia && ib) inter++; if (ia || ib) union++;
  }
  return { iou: union ? inter / union : 1, inkA, inkB };
}

async function contentTextOf(bytes, pageIndex = 0) {
  const d = await PDFDocument.load(bytes, { throwOnInvalidObject: false });
  const cVal = d.getPage(pageIndex).node.get(PDFName.of('Contents'));
  const refs = typeof cVal?.size === 'function' ? Array.from({ length: cVal.size() }, (_, k) => cVal.get(k)) : [cVal];
  let txt = '';
  for (const r of refs) {
    const s = d.context.lookup(r);
    const f = s.dict.get(PDFName.of('Filter'))?.toString() ?? '';
    const buf = Buffer.from(s.contents);
    txt += (f.includes('Flate') ? zlib.inflateSync(buf) : buf).toString('latin1') + '\n';
  }
  return { txt, doc: d };
}

async function makeTextPDF(fontPath, texts) {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(fs.readFileSync(fontPath), { subset: true });
  const page = doc.addPage([500, 300]);
  let y = 240;
  for (const [t, size, color] of texts) {
    page.drawText(t, { x: 24, y, size, font, color: color ?? rgb(0, 0, 0) });
    y -= size * 1.8;
  }
  return new Uint8Array(await doc.save({ useObjectStreams: false }));
}

// ── 1. TrueType embutida (Type0/Identity-H) — fidelidade pixel a pixel ──────
{
  const src = await makeTextPDF(TTF, [
    ['Impressão Gráfica çãõé ÀÁÂ 0123456789', 22],
    ['Sangria, TrimBox & marcas — "aspas"', 16, rgb(0.8, 0.1, 0.1)],
    ['abcdefghijklmnopqrstuvwxyz!@#$%&*()', 14],
  ]);
  const { bytes, report } = await convertTextToCurves(src);
  const { txt, doc } = await contentTextOf(bytes);
  check('TTF: zero operadores Tj/TJ na saída', !/\b(Tj|TJ)\b/.test(txt));
  check('TTF: glifos referenciados via XObjects (/PFc Do)', /\/PFc\d+ Do/.test(txt));
  // /Font é MANTIDO de propósito: remover entradas de fonte deixava referências
  // penduradas (ex.: CharProcs de fontes Type3) que quebravam o PDF no
  // Acrobat/PitStop. O que importa é não sobrar Tj/TJ — o texto já virou path.
  check('TTF: nenhum texto restante no relatório', report.textLeft === false);
  const iou = inkIoU(await render(src), await render(bytes));
  check(`TTF: fidelidade pixel IoU=${iou.iou.toFixed(4)} (≥0.98)`, iou.iou >= 0.98);
  check(`TTF: massa de tinta ±3% (${iou.inkA}→${iou.inkB})`, Math.abs(iou.inkB / iou.inkA - 1) < 0.03);
}

// ── 2. OTF/CFF embutida (charstrings Type2) — fidelidade pixel a pixel ───────
{
  const src = await makeTextPDF(OTF, [
    ['CFF Type2 charstrings — Nimbus Sans', 22],
    ['Curvas cúbicas: flex, subrs, hints çé', 16, rgb(0, 0.3, 0.7)],
  ]);
  const { bytes, report } = await convertTextToCurves(src);
  const { txt } = await contentTextOf(bytes);
  check('CFF: zero operadores Tj/TJ na saída', !/\b(Tj|TJ)\b/.test(txt));
  check('CFF: nenhum texto restante', report.textLeft === false);
  const iou = inkIoU(await render(src), await render(bytes));
  check(`CFF: fidelidade pixel IoU=${iou.iou.toFixed(4)} (≥0.98)`, iou.iou >= 0.98);
}

// ── 3. Fonte NÃO embutida (Standard 14) → texto PRESERVADO e reportado ──────
{
  const doc = await PDFDocument.create();
  const helv = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([400, 200]);
  page.drawText('Fonte padrao nao embutida', { x: 20, y: 100, size: 18, font: helv });
  const src = new Uint8Array(await doc.save({ useObjectStreams: false }));
  const { bytes, report } = await convertTextToCurves(src);
  const { txt, doc: d2 } = await contentTextOf(bytes);
  check('não-embutida: texto PRESERVADO (Tj/TJ presentes)', /\b(Tj|TJ)\b/.test(txt));
  check('não-embutida: /Font MANTIDO nos resources', !!d2.getPage(0).node.Resources()?.lookup(PDFName.of('Font')));
  check('não-embutida: reportada como não suportada', report.fontsUnsupported.length === 1 && report.textLeft === true);
}

// ── 4. Cadeia fechamento completa: curvas + CMYK ─────────────────────────────
{
  const src = await makeTextPDF(TTF, [
    ['Fechamento: curvas + CMYK', 24, rgb(1, 0, 0)],
    ['texto vermelho vira curva k', 16, rgb(0.2, 0.4, 0.9)],
  ]);
  const step1 = await convertTextToCurves(src);
  const step2 = await convertVectorColorsToCMYK(step1.bytes);
  const { txt } = await contentTextOf(step2.bytes);
  check('cadeia: sem texto e sem rg (tudo curva CMYK)', !/\bTj\b/.test(txt) && !/\srg\s/.test(txt));
  check('cadeia: operadores k presentes', / k /.test(txt));
  const iou = inkIoU(await render(src), await render(step2.bytes));
  check(`cadeia: fidelidade pixel IoU=${iou.iou.toFixed(4)} (≥0.97)`, iou.iou >= 0.97);
}

// ── 5. ARQUIVO PESADO: 60 páginas de texto denso ─────────────────────────────
{
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(fs.readFileSync(TTF), { subset: false });
  const lorem = 'Pré-impressão profissional: imposição, sangria, booklet e corte. ';
  for (let p = 0; p < 60; p++) {
    const page = doc.addPage([595, 842]);
    for (let l = 0; l < 40; l++) {
      page.drawText(`${p + 1}.${l + 1} ${lorem}`, { x: 30, y: 800 - l * 19, size: 10, font });
    }
  }
  const src = new Uint8Array(await doc.save({ useObjectStreams: false }));
  const t0 = Date.now();
  const { bytes, report } = await convertTextToCurves(src);
  const secs = (Date.now() - t0) / 1000;
  console.log(`   pesado: ${(src.length/1e6).toFixed(1)} MB → ${(bytes.length/1e6).toFixed(1)} MB · ${report.glyphsConverted} glifos · ${secs.toFixed(1)}s`);
  check(`pesado: 60 páginas convertidas sem sobra de texto`, report.textLeft === false && report.pagesTouched === 60);
  check(`pesado: >150.000 glifos convertidos (${report.glyphsConverted})`, report.glyphsConverted > 150000);
  check(`pesado: tempo aceitável (${secs.toFixed(1)}s < 60s)`, secs < 60);
  const iou = inkIoU(await render(src, 30, 2), await render(bytes, 30, 2));
  check(`pesado: página 30 fiel (IoU=${iou.iou.toFixed(4)} ≥0.97)`, iou.iou >= 0.97);
}

console.log(fail === 0 ? '\n══ FONTES → CURVAS: OK ══' : `\n${fail} FALHA(S)`);
process.exit(fail ? 1 : 0);
