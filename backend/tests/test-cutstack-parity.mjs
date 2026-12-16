// PARIDADE: a matemática do Corte-e-empilha na Edge Function (backend) é
// IDÊNTICA à validada no frontend (contra o Quite Imposing). Se divergir, a
// fidelidade quebrou — este teste falha.
//
// Roda: node backend/tests/test-cutstack-parity.mjs  (a partir da raiz do repo)

import {
  cutStackPage as backCut,
  cutStackDuplexSource as backDup,
} from '../supabase/functions/_shared/cutStack.mjs';
import {
  cutStackPage as frontCut,
  cutStackDuplexSource as frontDup,
} from '../../frontend/src/imposition/layout.js';

let fail = 0;
const check = (l, c) => { if (!c) { console.log(`✗ FALHOU ${l}`); fail++; } };

let cases = 0;
for (const pageCount of [0, 1, 2, 5, 8, 9, 24, 45, 100]) {
  for (const cols of [1, 2, 3, 4]) {
    for (const rows of [1, 2, 3]) {
      const cellsPerSheet = cols * rows;
      const sheetCountS = Math.ceil(pageCount / cellsPerSheet) || 0;
      // simplex
      for (let s = 0; s < Math.max(1, sheetCountS); s++) {
        for (let cell = 0; cell < cellsPerSheet; cell++) {
          check(`simplex p${pageCount} ${cols}x${rows} s${s} c${cell}`,
            backCut(cell, s, sheetCountS, pageCount) === frontCut(cell, s, sheetCountS, pageCount));
          cases++;
        }
      }
      // duplex
      const itemCount = Math.ceil(pageCount / 2);
      const sheetCountD = Math.ceil(itemCount / cellsPerSheet) || 0;
      for (const flip of ['long', 'short']) {
        for (let s = 0; s < Math.max(1, sheetCountD); s++) {
          for (const side of ['front', 'back']) {
            for (let r = 0; r < rows; r++) {
              for (let c = 0; c < cols; c++) {
                check(`duplex p${pageCount} ${cols}x${rows} ${flip} s${s} ${side} ${c},${r}`,
                  backDup(c, r, s, sheetCountD, cols, rows, pageCount, side, flip) ===
                  frontDup(c, r, s, sheetCountD, cols, rows, pageCount, side, flip));
                cases++;
              }
            }
          }
        }
      }
    }
  }
}

console.log(fail === 0
  ? `\n══ PARIDADE CORTE-E-EMPILHA (backend == frontend): ${cases} casos OK ══`
  : `\n══ ${fail} DIVERGÊNCIA(S) — a fidelidade quebrou ══`);
process.exit(fail ? 1 : 0);
