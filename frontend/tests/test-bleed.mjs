// Valida a GEOMETRIA de prepareArtWithBleed: os boxes do PDF resultante.
// Canvas e pdf.js não existem no Node — então mockamos o mínimo: um pdfjsDoc
// que "renderiza" um retângulo branco, e um canvas 2D fake que só registra
// dimensões (a fidelidade dos pixels do anel já é a do HTML de origem, testada
// visualmente pelo Luiz; aqui garantimos TrimBox/BleedBox corretos p/ impor).
import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(__dirname, '..', 'package.json'));
const PDFLib = require('pdf-lib');

// ── Mock de canvas 2D + toBlob (PNG mínimo) ──
const PNG_1x1 = Buffer.from('89504e470d0a1a0a0000000d494844520000000100000001080600000' +
  '01f15c4890000000d49444154789c6360000002000100' + '05fe02fea7f6c8640000000049454e44ae426082', 'hex');
class FakeCtx {
  fillRect() {} drawImage() {} save() {} restore() {} translate() {} scale() {}
  set fillStyle(v) {} get fillStyle() { return '#fff'; }
  set imageSmoothingQuality(v) {}
}
class FakeCanvas {
  constructor(){ this.width = 1; this.height = 1; }
  getContext(){ return new FakeCtx(); }
  toBlob(cb){ cb({ arrayBuffer: async () => PNG_1x1.buffer.slice(PNG_1x1.byteOffset, PNG_1x1.byteOffset + PNG_1x1.byteLength) }, 'image/png'); }
}
globalThis.document = { createElement: t => t === 'canvas' ? new FakeCanvas() : {} };
globalThis.window = { PDFLib };

// ── Mock pdf.js: 1 página que renderiza sem erro ──
const fakePdfjs = {
  getPage: async () => ({
    getViewport: ({ scale }) => ({ width: 300 * scale, height: 200 * scale }),
    render: () => ({ promise: Promise.resolve() }),
  }),
};

const { prepareArtWithBleed, generateBleedPDF } = await import('../src/imposition/autoBleed.js');
const { PDFDocument } = PDFLib;
const PT = 72 / 25.4;
let fail = 0;
const check = (l, c) => { console.log(`${c ? '✓' : '✗ FALHOU'} ${l}`); if (!c) fail++; };
const near = (a, b, t = 0.1) => Math.abs(a - b) <= t;

// Arte de teste: 90×50mm (255.12 × 141.73 pt), sem sangria
const doc = await PDFDocument.create();
{ const pg = doc.addPage([90 * PT, 50 * PT]); pg.drawRectangle({ x: 10, y: 10, width: 100, height: 60, borderWidth: 1 }); }
const srcBytes = await doc.save();

const baseWs = { fileName: 'teste.pdf', pages: 1, curPage: 1 };
const { bytes, wsState } = await prepareArtWithBleed(srcBytes, fakePdfjs, 3, baseWs);

// O PDF resultante deve ter MediaBox = 96×56mm, TrimBox = 90×50 centrado, BleedBox = MediaBox
const out = await PDFDocument.load(bytes);
const p = out.getPage(0);
const mb = p.getMediaBox(), tb = p.getTrimBox(), bb = p.getBleedBox();
check(`MediaBox 96×56mm (obteve ${(mb.width/PT).toFixed(1)}×${(mb.height/PT).toFixed(1)})`, near(mb.width/PT, 96) && near(mb.height/PT, 56));
check(`TrimBox 90×50mm (obteve ${(tb.width/PT).toFixed(1)}×${(tb.height/PT).toFixed(1)})`, near(tb.width/PT, 90) && near(tb.height/PT, 50));
check(`TrimBox centrado (margem 3mm)`, near((tb.x - mb.x)/PT, 3) && near((tb.y - mb.y)/PT, 3));
check(`BleedBox = MediaBox (sangria total)`, near(bb.width/PT, 96) && near(bb.height/PT, 56));

// wsState reanalisado: trim margins = 3mm por lado, bleed margins = 0 (bleed = media)
check(`wsState.boxes.trim = 3mm todos os lados`,
  near(wsState.boxes.trim.left, 3) && near(wsState.boxes.trim.right, 3) &&
  near(wsState.boxes.trim.top, 3) && near(wsState.boxes.trim.bot, 3));
check(`wsState.media 96×56mm`, near(wsState.media.w, 96) && near(wsState.media.h, 56));
check(`wsState.pdfBytes preenchido`, wsState.pdfBytes && wsState.pdfBytes.length > 0);

// generateBleedPDF standalone: número de páginas preservado
const doc2 = await PDFDocument.create();
for (let i=0;i<2;i++){ const pg = doc2.addPage([90*PT, 50*PT]); pg.drawRectangle({ x:10,y:10,width:100,height:60,borderWidth:1 }); }
const two = await generateBleedPDF(await doc2.save(), { getPage: async () => ({ getViewport: ({scale}) => ({width:300*scale,height:200*scale}), render: () => ({promise:Promise.resolve()}) }) }, 5);
const outroDoc = await PDFDocument.load(two);
check(`2 páginas preservadas com sangria 5mm`, outroDoc.getPageCount() === 2 && near(outroDoc.getPage(0).getMediaBox().width/PT, 100));

console.log(fail === 0 ? '\n══ SANGRIA (geometria): OK ══' : `\n══ ${fail} FALHA(S) ══`);
process.exit(fail ? 1 : 0);
