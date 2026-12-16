/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Worker das GERAÇÕES (imposição, step & repeat, booklet, corte e empilha,
// encaixe, aplicar corte, marcas). Roda exatamente os mesmos geradores do
// pdfOutput.js — mesmo resultado, validado contra o Quite Imposing — só que
// fora da thread da tela.
import * as PDFLib from 'pdf-lib';

globalThis.window = globalThis.window || globalThis;
globalThis.window.PDFLib = PDFLib;

const ALLOWED = new Set([
  'generateImpositionPDF', 'generateScaledImpositionPDF', 'generateGangImpositionPDF',
  'generateStepRepeatPDF', 'generateBookletPDF', 'generateCutStackPDF',
  'generateCroppedPDF', 'addCropMarks', 'setFullPageTrim', 'generateResizedPDF',
]);

let mod = null;
// Conversores do download (CMYK vetorial e fontes em curvas) — devolvem { bytes, report }.
const EXTRA = {
  convertVectorColorsToCMYK: () => import('../utils/vectorCMYK.js'),
  convertTextToCurves:       () => import('../utils/fontsToCurves.js'),
};
self.onmessage = async ({ data }) => {
  const { id, name, args } = data;
  try {
    let out;
    if (EXTRA[name]) {
      const m = await EXTRA[name]();
      out = await m[name](...args);
    } else {
      if (!ALLOWED.has(name)) throw new Error(`gerador desconhecido: ${name}`);
      mod ??= await import('../imposition/pdfOutput.js');
      out = await mod[name](...args);
    }
    if (out instanceof Uint8Array || out instanceof ArrayBuffer) {
      const bytes = out instanceof Uint8Array ? out : new Uint8Array(out);
      self.postMessage({ id, bytes }, [bytes.buffer]);
    } else {
      const bytes = out?.bytes instanceof Uint8Array ? out.bytes : (out?.bytes ? new Uint8Array(out.bytes) : null);
      self.postMessage({ id, result: { ...out, bytes } }, bytes ? [bytes.buffer] : []);
    }
  } catch (e) {
    self.postMessage({ id, error: e?.message ?? String(e) });
  }
};
