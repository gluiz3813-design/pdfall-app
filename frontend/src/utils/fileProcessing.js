/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Pipeline de arquivo (análise, limpeza de marcas, combinação, organização de
// páginas). Carregado SOB DEMANDA na primeira vez que um arquivo é aberto —
// fora do bundle inicial, para a landing abrir leve e sem travar.
export { analyzePDF } from '../analyzer/index.js';
export { analyzeImage } from '../analyzer/analyzeImage.js';
export { cleanPDFMarksAfterRip } from './cleanPDFMarks.js';
export { fileToItem, combineItems } from './combineFiles.js';
export { composePdfAsync as composePdf, partsFromState, refreshDocState, disposeLater } from './docOps.js';
export { applyRotationsToPDF, reorderPages } from '../imposition/pageOps.js';
