// Matemática de layout — roda offline, sem dependências externas.
// Uso: node tests/test-math.mjs
import { calcStepRepeatPlan, calcBookletSpreads, cutStackPage } from '../src/imposition/layout.js';

globalThis.localStorage ??= { getItem: () => null, setItem: () => {} };

const fmt = n => +n.toFixed(2);
let fail = 0;
const check = (label, cond) => { console.log(`${cond ? '✓' : '✗ FALHOU'} ${label}`); if (!cond) fail++; };

// Cartão 90×50 com sangria 5 → media 100×60, trim margens 5
const ws = {
  media: { w: 100, h: 60 },
  boxes: { trim: { left: 5, right: 5, top: 5, bot: 5 }, bleed: { left: 0, right: 0, top: 0, bot: 0 } },
};

console.log('── Step & Repeat: grade, sangria compartilhada, gap');
let p = calcStepRepeatPlan(ws, { mode: 'auto', sheet: { w: 320, h: 450 }, landscape: false, rotationMode: '0', gap: 5, margin: 7 });
check(`grade 3×8=24 (obteve ${p.cols}×${p.rows})`, p.cols === 3 && p.rows === 8 && p.count === 24);
const p0 = p.positions[0], p1 = p.positions[1];
check(`canto: sangria cheia E/B (5/5), dividida D (2.5)`, p0.bleedL === 5 && p0.bleedB === 5 && p0.bleedR === 2.5);
check(`vizinha central: 2.5/2.5`, p1.bleedL === 2.5 && p1.bleedR === 2.5);
check(`gap desloca posições (Δx=95)`, fmt(p1.trimX - p0.trimX) === 95);
check(`corte interno no centro do gap`, fmt(p.cutX[1]) === fmt(p0.trimX + 92.5));

console.log('── Step & Repeat: rotação 90° remapeia sangria');
const wsA = { media: { w: 100, h: 60 }, boxes: { trim: { left: 2, right: 8, top: 4, bot: 6 }, bleed: { left: 0, right: 0, top: 0, bot: 0 } } };
p = calcStepRepeatPlan(wsA, { mode: 'auto', sheet: { w: 320, h: 450 }, rotationMode: '90', gap: 20, margin: 7 });
check(`arte efetiva 50×90`, p.artW === 50 && p.artH === 90);
check(`bld L'=T(4) B'=L(2) R'=B(6) T'=R(8)`, p.bld.left === 4 && p.bld.bot === 2 && p.bld.right === 6 && p.bld.top === 8);

console.log('── Step & Repeat: manual com gaps distintos');
p = calcStepRepeatPlan(ws, { mode: 'manual', cols: 2, rows: 3, gapH: 10, gapV: 4, margin: 7 });
check(`folha 204×172`, p.sheetW === 204 && p.sheetH === 172);
check(`count 6`, p.count === 6);
check(`sangria interna H=min(5,5)=5, V=min(5,2)=2`, p.positions[0].bleedR === 5 && p.positions[0].bleedT === 2);

console.log('── Booklet: saddle-stitch');
let b = calcBookletSpreads(8);
const sig = b.spreads.map(s => `${s.side[0].toUpperCase()}:${s.left}|${s.right}`).join(' ');
check(`8 págs → F:8|1 B:2|7 F:6|3 B:4|5`, sig === 'F:8|1 B:2|7 F:6|3 B:4|5');
check(`sem brancas, 2 folhas`, b.blanks === 0 && b.sheetCount === 2);
b = calcBookletSpreads(6);
check(`6 págs → 2 brancas, padded 8`, b.blanks === 2 && b.padded === 8);
check(`brancas viram 0: F:0|1 B:2|0 …`, b.spreads[0].left === 0 && b.spreads[1].right === 0);
b = calcBookletSpreads(16);
check(`16 págs: F:16|1 … B:8|9`, b.spreads[0].left === 16 && b.spreads[7].left === 8 && b.spreads[7].right === 9);
b = calcBookletSpreads(45);
check(`45 págs → padded 48, 3 brancas, 24 spreads`, b.padded === 48 && b.blanks === 3 && b.spreads.length === 24);

console.log('── Corte e empilha: mapeamento de pilha');
check(`8 págs 2×2: célula0=[1,2] célula1=[3,4] célula3=[7,8]`,
  cutStackPage(0,0,2,8)===1 && cutStackPage(0,1,2,8)===2 && cutStackPage(1,0,2,8)===3 && cutStackPage(3,1,2,8)===8);
check(`além do total → 0 (branca)`, cutStackPage(3,1,2,7) === 0);


// ── Corte e empilha DUPLEX (adicionado após a suíte original) ──
{
  const { cutStackDuplexSource } = await import('../src/imposition/layout.js');
  let f2 = 0;
  const chk = (l, c) => { console.log(`${c ? '✓' : '✗ FALHOU'} ${l}`); if (!c) f2++; };
  console.log('── Corte e empilha F/V (duplex)');

  // 8 págs = 4 itens, grade 2×2, 1 prancha. Frente: itens 0..3 → págs 1,3,5,7
  chk('frente: célula (0,0)→p1, (1,0)→p3, (0,1)→p5, (1,1)→p7',
    cutStackDuplexSource(0,0,0,1,2,2,8,'front') === 1 &&
    cutStackDuplexSource(1,0,0,1,2,2,8,'front') === 3 &&
    cutStackDuplexSource(0,1,0,1,2,2,8,'front') === 5 &&
    cutStackDuplexSource(1,1,0,1,2,2,8,'front') === 7);

  // Verso borda longa: colunas espelhadas → visual (0,0) do verso = física (1,0) = verso do item1 = p4
  chk('verso long: (0,0)→p4, (1,0)→p2, (0,1)→p8, (1,1)→p6',
    cutStackDuplexSource(0,0,0,1,2,2,8,'back','long') === 4 &&
    cutStackDuplexSource(1,0,0,1,2,2,8,'back','long') === 2 &&
    cutStackDuplexSource(0,1,0,1,2,2,8,'back','long') === 8 &&
    cutStackDuplexSource(1,1,0,1,2,2,8,'back','long') === 6);

  // Verso borda curta: linhas espelhadas → visual (0,0) do verso = física (0,1) = verso do item2 = p6
  chk('verso short: (0,0)→p6, (0,1)→p2',
    cutStackDuplexSource(0,0,0,1,2,2,8,'back','short') === 6 &&
    cutStackDuplexSource(0,1,0,1,2,2,8,'back','short') === 2);

  // CASAMENTO físico: em toda posição física, verso = frente+1 (mesmo item)
  let casa = true;
  for (let r = 0; r < 2; r++) for (let c = 0; c < 2; c++) {
    const frente = cutStackDuplexSource(c, r, 0, 1, 2, 2, 8, 'front');
    const versoNaMesmaFisica = cutStackDuplexSource(2-1-c, r, 0, 1, 2, 2, 8, 'back', 'long');
    if (versoNaMesmaFisica !== frente + 1) casa = false;
  }
  chk('viragem longa: toda posição física casa frente+verso do MESMO item', casa);

  // 16 págs = 8 itens, 2 pranchas: pilha da posição 0 = itens 0,1 → frentes p1,p3
  chk('2 pranchas: posição 0 recebe p1 (prancha 1) e p3 (prancha 2)',
    cutStackDuplexSource(0,0,0,2,2,2,16,'front') === 1 &&
    cutStackDuplexSource(0,0,1,2,2,2,16,'front') === 3);

  // Documento ímpar (7 págs = 4 itens, último sem verso): verso do item3 → 0 (branca)
  chk('doc ímpar: verso inexistente vira branca',
    cutStackDuplexSource(1,1,0,1,2,2,7,'front') === 7 &&
    cutStackDuplexSource(0,1,0,1,2,2,7,'back','long') === 0);

  fail += f2;
}

console.log(fail === 0 ? '\n══ MATEMÁTICA: TODOS PASSARAM ══' : `\n══ ${fail} FALHA(S) ══`);
process.exit(fail ? 1 : 0);
