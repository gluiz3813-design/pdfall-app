// Encaixe simples (gang) de blocos de tamanhos diferentes: quebra de linha,
// nova folha, bloco grande demais. Matemática pura — sem navegador.

import { packGang } from '../src/imposition/layout.js';

let fail = 0;
const check = (l, c) => { console.log(`${c ? '✓' : '✗ FALHOU'} ${l}`); if (!c) fail++; };
const near = (a, b, t = 0.01) => Math.abs(a - b) <= t;

// Folha útil 100×100, sem gap
// Blocos: 3× (40×30) e 1× (60×50)
const blocks = [
  { w: 40, h: 30 }, // A
  { w: 40, h: 30 }, // B
  { w: 40, h: 30 }, // C  → não cabe na 1ª linha (40+40+40=120 > 100) → quebra
  { w: 60, h: 50 }, // D
];
const p = packGang(blocks, 100, 100, 0);

check('4 blocos posicionados', p.length === 4);
check('A na folha 0, canto sup-esq (y = 100-30=70)', p[0].sheet === 0 && near(p[0].x, 0) && near(p[0].y, 70));
check('B ao lado de A (x=40, mesma linha)', p[1].sheet === 0 && near(p[1].x, 40) && near(p[1].y, 70));
check('C quebra p/ 2ª linha (x=0, y=100-30-30=40)', p[2].sheet === 0 && near(p[2].x, 0) && near(p[2].y, 40));
check('D cabe abaixo? linha atual top=30, +50=80<=100 → mesma folha', p[3].sheet === 0);

// Nova folha por altura: folha útil 50×50, dois blocos 50×40 (empilhar não cabe)
const q = packGang([{ w: 50, h: 40 }, { w: 50, h: 40 }], 50, 50, 0);
check('1º bloco folha 0', q[0].sheet === 0 && near(q[0].y, 10)); // 50-40
check('2º bloco vai p/ folha 1 (não cabe a 2ª linha: 40+40>50)', q[1].sheet === 1 && near(q[1].y, 10));

// Gap entre blocos
const g = packGang([{ w: 20, h: 20 }, { w: 20, h: 20 }], 100, 100, 5);
check('gap: 2º bloco em x = 20+5 = 25', near(g[1].x, 25));

// Bloco maior que a folha → overflow, folha própria
const big = packGang([{ w: 20, h: 20 }, { w: 200, h: 20 }, { w: 20, h: 20 }], 100, 100, 0);
check('bloco gigante marcado overflow', big[1].overflow === true);
check('bloco gigante em folha própria', big[1].sheet === 1);
check('bloco após o gigante em nova folha', big[2].sheet === 2 && big[2].overflow === false);

console.log(fail === 0
  ? '\n══ ENCAIXE GANG (tamanhos mistos): TODOS PASSARAM ══'
  : `\n══ ${fail} FALHA(S) ══`);
process.exit(fail ? 1 : 0);
