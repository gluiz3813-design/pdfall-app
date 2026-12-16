// Verifica que a folha imposta NÃO grava TrimBox == MediaBox (que faria o
// analyzer cair no detectCropMarks e desenhar a caixa fantasma de uma célula).
// TrimBox deve ficar levemente inset (≈1pt) e a sangria da folha deve ser 0.
// Uso: node tests/test-trimbox-imposed.mjs
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import path from 'path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(__dirname, '..', 'package.json'));
const PDFLib = require('pdf-lib');
globalThis.window = { PDFLib };
globalThis.localStorage ??= { getItem: () => null, setItem: () => {} };

const { calcImpositionPlan, calcStepRepeatPlan } = await import('../src/imposition/layout.js');
const { generateImpositionPDF, generateStepRepeatPDF, generateCutStackPDF, generateBookletPDF } =
  await import('../src/imposition/pdfOutput.js');
const { calcBookletSpreads, calcBookletAutoSheet } = await import('../src/imposition/layout.js');

const { PDFDocument } = PDFLib;
const PT = 72 / 25.4;
let fail = 0;
const check = (l, c) => { console.log(`${c ? '✓' : '✗ FALHOU'} ${l}`); if (!c) fail++; };

// Doc sintético: 6 páginas A4 paisagem.
const synth = await PDFDocument.create();
for (let i = 0; i < 6; i++) {
  const pg = synth.addPage([297 * PT, 210 * PT]);
  pg.drawRectangle({ x: 10, y: 10, width: 297 * PT - 20, height: 210 * PT - 20, borderWidth: 1 });
}
const srcBytes = await synth.save();
const ws = {
  media: { w: 297, h: 210 },
  mediaRect: { x: 0, y: 0, w: 297 * PT, h: 210 * PT },
  boxes: { trim: { left: 0, right: 0, top: 0, bot: 0 }, bleed: { left: 0, right: 0, top: 0, bot: 0 } },
  curPage: 1, pages: 6, fileName: 'sintetico.pdf',
};

const TOL = 0.5; // pt — mesma tolerância do analyzer (trimIsReal)

async function assertSheetBoxes(label, bytes) {
  const doc = await PDFDocument.load(bytes);
  const pg  = doc.getPage(0);
  const m = pg.getMediaBox(), t = pg.getTrimBox(), b = pg.getBleedBox();
  // trimIsReal: TrimBox difere do MediaBox acima da tolerância → usa Nível 1 (boxes)
  const trimReal =
    Math.abs(t.x - m.x) > TOL || Math.abs(t.y - m.y) > TOL ||
    Math.abs(t.width - m.width) > TOL || Math.abs(t.height - m.height) > TOL;
  check(`${label}: TrimBox ≠ MediaBox (evita detectCropMarks)`, trimReal);
  // TrimBox ≈ folha inteira (inset pequeno, < 2pt por lado)
  const nearFull = Math.abs(t.width - m.width) < 4 && Math.abs(t.height - m.height) < 4;
  check(`${label}: TrimBox ≈ folha inteira (não é uma célula)`, nearFull);
  // Sangria da folha = 0 (BleedBox ≈ TrimBox)
  const bleedZero = Math.abs(b.width - t.width) <= TOL && Math.abs(b.height - t.height) <= TOL;
  check(`${label}: sangria da folha = 0 (BleedBox ≈ TrimBox)`, bleedZero);
}

// Imposição 2×2 (uma cópia por página)
const iplan = calcImpositionPlan(ws, { mode: 'auto', sheet: { w: 630, h: 450 }, landscape: false, gap: 5, margin: 7 });
await assertSheetBoxes('Imposição', await generateImpositionPDF(srcBytes, ws, iplan, { cropMarks: true }));

// Imposição frente e verso (duplex)
await assertSheetBoxes('Imposição F/V', await generateImpositionPDF(srcBytes, ws, iplan, { cropMarks: true, duplex: true, flipEdge: 'long' }));

// Step & Repeat
const splan = calcStepRepeatPlan(ws, { mode: 'auto', sheet: { w: 630, h: 450 }, landscape: false, rotationMode: '0', gap: 5, margin: 7 });
await assertSheetBoxes('Step & Repeat', await generateStepRepeatPDF(srcBytes, ws, splan, { pagesMode: 'all', cropMarks: true }));

// Corte e empilha
const cplan = calcImpositionPlan(ws, { mode: 'auto', sheet: { w: 630, h: 450 }, landscape: false, gap: 0, margin: 7 });
await assertSheetBoxes('Corte e empilha', await generateCutStackPDF(srcBytes, ws, cplan, { duplex: false, cropMarks: true }));

console.log(fail === 0 ? '\n██ TRIMBOX IMPOSTO: OK ██' : `\n██ FALHOU (${fail}) ██`);
process.exit(fail === 0 ? 0 : 1);
