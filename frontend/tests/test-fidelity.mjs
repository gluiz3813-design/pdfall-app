// Fidelidade ao Quite Imposing — compara a geração do PDFall, número a número,
// com PDFs REAIS gerados pelo QI. Requer os arquivos de referência em tests/refs/:
//   original.pdf   — documento fonte (45 págs: 44 A4 paisagem + pág 43 297×317,5)
//   steprepeat.pdf — resultado do QI: Step and repeat, folha 330×470, gap 5 mm
//   booklet.pdf    — resultado do QI: Create booklet (folha automática, 15 mm)
// Sem os arquivos, o teste é PULADO (exit 0) com aviso.
// Uso: node tests/test-fidelity.mjs
import fs from 'fs';
import zlib from 'zlib';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REFS = path.join(__dirname, 'refs');
const need = ['original.pdf', 'steprepeat.pdf', 'booklet.pdf'].map(f => path.join(REFS, f));
if (!need.every(f => fs.existsSync(f))) {
  console.log('⤷ tests/refs/ incompleto (original.pdf, steprepeat.pdf, booklet.pdf) — fidelidade PULADA.');
  console.log('  Coloque os PDFs de referência gerados no Quite Imposing para rodar a comparação.');
  process.exit(0);
}

const require = createRequire(path.join(__dirname, '..', 'package.json'));
const PDFLib = require('pdf-lib');
globalThis.window = { PDFLib };
globalThis.localStorage ??= { getItem: () => null, setItem: () => {} };

const { calcStepRepeatPlan, calcBookletSpreads, calcBookletAutoSheet } = await import('../src/imposition/layout.js');
const { generateStepRepeatPDF, generateBookletPDF } = await import('../src/imposition/pdfOutput.js');

const { PDFDocument, PDFName, PDFArray } = PDFLib;
const PT = 72 / 25.4;
let fail = 0;
const check = (l, c) => { console.log(`${c ? '✓' : '✗ FALHOU'} ${l}`); if (!c) fail++; };

const getStream = (doc, page) => {
  let c = page.node.get(PDFName.of('Contents'));
  c = doc.context.lookup(c) ?? c;
  if (!c) return '';
  let data;
  if (c instanceof PDFArray) { const p = []; for (let i = 0; i < c.size(); i++) p.push(Buffer.from(doc.context.lookup(c.get(i)).contents)); data = Buffer.concat(p); }
  else data = Buffer.from(c.contents);
  try { return zlib.inflateSync(data).toString('latin1'); } catch { return data.toString('latin1'); }
};
const marksOf = t => [...t.matchAll(/([-\d.]+)\s+([-\d.]+)\s+m\s+([-\d.]+)\s+([-\d.]+)\s+l\s+S/g)]
  .map(m => m.slice(1, 5).map(Number)).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
const diffMarks = (a, b) => {
  if (a.length !== b.length) return Infinity;
  let d = 0;
  for (let i = 0; i < a.length; i++) for (let j = 0; j < 4; j++) d = Math.max(d, Math.abs(a[i][j] - b[i][j]));
  return d;
};

const srcBytes = fs.readFileSync(need[0]);
const src = await PDFDocument.load(srcBytes, { ignoreEncryption: true });
const p0 = src.getPage(0);
const ws = {
  media: { w: p0.getWidth() / PT, h: p0.getHeight() / PT },
  mediaRect: { x: 0, y: 0, w: p0.getWidth(), h: p0.getHeight() },
  boxes: { trim: { left: 0, right: 0, top: 0, bot: 0 }, bleed: { left: 0, right: 0, top: 0, bot: 0 } },
  curPage: 1, pages: src.getPageCount(), fileName: 'original.pdf',
};

console.log('── STEP & REPEAT vs modelo QI');
const plan = calcStepRepeatPlan(ws, { mode: 'auto', sheet: { w: 330, h: 470 }, landscape: false, rotationMode: '0', gap: 5, margin: 7 });
const srMine = await PDFDocument.load(await generateStepRepeatPDF(srcBytes, ws, plan, { pagesMode: 'all', cropMarks: true }));
const srModel = await PDFDocument.load(fs.readFileSync(need[1]), { ignoreEncryption: true });
check(`mesmo nº de folhas (${srMine.getPageCount()} vs ${srModel.getPageCount()})`, srMine.getPageCount() === srModel.getPageCount());
for (const pg of [0, 42]) {
  if (pg >= srModel.getPageCount()) continue;
  const d = diffMarks(marksOf(getStream(srMine, srMine.getPage(pg))), marksOf(getStream(srModel, srModel.getPage(pg))));
  check(`folha ${pg + 1}: marcas idênticas (diff máx ${d === Infinity ? 'contagem difere' : d.toFixed(3) + 'pt'})`, d <= 0.15);
}

console.log('── BOOKLET vs modelo QI');
const sizes = Array.from({ length: src.getPageCount() }, (_, i) => {
  const p = src.getPage(i);
  return { w: p.getWidth() / PT, h: p.getHeight() / PT };
});
const auto = calcBookletAutoSheet(sizes, 15);
const booklet = calcBookletSpreads(src.getPageCount());
const bkMine = await PDFDocument.load(await generateBookletPDF(srcBytes, ws, booklet, { sheetW: auto.sheetW, sheetH: auto.sheetH, margin: 15, creep: 0, cropMarks: true }));
const bkModel = await PDFDocument.load(fs.readFileSync(need[2]), { ignoreEncryption: true });
check(`mesmo nº de páginas (${bkMine.getPageCount()} vs ${bkModel.getPageCount()})`, bkMine.getPageCount() === bkModel.getPageCount());
const mbM = bkMine.getPage(0).getMediaBox(), mbQ = bkModel.getPage(0).getMediaBox();
check('mesmo tamanho de folha', Math.abs(mbM.width - mbQ.width) < 0.3 && Math.abs(mbM.height - mbQ.height) < 0.3);
for (const pg of [0, 3]) {
  const d = diffMarks(marksOf(getStream(bkMine, bkMine.getPage(pg))), marksOf(getStream(bkModel, bkModel.getPage(pg))));
  check(`spread ${pg + 1}: marcas idênticas (diff máx ${d === Infinity ? 'contagem difere' : d.toFixed(3) + 'pt'})`, d <= 0.15);
}

console.log(fail === 0 ? '\n══ FIDELIDADE AO QI: CONFIRMADA ══' : `\n══ ${fail} DIVERGÊNCIA(S) ══`);
process.exit(fail ? 1 : 0);
