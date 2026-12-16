/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Matemática PURA do Corte-e-empilha. Roda igual em Deno (Edge Function) e Node
// (teste de paridade). SEM dependências, SEM APIs de plataforma.
//
// Portado VERBATIM de frontend/src/imposition/layout.js — a MESMA matemática
// validada contra o Quite Imposing. NÃO alterar a lógica: um teste de paridade
// (backend/tests/test-cutstack-parity.mjs) garante que continua idêntica ao
// frontend. Se divergir, a fidelidade quebrou.

/**
 * Célula (ordem visual) + folha → página do documento (1-based; 0 = branca).
 */
export function cutStackPage(cellIdx, sheetIdx, sheetCount, pageCount) {
  const p = cellIdx * sheetCount + sheetIdx + 1;
  return p <= pageCount ? p : 0;
}

/**
 * Corte-e-empilha FRENTE E VERSO (documento com páginas alternadas 1F,1V,2F,2V…).
 * Devolve a página fonte (1-based) para a célula, ou 0 = branca.
 */
export function cutStackDuplexSource(colVisual, rowVisual, sheetIdx, sheetCount, cols, rows, pageCount, side, flipEdge = 'long') {
  const itemCount = Math.ceil(pageCount / 2);
  let col = colVisual, row = rowVisual;
  if (side === 'back') {
    if (flipEdge === 'long') col = cols - 1 - colVisual;   // espelha colunas
    else                     row = rows - 1 - rowVisual;   // espelha linhas
  }
  const cellIdx = row * cols + col;
  const item = cellIdx * sheetCount + sheetIdx;
  if (item >= itemCount) return 0;
  const page = side === 'front' ? item * 2 + 1 : item * 2 + 2;
  return page <= pageCount ? page : 0;
}

/**
 * Plano completo de Corte-e-empilha — a resposta da Edge Function.
 * Recebe só NÚMEROS (grade + total de páginas). O arquivo do usuário nunca sobe.
 *
 * @param {{cols,rows,pageCount,duplex?,flipEdge?}} params
 * @returns plano com sheets[] → cada folha lista as páginas por célula (ordem visual)
 */
export function computeCutStackPlan(params = {}) {
  const cols      = Math.max(1, Math.trunc(params.cols) || 0);
  const rows      = Math.max(1, Math.trunc(params.rows) || 0);
  const pageCount = Math.max(0, Math.trunc(params.pageCount) || 0);
  const duplex    = !!params.duplex;
  const flipEdge  = params.flipEdge === 'short' ? 'short' : 'long';
  const cellsPerSheet = cols * rows;

  if (!duplex) {
    const sheetCount = cellsPerSheet > 0 ? Math.ceil(pageCount / cellsPerSheet) : 0;
    const sheets = [];
    for (let s = 0; s < sheetCount; s++) {
      const cells = [];
      for (let cell = 0; cell < cellsPerSheet; cell++) {
        cells.push(cutStackPage(cell, s, sheetCount, pageCount));
      }
      sheets.push({ index: s, cells });
    }
    return { mode: 'simplex', cols, rows, pageCount, sheetCount, cellsPerSheet, sheets };
  }

  const itemCount  = Math.ceil(pageCount / 2);
  const sheetCount = cellsPerSheet > 0 ? Math.ceil(itemCount / cellsPerSheet) : 0;
  const sheets = [];
  for (let s = 0; s < sheetCount; s++) {
    for (const side of ['front', 'back']) {
      const cells = [];
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          cells.push(cutStackDuplexSource(c, r, s, sheetCount, cols, rows, pageCount, side, flipEdge));
        }
      }
      sheets.push({ index: s, side, cells });
    }
  }
  return { mode: 'duplex', cols, rows, pageCount, sheetCount, cellsPerSheet, flipEdge, sheets };
}
