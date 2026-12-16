// Prova que a sangria é aplicada POR PÁGINA em documentos de TAMANHOS MISTOS
// (cada página sangra no seu próprio tamanho) — o caso "combinar + puxar sangria".
import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(__dirname, '..', 'package.json'));
const PDFLib = require('pdf-lib');

// Mocks mínimos de canvas/pdf.js (Node não tem)
const PNG_1x1 = Buffer.from('89504e470d0a1a0a0000000d494844520000000100000001080600000' +
  '01f15c4890000000d49444154789c6360000002000100' + '05fe02fea7f6c8640000000049454e44ae426082', 'hex');
class FakeCtx { fillRect(){} drawImage(){} save(){} restore(){} translate(){} scale(){} set fillStyle(v){} get fillStyle(){return '#fff';} set imageSmoothingQuality(v){} }
class FakeCanvas { constructor(){ this.width=1; this.height=1; } getContext(){ return new FakeCtx(); } toBlob(cb){ cb({ arrayBuffer: async () => PNG_1x1.buffer.slice(PNG_1x1.byteOffset, PNG_1x1.byteOffset+PNG_1x1.byteLength) }, 'image/png'); } }
globalThis.document = { createElement: t => t === 'canvas' ? new FakeCanvas() : {} };
globalThis.window = { PDFLib };

const { PDFDocument } = PDFLib;
const PT = 72 / 25.4;
let fail = 0;
const check = (l, c) => { console.log(`${c ? '✓' : '✗ FALHOU'} ${l}`); if (!c) fail++; };
const near = (a, b, t = 0.2) => Math.abs(a - b) <= t;

const { generateBleedPDF } = await import('../src/imposition/autoBleed.js');

// Doc MISTO: página 1 = 90×50mm, página 2 = 60×40mm. Cada uma com TrimBox=MediaBox
// (como o "combinar" passou a fazer). Sem wsState.boxes → cada página usa a própria.
const doc = await PDFDocument.create();
const p1 = doc.addPage([90 * PT, 50 * PT]);
const p2 = doc.addPage([60 * PT, 40 * PT]);
for (const p of [p1, p2]) {
  const mb = p.getMediaBox();
  p.drawRectangle({ x: 5, y: 5, width: mb.width - 10, height: mb.height - 10, borderWidth: 1 });
  p.setTrimBox(mb.x, mb.y, mb.width, mb.height);
}
const srcBytes = await doc.save();

// pdf.js fake: viewport reflete o tamanho REAL de cada página (por número)
const sizesPt = { 1: [90 * PT, 50 * PT], 2: [60 * PT, 40 * PT] };
const fakePdfjs = {
  numPages: 2,
  getPage: async (n) => ({
    getViewport: ({ scale }) => ({ width: sizesPt[n][0] * scale, height: sizesPt[n][1] * scale }),
    render: () => ({ promise: Promise.resolve() }),
  }),
};

const bleed = 5; // mm
const out = await generateBleedPDF(srcBytes, fakePdfjs, bleed, { fileName: 'misto.pdf', pages: 2 });
const outDoc = await PDFDocument.load(out);

check('2 páginas na saída', outDoc.getPageCount() === 2);

// Página 1: 90×50 + 2×5 = 100×60 mm
const m1 = outDoc.getPage(0).getMediaBox();
check(`pág 1 sangra no seu tamanho → 100×60mm (obteve ${(m1.width/PT).toFixed(1)}×${(m1.height/PT).toFixed(1)})`,
  near(m1.width/PT, 100) && near(m1.height/PT, 60));

// Página 2: 60×40 + 2×5 = 70×50 mm  ← a que "não sangrava" antes
const m2 = outDoc.getPage(1).getMediaBox();
check(`pág 2 (tamanho diferente) TAMBÉM sangra → 70×50mm (obteve ${(m2.width/PT).toFixed(1)}×${(m2.height/PT).toFixed(1)})`,
  near(m2.width/PT, 70) && near(m2.height/PT, 50));

// BleedBox de cada página deve exceder o TrimBox (sangria real)
const t2 = outDoc.getPage(1).getTrimBox(), b2 = outDoc.getPage(1).getBleedBox();
check('pág 2: BleedBox > TrimBox (sangria presente)', b2.width > t2.width + 1 && b2.height > t2.height + 1);

console.log(fail === 0
  ? '\n══ SANGRIA POR PÁGINA (tamanhos mistos): TODOS PASSARAM ══'
  : `\n══ ${fail} FALHA(S) ══`);
process.exit(fail ? 1 : 0);
