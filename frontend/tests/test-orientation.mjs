// Detecção de orientação VISUAL (dimensões CRUAS + /Rotate).
// Os 4 casos obrigatórios do requisito, mais 180°/270° e quadrado.
// Prova numérica pura — não depende de navegador.

import { visualOrientation } from '../src/imposition/layout.js';

let fail = 0;
const check = (label, got, want) => {
  const ok = got === want;
  console.log(`${ok ? '✓' : '✗ FALHOU'} ${label} → ${got}${ok ? '' : ` (esperado ${want})`}`);
  if (!ok) fail++;
};

// Dimensões de exemplo: retrato = 210×297, paisagem = 297×210
const P = { w: 210, h: 297 };  // dimensões retrato
const L = { w: 297, h: 210 };  // dimensões paisagem

console.log('── Os 4 casos obrigatórios ──');
check('1) dims retrato, rotação 0°',    visualOrientation(P.w, P.h, 0),   'portrait');
check('2) dims paisagem, rotação 0°',   visualOrientation(L.w, L.h, 0),   'landscape');
check('3) dims retrato + rotação 90°  (o caso que quebra hoje)', visualOrientation(P.w, P.h, 90),  'landscape');
check('4) dims paisagem + rotação 90°', visualOrientation(L.w, L.h, 90),  'portrait');

console.log('\n── Extras (robustez) ──');
check('dims retrato + 180°',    visualOrientation(P.w, P.h, 180), 'portrait');
check('dims retrato + 270°',    visualOrientation(P.w, P.h, 270), 'landscape');
check('dims paisagem + 270°',   visualOrientation(L.w, L.h, 270), 'portrait');
check('quadrado + 0° → retrato (padrão)',  visualOrientation(300, 300, 0),  'portrait');
check('quadrado + 90° → retrato (padrão)', visualOrientation(300, 300, 90), 'portrait');
check('rotação negativa -90° = 270°', visualOrientation(P.w, P.h, -90), 'landscape');
check('rotação ruidosa 89.7° ~ 90°',  visualOrientation(P.w, P.h, 89.7), 'landscape');

console.log(fail === 0
  ? '\n══ ORIENTAÇÃO VISUAL: TODOS OS CASOS PASSARAM ══'
  : `\n══ ${fail} CASO(S) COM FALHA ══`);
process.exit(fail ? 1 : 0);
