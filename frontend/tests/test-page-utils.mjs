// Funções no estilo Quite Imposing adicionadas no check-up de 2026-10-28:
// livreto em CADERNOS (lombada quadrada), páginas em branco no composePdf,
// juntar pares em página dupla e numerar páginas.
// Uso: node tests/test-page-utils.mjs
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import path from 'path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(__dirname, '..', 'package.json'));
const PDFLib = require('pdf-lib');
globalThis.window = { PDFLib, requestAnimationFrame: cb => setTimeout(cb, 0) };

const { calcBookletSpreads, calcBookletSignatures } = await import('../src/imposition/layout.js');
const { composePdf, partsFromState } = await import('../src/utils/docOps.js');
const { joinPagePairs, numberPages, pageLabel, applyMasks } = await import('../src/utils/pageUtils.js');
const { PDFDocument } = PDFLib;
const PT = 72 / 25.4;
let fail = 0;
const check = (l, c) => { console.log(`${c ? '✓' : '✗ FALHOU'} ${l}`); if (!c) fail++; };
const near = (a, b, e = 0.3) => Math.abs(a - b) <= e;
const pairs = b => b.spreads.map(s => `${s.left}/${s.right}`).join(' ');

console.log('── Livreto em cadernos (lombada quadrada)');
for (const n of [1, 4, 7, 8, 13, 16]) {
  const a = calcBookletSpreads(n), b = calcBookletSignatures(n, 16, 'mult4');
  check(`${n} págs num caderno só = grampo (${pairs(a)})`, pairs(a) === pairs(b) && a.sheetCount === b.sheetCount);
}
const s32 = calcBookletSignatures(32, 16);
check('32 págs / cadernos de 16 → 2 cadernos, 8 folhas', s32.signatures.length === 2 && s32.sheetCount === 8);
check('caderno 1 começa 16/1 e 2/15', pairs({ spreads: s32.spreads.slice(0, 2) }) === '16/1 2/15');
check('caderno 2 começa 32/17 e 18/31', pairs({ spreads: s32.spreads.slice(8, 10) }) === '32/17 18/31');
const used = s32.spreads.flatMap(s => [s.left, s.right]).filter(Boolean).sort((x, y) => x - y);
check('cada página aparece exatamente uma vez', used.length === 32 && used.every((p, i) => p === i + 1));
check('creep recomeça em cada caderno', s32.spreads[0].creepT === 0 && s32.spreads[8].creepT === 0 && s32.spreads[6].creepT === 1);
const s20f = calcBookletSignatures(20, 16, 'full'), s20m = calcBookletSignatures(20, 16, 'mult4');
check('20 págs, último completo → 12 brancas', s20f.blanks === 12 && s20f.padded === 32);
check('20 págs, só múltiplo de 4 → 0 brancas, 2º caderno de 4', s20m.blanks === 0 && s20m.signatures[1].size === 4);
const s18 = calcBookletSignatures(18, 8, 'mult4');
check('18 págs / cadernos de 8 → 8+8+4 com 2 brancas', s18.signatures.map(x => x.size).join('+') === '8+8+4' && s18.blanks === 2);

// Fonte: 5 páginas A5 com TrimBox de 3 mm de sangria.
const src = await PDFDocument.create();
for (let i = 0; i < 5; i++) {
  const p = src.addPage([154 * PT, 216 * PT]);
  p.setTrimBox(3 * PT, 3 * PT, 148 * PT, 210 * PT);
}
for (const p of src.getPages()) p.drawText("x", { x: 50, y: 50, size: 10 });
const srcBytes = await src.save({ useObjectStreams: false });
// Fonte com uma página em branco no meio (caso real: inserir brancas e depois juntar).
const withEmpty = await PDFDocument.create();
withEmpty.addPage([154 * PT, 216 * PT]); withEmpty.addPage([154 * PT, 216 * PT]).drawText("y", { x: 9, y: 9 });
const emptyBytes = await withEmpty.save();

console.log('── Páginas em branco (composePdf)');
const state = { pages: 5 };
const parts = partsFromState(state);
parts.splice(2, 0, { blank: true, w: 100, h: 200 });
const withBlank = await PDFDocument.load(await composePdf(parts, { self: srcBytes }));
check('6 páginas após inserir 1 branca', withBlank.getPageCount() === 6);
const bp = withBlank.getPage(2).getMediaBox();
check('branca na posição 3 com o tamanho pedido', near(bp.width, 100) && near(bp.height, 200));
check('página seguinte continua sendo A5 com sangria', near(withBlank.getPage(3).getWidth(), 154 * PT));

console.log('── Juntar pares em página dupla');
const joined = await PDFDocument.load(await joinPagePairs(srcBytes));
check('5 págs → 3 (1-2, 3-4, 5)', joined.getPageCount() === 3);
const j0 = joined.getPage(0);
check('dupla tem 2 × largura', near(j0.getWidth(), 308 * PT) && near(j0.getHeight(), 216 * PT));
const t0 = j0.getTrimBox();
check('TrimBox da dupla = união dos cortes (3 mm até 305 mm)', near(t0.x, 3 * PT) && near(t0.x + t0.width, 305 * PT) && near(t0.height, 210 * PT));
check('sobra sozinha no fim mantém o tamanho', near(joined.getPage(2).getWidth(), 154 * PT));
const cover = await PDFDocument.load(await joinPagePairs(srcBytes, { coverAlone: true }));
check('capa sozinha: 1 | 2-3 | 4-5', cover.getPageCount() === 3 && near(cover.getPage(0).getWidth(), 154 * PT) && near(cover.getPage(2).getWidth(), 308 * PT));

check('juntar com página em branco não quebra', (await PDFDocument.load(await joinPagePairs(emptyBytes))).getPageCount() === 1);

console.log('── Numerar páginas');
check('zeros à esquerda: 0098 → 0100', pageLabel(100, { start: '0098' }) === '0100');
check('prefixo e sufixo', pageLabel(7, { start: '1', prefix: 'Pág. ', suffix: ' de 8' }) === 'Pág. 7 de 8');
check('só texto', pageLabel(3, { prefix: 'Rascunho', noNumber: true }) === 'Rascunho');
const numbered = await PDFDocument.load(await numberPages(srcBytes, { start: '1', which: 'odd' }));
const content = i => {
  const c = numbered.getPage(i).node.Contents();
  const arr = c instanceof PDFLib.PDFArray ? c.asArray() : [c];
  return arr.map(r => {
    const s = numbered.context.lookup(r);
    return Buffer.from(PDFLib.decodePDFRawStream ? PDFLib.decodePDFRawStream(s).decode() : s.contents).toString('latin1');
  }).join('\n');
};
check('número 1 desenhado na pág. 1 (ímpar)', /<31>\s*Tj|\(1\)\s*Tj/.test(content(0)));
check('pág. 2 (par) sem número quando só ímpares', !/<32>\s*Tj|\(2\)\s*Tj/.test(content(1)));
check('pág. 3 recebe o número 3 (a contagem segue nas puladas)', /<33>\s*Tj|\(3\)\s*Tj/.test(content(2)));

// Como no app: fonte TTF embutida em subconjunto (passa em preflight).
const fs = await import('fs');
const fontkit = require('@pdf-lib/fontkit');
const fontBytes = fs.readFileSync(path.join(__dirname, '..', 'public', 'vendor', 'fonts', 'LiberationSans-Regular.ttf'));
const embedded = await numberPages(srcBytes, { start: '0098', prefix: 'Pág. ', fontkit, fontBytes });
const embStr = Buffer.from(embedded).toString('latin1');
check('fonte embutida no arquivo (FontFile2 presente)', /\/FontFile2/.test(embStr));
const helv = s => (s.match(/\/BaseFont\s*\/Helvetica\b/g) ?? []).length;
check('numeração não acrescenta Helvetica não embutida', helv(embStr) === helv(Buffer.from(srcBytes).toString('latin1')));

console.log('── Máscara branca');
const masked = await PDFDocument.load(await applyMasks(srcBytes, [{ x: 10, y: 10, w: 50, h: 20 }], { which: 'even' }));
const ops = i => {
  const c = masked.getPage(i).node.Contents();
  const arr = c instanceof PDFLib.PDFArray ? c.asArray() : [c];
  return arr.map(r => {
    const st = masked.context.lookup(r);
    try { return Buffer.from(PDFLib.decodePDFRawStream(st).decode()).toString('latin1'); }
    catch { return Buffer.from(st.contents).toString('latin1'); }
  }).join('\n');
};
// pdf-lib desenha o retângulo como caminho deslocado: cm até (10,10), lados 50 × 20.
const hasWhiteRect = t => /0 0 0 0 k[\s\S]*?1 0 0 1 10 10 cm[\s\S]*?50 20 l[\s\S]*?\bf\b/.test(t);
check('pág. 2 (par) recebe o retângulo branco CMYK no lugar pedido', hasWhiteRect(ops(1)));
check('pág. 1 (ímpar) sem máscara', !hasWhiteRect(ops(0)));
check('mesmo nº de páginas', masked.getPageCount() === 5);

console.log(fail === 0 ? '\n══ UTILIDADES DE PÁGINA: OK ══' : `\n══ ${fail} FALHA(S) ══`);
process.exit(fail ? 1 : 0);
