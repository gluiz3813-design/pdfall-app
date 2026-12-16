// PARIDADE Fase 2: Imposição, Step & Repeat e Booklet na Edge Function (backend)
// são IDÊNTICAS às validadas no frontend (contra o Quite Imposing). Compara a
// saída completa (JSON) sobre muitas combinações. Se divergir, a fidelidade
// quebrou — este teste falha.
//
// Roda: node backend/tests/test-layout-parity.mjs  (a partir da raiz do repo)

import * as B from '../supabase/functions/_shared/layoutCore.mjs';
import * as F from '../../frontend/src/imposition/layout.js';

let fail = 0, cases = 0;
const eq = (label, a, b) => {
  cases++;
  const sa = JSON.stringify(a), sb = JSON.stringify(b);
  if (sa !== sb) { fail++; console.log(`✗ FALHOU ${label}\n   back=${sa}\n   front=${sb}`); }
};

// ── Booklet ────────────────────────────────────────────────────────────────
for (let n = 0; n <= 50; n++) {
  eq(`booklet spreads n=${n}`, B.calcBookletSpreads(n), F.calcBookletSpreads(n));
}
for (const sizes of [
  [{ w: 210, h: 297 }],
  [{ w: 297, h: 210 }, { w: 297, h: 317.48 }],
  [{ w: 148, h: 210 }, { w: 100, h: 200 }, { w: 210, h: 297 }],
]) {
  for (const margin of [0, 10, 15]) {
    eq(`booklet autoSheet ${JSON.stringify(sizes)} m=${margin}`,
      B.calcBookletAutoSheet(sizes, margin), F.calcBookletAutoSheet(sizes, margin));
  }
}

// ── wsStates de teste (media mm + boxes = margens mm) ────────────────────────
const wsStates = [
  { media: { w: 100, h: 70 }, boxes: { trim: { left: 3, right: 3, top: 3, bot: 3 }, bleed: { left: 0, right: 0, top: 0, bot: 0 } } },
  { media: { w: 90,  h: 50 }, boxes: { trim: { left: 0, right: 0, top: 0, bot: 0 }, bleed: { left: 0, right: 0, top: 0, bot: 0 } } },
  { media: { w: 216, h: 154 }, boxes: { trim: { left: 8, right: 8, top: 8, bot: 8 }, bleed: { left: 5, right: 5, top: 5, bot: 5 } } },
  { media: { w: 148, h: 210 }, boxes: { trim: { left: 3, right: 3, top: 3, bot: 3 }, bleed: { left: 0, right: 0, top: 0, bot: 0 } } },
];
const sheets = [{ w: 320, h: 450 }, { w: 210, h: 297 }, { w: 470, h: 660 }];

// ── Imposição ────────────────────────────────────────────────────────────────
for (const ws of wsStates) {
  for (const sheet of sheets) {
    for (const orientation of ['best', 'tall', 'wide']) {
      for (const gap of [0, 5]) {
        for (const margin of [0, 7]) {
          for (const [cols, rows] of [[0, 0], [2, 2], [3, 0]]) {
            const opts = { sheet, orientation, cols, rows, gap, margin };
            eq(`impose ${sheet.w}x${sheet.h} ${orientation} g${gap} m${margin} ${cols}x${rows}`,
              B.calcImpositionPlan(ws, opts), F.calcImpositionPlan(ws, opts));
          }
        }
      }
    }
  }
}

// ── Step & Repeat ────────────────────────────────────────────────────────────
for (const ws of wsStates) {
  // modo auto
  for (const sheet of sheets) {
    for (const landscape of [false, true]) {
      for (const rotationMode of ['auto', '0', '90']) {
        for (const gap of [0, 5]) {
          for (const margin of [0, 7]) {
            const opts = { mode: 'auto', sheet, landscape, rotationMode, gap, margin };
            eq(`sr auto ${sheet.w}x${sheet.h} L${landscape} r${rotationMode} g${gap} m${margin}`,
              B.calcStepRepeatPlan(ws, opts), F.calcStepRepeatPlan(ws, opts));
          }
        }
      }
    }
  }
  // modo manual
  for (const [cols, rows] of [[2, 3], [4, 1], [1, 5]]) {
    for (const gapH of [0, 4]) {
      for (const gapV of [0, 6]) {
        const opts = { mode: 'manual', cols, rows, gapH, gapV, margin: 7 };
        eq(`sr manual ${cols}x${rows} gH${gapH} gV${gapV}`,
          B.calcStepRepeatPlan(ws, opts), F.calcStepRepeatPlan(ws, opts));
      }
    }
  }
}

console.log(fail === 0
  ? `\n══ PARIDADE LAYOUT (backend == frontend): ${cases} casos OK ══`
  : `\n══ ${fail}/${cases} DIVERGÊNCIA(S) — a fidelidade quebrou ══`);
process.exit(fail ? 1 : 0);
