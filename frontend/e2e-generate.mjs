// E2E: gera Step&Repeat e Booklet com o código REAL do projeto sobre o PDF fonte real
import * as PDFLib from 'pdf-lib';
globalThis.window = { PDFLib };

import { readFileSync, writeFileSync } from 'fs';
import { calcStepRepeatPlan, calcBookletSpreads, calcBookletAutoSheet, PT_PER_MM }
  from './src/imposition/layout.js';
import { generateStepRepeatPDF, generateBookletPDF }
  from './src/imposition/pdfOutput.js';

const srcBytes = readFileSync('/home/claude/refs/ARQUIVO P#U00c1GINAS NORMAIS.pdf');

// wsState fiel ao app: página 1 = 297×210, sem TrimBox (margens 0)
const ws = {
  media: { w: 297, h: 210 },
  mediaRect: { x: 0, y: 0, w: 297 * PT_PER_MM, h: 210 * PT_PER_MM },
  boxes: { trim: { left: 0, right: 0, top: 0, bot: 0 }, bleed: { left: 0, right: 0, top: 0, bot: 0 } },
  curPage: 1, pages: 45, fileName: 'ARQUIVO PÁGINAS NORMAIS.pdf',
  pdfBytes: srcBytes,
};

// ── STEP & REPEAT: folha 330×470 retrato, gap 5, margem 7, sem rotação ──
const plan = calcStepRepeatPlan(ws, {
  mode: 'auto', sheet: { w: 330, h: 470 }, landscape: false,
  rotationMode: '0', gap: 5, margin: 7,
});
console.log('Plano mestre:', plan.cols + '×' + plan.rows, '=', plan.count,
  '| posições:', plan.positions.map(p => `(${p.trimX},${p.trimY})`).join(' '));
const srOut = await generateStepRepeatPDF(srcBytes, ws, plan, { pagesMode: 'all', cropMarks: false });
writeFileSync('/tmp/my_sr.pdf', srOut);
console.log('Step&Repeat gerado:', srOut.length, 'bytes');

// ── BOOKLET: folha automática (regra QI, margem 15), creep 0 ──
const booklet = calcBookletSpreads(45);
// tamanhos reais das páginas
const doc = await PDFLib.PDFDocument.load(srcBytes);
const sizes = doc.getPages().map(p => ({ w: p.getWidth() / PT_PER_MM, h: p.getHeight() / PT_PER_MM }));
const auto = calcBookletAutoSheet(sizes, 15);
console.log('Folha auto do booklet:', auto.sheetW.toFixed(2), '×', auto.sheetH.toFixed(2), 'mm (esperado 624 × 347.48)');
const bkOut = await generateBookletPDF(srcBytes, ws, booklet, {
  sheetW: auto.sheetW, sheetH: auto.sheetH, margin: 15, creep: 0, cropMarks: false,
});
writeFileSync('/tmp/my_bk.pdf', bkOut);
console.log('Booklet gerado:', bkOut.length, 'bytes |', booklet.spreads.length, 'spreads, ', booklet.blanks, 'brancas');
