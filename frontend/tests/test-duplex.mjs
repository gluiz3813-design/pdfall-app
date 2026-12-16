// Valida o generateCutStackPDF duplex: identifica QUAL página caiu em cada
// célula (via tamanho único do stream de cada página fonte) e confere o
// espelhamento do verso e o casamento físico frente↔verso.
import zlib from 'zlib';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(__dirname, '..', 'package.json'));
const PDFLib = require('pdf-lib');
globalThis.window = { PDFLib };
globalThis.localStorage ??= { getItem: () => null, setItem: () => {} };

const { calcImpositionPlan } = await import('../src/imposition/layout.js');
const { generateCutStackPDF } = await import('../src/imposition/pdfOutput.js');
const { PDFDocument, PDFName, PDFArray } = PDFLib;
const PT = 72 / 25.4;
let fail = 0;
const check = (l, c) => { console.log(`${c ? '✓' : '✗ FALHOU'} ${l}`); if (!c) fail++; };

// 8 páginas (4 itens F/V) 90×50mm; página i com i+1 retângulos → streamLen único
const synth = await PDFDocument.create();
for (let i = 0; i < 8; i++) {
  const pg = synth.addPage([90 * PT, 50 * PT]);
  for (let k = 0; k <= i; k++)
    pg.drawRectangle({ x: 2 + k * 10, y: 2, width: 8, height: 8, borderWidth: 0.5 + k * 0.01 });
}
const srcBytes = await synth.save();

const ws = {
  media: { w: 90, h: 50 },
  mediaRect: { x: 0, y: 0, w: 90 * PT, h: 50 * PT },
  boxes: { trim: { left: 0, right: 0, top: 0, bot: 0 }, bleed: { left: 0, right: 0, top: 0, bot: 0 } },
  curPage: 1, pages: 8,
};

// Folha que comporta exatamente 2×2 (200×120, gap 5, margem 7):
// cols=(200-14+5)/95=2.01→2; rows=(120-14+5)/55=2.01→2
const plan = calcImpositionPlan(ws, { sheet: { id: 'x', name: 'x', w: 200, h: 120 }, orientation: 'wide', cols: 0, rows: 0, gap: 5, margin: 7 });
check(`grade 2×2 (obteve ${plan.cols}×${plan.rows})`, plan.cols === 2 && plan.rows === 2);

// Tabela: streamLen da página fonte i (embedadas viram XObjects com o mesmo conteúdo)
// Identificação: página i contém i+1 retângulos → contar operadores 're' no XObject
const rectsIn = buf => {
  let t; try { t = zlib.inflateSync(Buffer.from(buf)).toString('latin1'); } catch { t = Buffer.from(buf).toString('latin1'); }
  return (t.match(/\bh\s+B\b/g) ?? []).length;   // cada retângulo do pdf-lib = path m/l/h + B
};

const out = await generateCutStackPDF(srcBytes, ws, plan, { cropMarks: false, duplex: true, flipEdge: 'long' });
const doc = await PDFDocument.load(out);
check(`saída: 2 páginas (1 prancha × frente+verso) — obteve ${doc.getPageCount()}`, doc.getPageCount() === 2);

// Para cada face: mapear célula → página fonte pelo streamLen do XObject + posição do cm
const faceMap = async pageIdx => {
  const page = doc.getPage(pageIdx);
  const res = doc.context.lookup(page.node.get(PDFName.of('Resources')));
  const xo = doc.context.lookup(res.get(PDFName.of('XObject')));
  const nameToSrc = new Map();
  for (const [k, ref] of xo.entries()) {
    const obj = doc.context.lookup(ref);
    nameToSrc.set('/' + k.toString().replace(/^\//, ''), rectsIn(obj.contents)); // nº rects = página 1-based
  }
  // content stream: sequência q [cm] /Nome Do Q → associar posição ao nome
  let c = doc.context.lookup(page.node.get(PDFName.of('Contents')));
  let data = c instanceof PDFArray ? Buffer.concat([...Array(c.size())].map((_, i) => Buffer.from(doc.context.lookup(c.get(i)).contents))) : Buffer.from(c.contents);
  let text; try { text = zlib.inflateSync(data).toString('latin1'); } catch { text = data.toString('latin1'); }
  const cells = {};
  // bloco do drawPage: q → PRIMEIRA cm (translação) → … → /EmbeddedPdfPage-N Do
  const re = /q\s+1 0 0 1 ([-\d.]+) ([-\d.]+) cm[\s\S]*?(\/EmbeddedPdfPage-\d+) Do/g;
  let m;
  while ((m = re.exec(text))) {
    const x = +m[1], y = +m[2];
    const col = x < 100 * PT ? 0 : 1;            // meio da folha (200mm) = 100mm
    const row = y > 60 * PT ? 0 : 1;             // meio (120mm) = 60mm; topo = y maior
    cells[`${col},${row}`] = nameToSrc.get(m[3]);
  }
  return cells;
};

const front = await faceMap(0);
const back  = await faceMap(1);
console.log('  frente:', JSON.stringify(front), '| verso:', JSON.stringify(back));

// Esperado (validado na matemática): frente (0,0)=1 (1,0)=3 (0,1)=5 (1,1)=7
check('frente: p1/p3/p5/p7 nas células visuais', front['0,0'] === 1 && front['1,0'] === 3 && front['0,1'] === 5 && front['1,1'] === 7);
// Verso long-edge: (0,0)=4 (1,0)=2 (0,1)=8 (1,1)=6
check('verso espelhado (borda longa): p4/p2/p8/p6', back['0,0'] === 4 && back['1,0'] === 2 && back['0,1'] === 8 && back['1,1'] === 6);
// Casamento físico: célula física (c,r): frente[c,r]+1 === verso[cols-1-c, r]
let casa = true;
for (const [c, r] of [[0,0],[1,0],[0,1],[1,1]])
  if (back[`${1 - c},${r}`] !== front[`${c},${r}`] + 1) casa = false;
check('toda posição física casa frente+verso do mesmo item', casa);

// Só-frente continua igual (não regrediu): 8 págs 2×2 → 2 pranchas
const outF = await generateCutStackPDF(srcBytes, ws, plan, { cropMarks: false, duplex: false });
const docF = await PDFDocument.load(outF);
check(`só-frente: 2 pranchas (obteve ${docF.getPageCount()})`, docF.getPageCount() === 2);

console.log(fail === 0 ? '\n══ CORTE E EMPILHA DUPLEX: OK ══' : `\n══ ${fail} FALHA(S) ══`);
process.exit(fail ? 1 : 0);
