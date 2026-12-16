/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Operações leves de página (girar / reordenar) usadas no fluxo de UPLOAD, antes
// de qualquer ferramenta. Ficam SEPARADAS do pdfOutput.js (o motor de imposição,
// pesado) de propósito: o App precisa destas duas no carregamento inicial, e não
// deve arrastar todo o motor — imposição/sangria/normalização — para o bundle
// principal. Usam só o window.PDFLib (auto-hospedado via CDN).

// Aplica as rotações escolhidas pelo usuário (mapa página→graus) sobre o PDF.
export async function applyRotationsToPDF(bytes, pageRotations) {
  const { PDFDocument, degrees } = window.PDFLib;
  const doc   = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const count = doc.getPageCount();

  for (const [pgStr, userRot] of Object.entries(pageRotations ?? {})) {
    if (!userRot) continue;
    const pg = parseInt(pgStr);
    if (pg < 1 || pg > count) continue;
    const page    = doc.getPage(pg - 1);
    const current = page.getRotation()?.angle ?? 0;
    page.setRotation(degrees((current + userRot) % 360));
  }
  return doc.save();
}

// Cria um novo PDF com as páginas na ordem indicada (array 1-based).
export async function reorderPages(bytes, pageOrder) {
  const { PDFDocument } = window.PDFLib;
  const srcDoc = await PDFDocument.load(bytes);
  const outDoc = await PDFDocument.create();
  const copied = await outDoc.copyPages(srcDoc, pageOrder.map(p => p - 1));
  copied.forEach(p => outDoc.addPage(p));
  return outDoc.save();
}
