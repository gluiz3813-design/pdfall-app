// Geração real de PDF — roda offline com um documento SINTÉTICO que reproduz
// as medidas do caso de referência (44 págs A4 paisagem + 1 pág 297×317,5).
// Os valores esperados derivam da GEOMETRIA validada contra o Quite Imposing,
// então este teste verifica fidelidade numérica sem precisar dos PDFs modelo.
// Uso: node tests/test-generation.mjs
import zlib from 'zlib';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import path from 'path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(__dirname, '..', 'package.json'));
const PDFLib = require('pdf-lib');
globalThis.window = { PDFLib };
globalThis.localStorage ??= { getItem: () => null, setItem: () => {} };

const { calcStepRepeatPlan, calcBookletSpreads, calcBookletAutoSheet, calcImpositionPlan } =
  await import('../src/imposition/layout.js');
const { generateStepRepeatPDF, generateBookletPDF, generateImpositionPDF, generateCutStackPDF } =
  await import('../src/imposition/pdfOutput.js');

const { PDFDocument, PDFName, PDFArray } = PDFLib;
const PT = 72 / 25.4;
let fail = 0;
const check = (l, c) => { console.log(`${c ? '✓' : '✗ FALHOU'} ${l}`); if (!c) fail++; };

// ── Documento sintético: 44 × A4 paisagem + página 43 divergente (297×317.5) ──
const synth = await PDFDocument.create();
for (let i = 0; i < 45; i++) {
  const [w, h] = i === 42 ? [297 * PT, 317.5 * PT] : [297 * PT, 210 * PT];
  const pg = synth.addPage([w, h]);
  pg.drawRectangle({ x: 10, y: 10, width: w - 20, height: h - 20, borderWidth: 1 });
}
const srcBytes = await synth.save();

const ws = {
  media: { w: 297, h: 210 },
  mediaRect: { x: 0, y: 0, w: 297 * PT, h: 210 * PT },
  boxes: { trim: { left: 0, right: 0, top: 0, bot: 0 }, bleed: { left: 0, right: 0, top: 0, bot: 0 } },
  curPage: 1, pages: 45, fileName: 'sintetico.pdf',
};

// ── Utilitários de inspeção ──
const getStream = (doc, page) => {
  let c = page.node.get(PDFName.of('Contents'));
  c = doc.context.lookup(c) ?? c;
  if (!c) return '';
  let data;
  if (c instanceof PDFArray) { const p = []; for (let i = 0; i < c.size(); i++) p.push(Buffer.from(doc.context.lookup(c.get(i)).contents)); data = Buffer.concat(p); }
  else data = Buffer.from(c.contents);
  try { return zlib.inflateSync(data).toString('latin1'); } catch { return data.toString('latin1'); }
};
const marksOf = t => [...t.matchAll(/([-\d.]+)\s+([-\d.]+)\s+m\s+([-\d.]+)\s+([-\d.]+)\s+l\s+S/g)];
// Marca de VINCO do livreto: linha tracejada ([3 2] 0 d). marksOf conta as
// linhas sólidas de corte; foldMarksOf conta as tracejadas do vinco.
const foldMarksOf = t => [...t.matchAll(/\[\s*3\s+2\s*\]\s+0\s+d/g)];
const cmsOf = t => [...t.matchAll(/([-\d.]+) 0 0 ([-\d.]+) ([-\d.]+) ([-\d.]+) cm/g)]
  .map(m => m.slice(1, 5).map(Number)).filter(c => c[2] !== 0 || c[3] !== 0);
const near = (a, b, tol = 0.15) => Math.abs(a - b) <= tol;

// ── 1. STEP & REPEAT (folha 330×470, gap 5 — geometria do caso QI) ──
console.log('── Step & Repeat (todas as páginas)');
const plan = calcStepRepeatPlan(ws, { mode: 'auto', sheet: { w: 330, h: 470 }, landscape: false, rotationMode: '0', gap: 5, margin: 7 });
const srOut = await generateStepRepeatPDF(srcBytes, ws, plan, { pagesMode: 'all', cropMarks: true });
const srDoc = await PDFDocument.load(srOut);
check(`45 folhas (obteve ${srDoc.getPageCount()})`, srDoc.getPageCount() === 45);
const t1 = getStream(srDoc, srDoc.getPage(0));
const c1 = cmsOf(t1);
check('folha 1: cópias em (46.77, 63.78) e (46.77, 673.23) a 100%',
  c1.some(c => near(c[2], 46.77, 0.1) && near(c[3], 63.78, 0.1)) &&
  c1.some(c => near(c[2], 46.77, 0.1) && near(c[3], 673.23, 0.1)) &&
  c1.every(c => near(c[0], 1, 0.001)));
check(`folha 1: 12 marcas (obteve ${marksOf(t1).length})`, marksOf(t1).length === 12);
const t43 = getStream(srDoc, srDoc.getPage(42));
const c43 = cmsOf(t43);
check('folha 43 (pág divergente): 1 cópia topo-alinhada em (46.77, 368.55)',
  c43.length === 1 && near(c43[0][2], 46.77, 0.1) && near(c43[0][3], 368.55, 0.15));
check(`folha 43: 8 marcas (obteve ${marksOf(t43).length})`, marksOf(t43).length === 8);

// ── 2. BOOKLET (folha automática — regra QI) ──
console.log('── Booklet (folha automática, brancas, lombada)');
const sizes = Array.from({ length: 45 }, (_, i) => i === 42 ? { w: 297, h: 317.5 } : { w: 297, h: 210 });
const auto = calcBookletAutoSheet(sizes, 15);
check(`folha auto 624×347.5 (obteve ${auto.sheetW.toFixed(1)}×${auto.sheetH.toFixed(1)})`,
  near(auto.sheetW, 624, 0.05) && near(auto.sheetH, 347.5, 0.05));
const booklet = calcBookletSpreads(45);
const bkOut = await generateBookletPDF(srcBytes, ws, booklet, { sheetW: auto.sheetW, sheetH: auto.sheetH, margin: 15, creep: 0, cropMarks: true });
const bkDoc = await PDFDocument.load(bkOut);
check(`24 páginas de saída (obteve ${bkDoc.getPageCount()})`, bkDoc.getPageCount() === 24);
const s1 = cmsOf(getStream(bkDoc, bkDoc.getPage(0)));
check('spread 1 = [branca | pág 1]: 1 arte à direita (884.41, 194.86)',
  s1.length === 1 && near(s1[0][2], 884.41, 0.1) && near(s1[0][3], 194.86, 0.1));
const s4t = getStream(bkDoc, bkDoc.getPage(3));
const s4 = cmsOf(s4t);
check('spread 4 = [4 | 45]: 2 artes encostadas na lombada',
  s4.length === 2 && s4.some(c => near(c[2], 42.52, 0.1)) && s4.some(c => near(c[2], 884.41, 0.1)));
// 12 marcas de CORTE sólidas, 0 de vinco: a lombada agora usa a marca de corte
// sólida normal (drawImpositionMarks), sem o vinco tracejado sobreposto.
check(`spread 4: 12 marcas de corte, 0 vinco (obteve ${marksOf(s4t).length}, ${foldMarksOf(s4t).length})`,
  marksOf(s4t).length === 12 && foldMarksOf(s4t).length === 0);

// ── 3. IMPOSIÇÃO e CORTE-E-EMPILHA (smoke com invariantes) ──
console.log('── Imposição e Corte-e-empilha');
const iplan = calcImpositionPlan(ws, { sheet: { id: '66x96', name: '66×96', w: 660, h: 960 }, orientation: 'wide', cols: 0, rows: 0, gap: 5, margin: 7 });
check(`imposição: grade 3×3=9 (obteve ${iplan.count})`, iplan.count === 9);
const impDoc = await PDFDocument.load(await generateImpositionPDF(srcBytes, ws, iplan, { cropMarks: true }));
check(`imposição: 5 folhas`, impDoc.getPageCount() === 5);
const cutDoc = await PDFDocument.load(await generateCutStackPDF(srcBytes, ws, iplan, { cropMarks: true }));
check(`corte e empilha: 5 folhas`, cutDoc.getPageCount() === 5);

console.log(fail === 0 ? '\n══ GERAÇÃO: TODOS PASSARAM ══' : `\n══ ${fail} FALHA(S) ══`);
process.exit(fail ? 1 : 0);
