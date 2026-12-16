// Integração: cadeia real do app — PDF problemático (ObjStm) → normalizePDF
// (qpdf) → convertVectorColorsToCMYK (motor próprio) → pdf-lib embedPages →
// pdf.js parse. Reproduz o fluxo upload → ripe → download com conversão.
// Uso: node tests/test-integration-chain.mjs
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import path from 'path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(__dirname, '..', 'package.json'));
const PDFLib = require('pdf-lib');
globalThis.window = { PDFLib };
const { PDFDocument, PDFName, rgb } = PDFLib;

let fail = 0;
const check = (l, c) => { console.log(`${c ? '✓' : '✗ FALHOU'} ${l}`); if (!c) fail++; };

delete globalThis.fetch;
const qpdfDir = path.join(__dirname, '..', 'node_modules', '@jspawn', 'qpdf-wasm');
const { default: initQpdf } = await import('file://' + path.join(qpdfDir, 'qpdf.mjs').replace(/\\/g, '/'));
const NORM = ['--decode-level=generalized', '--object-streams=disable',
              '--stream-data=compress', '--force-version=1.4', '--decrypt'];
async function normalize(bytes) {
  const mod = await initQpdf({ print: () => {}, printErr: () => {} });
  mod.FS.writeFile('/i.pdf', bytes);
  try { mod.callMain([...NORM, '/i.pdf', '/o.pdf']); } catch {}
  return new Uint8Array(mod.FS.readFile('/o.pdf'));
}
async function toObjStm(bytes) {
  const mod = await initQpdf({ print: () => {}, printErr: () => {} });
  mod.FS.writeFile('/i.pdf', bytes);
  try { mod.callMain(['--object-streams=generate', '--force-version=1.6', '/i.pdf', '/o.pdf']); } catch {}
  return new Uint8Array(mod.FS.readFile('/o.pdf'));
}

const { convertVectorColorsToCMYK } = await import('../src/utils/vectorCMYK.js');

// ── PDF "de gráfica": RGB + cinza + TrimBox, 5 páginas ───────────────────────
const PT = 72 / 25.4;
const src = await (async () => {
  const doc = await PDFDocument.create();
  for (let i = 0; i < 5; i++) {
    const page = doc.addPage([303 * PT, 216 * PT]); // A4 + 3mm de sangria
    page.drawRectangle({ x: 0, y: 0, width: 303 * PT, height: 216 * PT, color: rgb(1, 0.9, 0.2) });
    page.drawRectangle({ x: 40, y: 40, width: 150, height: 80, color: rgb(0.9, 0.1, 0.15) });
    page.drawText(`Página ${i + 1}`, { x: 60, y: 60, size: 14, color: rgb(0, 0, 0) });
    page.node.set(PDFName.of('TrimBox'),
      doc.context.obj([3 * PT, 3 * PT, 300 * PT, 213 * PT]));
  }
  return new Uint8Array(await doc.save({ useObjectStreams: false }));
})();

const hostile = await toObjStm(src);
check('fixture hostil: ObjStm + PDF 1.6', Buffer.from(hostile).toString('latin1').includes('/ObjStm'));

// ── Cadeia completa ───────────────────────────────────────────────────────────
const normalized = await normalize(hostile);
const { bytes: cmykBytes, report } = await convertVectorColorsToCMYK(normalized);

check('conversão detectou RGB (fill em todas as páginas)', report.rgbFill >= 10);
check('nenhum stream pulado na cadeia', report.streamsSkipped === 0);

const finalDoc = await PDFDocument.load(cmykBytes, { ignoreEncryption: true, throwOnInvalidObject: false });
check('5 páginas após a cadeia', finalDoc.getPageCount() === 5);
const tb = finalDoc.getPage(0).getTrimBox();
check('TrimBox sobreviveu à cadeia completa (3mm)',
  Math.abs(tb.x - 3 * PT) < 0.02 && Math.abs(tb.width - 297 * PT) < 0.05);

const outDoc = await PDFDocument.create();
const embedded = await outDoc.embedPages(finalDoc.getPages());
check('embedPages OK em todas as 5 páginas', embedded.length === 5 && embedded.every(e => e.width > 0));

globalThis.DOMMatrix ??= class { constructor() { this.a=1; this.b=0; this.c=0; this.d=1; this.e=0; this.f=0; } };
globalThis.ImageData ??= class { constructor(w, h) { this.width=w; this.height=h; this.data=new Uint8ClampedArray(w*h*4); } };
globalThis.Path2D   ??= class { moveTo(){} lineTo(){} rect(){} closePath(){} };
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
const task = pdfjs.getDocument({ data: cmykBytes.slice(0), useWorkerFetch: false, isEvalSupported: false });
const pjDoc = await task.promise;
let parsedAll = true;
for (let i = 1; i <= pjDoc.numPages; i++) {
  const p = await pjDoc.getPage(i);
  const ol = await p.getOperatorList();
  if (!ol.fnArray.length) parsedAll = false;
}
check('pdf.js parseia todas as páginas do resultado final', parsedAll);
await task.destroy();

const rawFinal = Buffer.from(cmykBytes).toString('latin1');
check('fontes preservadas (/Font presente)', rawFinal.includes('/Font'));

console.log(fail === 0 ? '\n══ CADEIA COMPLETA: OK ══' : `\n${fail} FALHA(S)`);
process.exit(fail ? 1 : 0);
