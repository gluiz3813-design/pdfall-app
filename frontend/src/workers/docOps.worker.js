/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Worker de organização de páginas: monta o PDF novo (ordem, giros, exclusão,
// páginas de outra aba) FORA da thread da tela. Mesmo código do docOps.
import * as PDFLib from 'pdf-lib';
import { composePdf, composedInfoFor, inspectPdf, repairPdf } from '../utils/docOps.js';
import { pdfPreflight } from '../utils/pdfPreflight.js';

globalThis.window = globalThis.window || globalThis;
globalThis.window.PDFLib = PDFLib;

self.onmessage = async ({ data }) => {
  const { id, parts, sources } = data;
  if (data.type === 'inspect') {
    try { self.postMessage({ id, result: await inspectPdf(data.bytes) }); }
    catch (e) { self.postMessage({ id, error: e?.message ?? String(e) }); }
    return;
  }
  if (data.type === 'repair') {
    try { const out = await repairPdf(data.bytes); self.postMessage({ id, result: out }, [out.buffer]); }
    catch (e) { self.postMessage({ id, error: e?.message ?? String(e) }); }
    return;
  }
  if (data.type === 'preflight') {
    try { self.postMessage({ id, result: await pdfPreflight(data.bytes) }); }
    catch (e) { self.postMessage({ id, error: e?.message ?? String(e) }); }
    return;
  }
  try {
    const bytes = await composePdf(parts, sources);
    const info = composedInfoFor(bytes);
    self.postMessage({ id, bytes, info }, [bytes.buffer]);
  } catch (e) {
    self.postMessage({ id, error: e?.message ?? String(e) });
  }
};
