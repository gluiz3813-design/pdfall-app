// Folhear em modo livreto: cada página de leitura tem de cair EXATAMENTE na
// metade da folha onde o gerador de Booklet a colocou.
// Uso: node tests/test-booklet-reading.mjs
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import path from 'path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(__dirname, '..', 'package.json'));
const PDFLib = require('pdf-lib');
globalThis.window = { PDFLib };
globalThis.localStorage ??= { getItem: () => null, setItem: () => {} };

const { calcBookletSpreads, calcBookletSignatures, calcBookletAutoSheet } = await import('../src/imposition/layout.js');
const { generateBookletPDF } = await import('../src/imposition/pdfOutput.js');
const { bookletReaderPages, pairRectPts, packReaderPages, unpackReaderPages } = await import('../src/lib/bookletReading.js');
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
const { PDFDocument, StandardFonts } = PDFLib;
const PT = 72 / 25.4;
let fail = 0;
const check = (l, c) => { console.log(`${c ? '✓' : '✗ FALHOU'} ${l}`); if (!c) fail++; };

// Fonte: N páginas A5 em pé, cada uma com "Pagina N" no meio.
async function source(n) {
  const d = await PDFDocument.create();
  const font = await d.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= n; i++) d.addPage([148 * PT, 210 * PT]).drawText(`Pagina ${i}`, { x: 40, y: 300, size: 20, font });
  return d.save();
}
const wsFor = n => ({
  media: { w: 148, h: 210 }, mediaRect: { x: 0, y: 0, w: 148 * PT, h: 210 * PT },
  boxes: { trim: { left: 0, right: 0, top: 0, bot: 0 }, bleed: { left: 0, right: 0, top: 0, bot: 0 } },
  curPage: 1, pages: n, fileName: 'livro.pdf',
});

// Onde cada "Pagina N" foi parar no livreto: { N: { sheet, x, y } } (pontos PDF).
async function whereIsEachPage(bytes) {
  const task = pdfjs.getDocument({ data: bytes.slice(), verbosity: 0 });
  const doc = await task.promise;
  const at = {};
  for (let s = 1; s <= doc.numPages; s++) {
    for (const it of (await (await doc.getPage(s)).getTextContent()).items) {
      const m = /^Pagina (\d+)$/.exec(it.str.trim());
      if (m) at[+m[1]] = { sheet: s, x: it.transform[4], y: it.transform[5] };
    }
  }
  await task.destroy();
  return at;
}
// Estado que o app teria ao abrir o livreto (TrimBox = o par na folha).
async function stateOf(bytes) {
  const d = await PDFDocument.load(bytes);
  const p = d.getPage(0), mb = p.getMediaBox(), tb = p.getTrimBox();
  return {
    pages: d.getPageCount(),
    mediaRect: { x: mb.x, y: mb.y, w: mb.width, h: mb.height },
    boxes: { trim: { left: (tb.x - mb.x) / PT, bot: (tb.y - mb.y) / PT, right: (mb.x + mb.width - tb.x - tb.width) / PT, top: (mb.y + mb.height - tb.y - tb.height) / PT } },
  };
}
const inside = (pt, c) => pt.x >= c.x && pt.x <= c.x + c.w && pt.y >= c.y && pt.y <= c.y + c.h;

async function caseFor(label, n, plan) {
  console.log(`── ${label}`);
  const src = await source(n);
  const auto = calcBookletAutoSheet([{ w: 148, h: 210 }], 15);
  const out = await generateBookletPDF(src, wsFor(n), plan, { sheetW: auto.sheetW, sheetH: auto.sheetH, margin: 15, creep: 0, cropMarks: true });
  const st = await stateOf(out);
  const spreads = plan.spreads.map(s => [s.left, s.right]);
  const pages = bookletReaderPages({ sheets: st.pages, rect: pairRectPts(st), spreads });
  check(`${n} páginas de leitura`, pages?.length === n);
  const at = await whereIsEachPage(out);
  const wrong = [];
  for (let i = 1; i <= n; i++) {
    const r = pages[i - 1];
    if (!r || r.pdfPage !== at[i].sheet || !inside(at[i], r.clip)) wrong.push(i);
  }
  check('cada página cai na folha e na metade certas', wrong.length === 0 || console.log('   erradas:', wrong));
  return { st, pages };
}

const a = await caseFor('Livreto grampeado, 12 páginas', 12, calcBookletSpreads(12));
const guessed = bookletReaderPages({ sheets: a.st.pages, rect: pairRectPts(a.st) });
check('sem a ordem salva (arquivo reaberto), deduz o mesmo livreto', JSON.stringify(guessed) === JSON.stringify(a.pages));
await caseFor('Livreto com 10 páginas (2 brancas no fim)', 10, calcBookletSpreads(10));
await caseFor('Lombada quadrada, cadernos de 8 (16 páginas)', 16, calcBookletSignatures(16, 8));

console.log('── Outros arquivos');
check('PDF em pé não vira livreto', bookletReaderPages({ sheets: 4, rect: { x: 0, y: 0, w: 400, h: 600 } }) === null);
check('nº ímpar de folhas sem ordem salva não vira livreto', bookletReaderPages({ sheets: 3, rect: { x: 0, y: 0, w: 800, h: 600 } }) === null);
check('link compartilhado: compactar e abrir de volta dá o mesmo', JSON.stringify(unpackReaderPages(packReaderPages(a.pages))) === JSON.stringify(a.pages.map(p => p && { ...p, clip: Object.fromEntries(Object.entries(p.clip).map(([k, v]) => [k, Math.round(v * 100) / 100])) })));

console.log(fail ? `\n✗ ${fail} falha(s)` : '\n✓ livreto na ordem de leitura OK');
process.exit(fail ? 1 : 0);
