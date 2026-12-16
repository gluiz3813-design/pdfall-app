/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Tarefa de download em SEGUNDO PLANO: aplica as opções escolhidas (curvas,
// CMYK, achatar) fora da janela e fora da thread da tela, e salva o arquivo
// sozinho no fim. A pessoa continua trabalhando enquanto isso.
import { flattenPDF } from './flattenPDF.js';
import { genAsync } from './genAsync.js';
import { downloadPDF } from '../imposition/pdfOutput.js';
import { cmykReportSummary } from './vectorCMYK.js';
import { curvesReportSummary } from './fontsToCurves.js';

/**
 * @param {{ bytes, fileName, flat, flatDPI, flatColor, cmyk, curves }} job
 * @param {(patch: {status?: string, pct?: number}) => void} onUpdate
 * @returns {Promise<string>} nome do arquivo salvo
 */
export async function runDownloadJob(job, onUpdate) {
  const { bytes, fileName, flat, flatDPI, flatColor, cmyk, curves } = job;
  let result = bytes;

  if (flat) {
    onUpdate({ status: 'Rasterizando…', pct: 0 });
    const doc = await window.pdfjsLib.getDocument({ data: bytes.slice(0) }).promise;
    try {
      result = await flattenPDF(bytes, doc, {
        dpi: flatDPI, colorMode: flatColor,
        onProgress: (pct, msg) => onUpdate({ status: msg, pct }),
      });
    } finally { try { doc.destroy(); } catch { /* */ } }
  } else {
    let curvesGlyphs = null;
    if (curves) {
      onUpdate({ status: 'Convertendo fontes em curvas…' });
      const { bytes: conv, report } = await genAsync('convertTextToCurves', result);
      result = conv; curvesGlyphs = report?.glyphsConverted ?? null;
      console.log('[PDFall Curvas]', curvesReportSummary(report));
    }
    if (cmyk) {
      onUpdate({ status: 'Convertendo cores para CMYK…' });
      const { bytes: conv, report } = await genAsync('convertVectorColorsToCMYK', result);
      result = conv;
      console.log('[PDFall CMYK]', cmykReportSummary(report));
    }
    if (curves && !cmyk && curvesGlyphs === 0) {
      throw Object.assign(new Error('As fontes deste arquivo não são suportadas pela conversão em curvas — o texto foi preservado (nada foi apagado). Para vetorizar tudo, use "Achatar / Rasterizar".'), { userFacing: true });
    }
  }

  onUpdate({ status: 'Salvando…', pct: 100 });
  downloadPDF(result, fileName);
  return fileName;
}
