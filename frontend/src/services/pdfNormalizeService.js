/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Normalização de PDF via qpdf (Apache-2.0) em Web Worker — sem travar a UI.
//
// Substitui o antigo ghostscriptService.js:
//   • Ghostscript (AGPL, 16 MB, baixado de CDN externo)  →  qpdf (Apache-2.0,
//     1,3 MB, auto-hospedado em /vendor/qpdf/). Zero dependência de rede.
//   • A conversão vetorial CMYK deixou de usar Ghostscript — ver
//     src/utils/vectorCMYK.js (código próprio PDFall).
//
// A API é a mesma do serviço anterior: normalizePDF(bytes, onStatus) → bytes.
// O worker é resolvido SOB DEMANDA (import estático de '?worker' quebra fora
// do bundler — testes em Node) e o wasm (~1,3 MB) só carrega no primeiro uso.

let _worker  = null;
let _pending = new Map();
let _msgId   = 0;

async function getWorker() {
  if (_worker) return _worker;

  const { default: QpdfWorker } = await import('../workers/qpdf.worker.js?worker');
  _worker = new QpdfWorker();

  _worker.onmessage = ({ data }) => {
    const { id, type, msg, bytes, message } = data;
    const p = _pending.get(id);
    if (!p) return;

    if (type === 'status') {
      p.onStatus?.(msg);
    } else if (type === 'result') {
      _pending.delete(id);
      p.resolve(new Uint8Array(bytes));
    } else if (type === 'error') {
      _pending.delete(id);
      p.reject(new Error(message));
    }
  };

  _worker.onerror = e => {
    for (const [id, p] of _pending) {
      p.reject(new Error('Erro no normalizador: ' + (e.message ?? e)));
      _pending.delete(id);
    }
  };

  return _worker;
}

function run(pdfBytes, extraArgs, onStatus) {
  return new Promise((resolve, reject) => {
    const id   = ++_msgId;
    const copy = new Uint8Array(pdfBytes instanceof Uint8Array ? pdfBytes : new Uint8Array(pdfBytes));

    _pending.set(id, { resolve, reject, onStatus });
    getWorker()
      .then(w => w.postMessage({ id, pdfBytes: copy, args: extraArgs }, [copy.buffer]))
      .catch(err => { _pending.delete(id); reject(err); });
  });
}

/**
 * Re-salva o PDF em PDF 1.4 clássico (sem ObjStm/xref-stream, streams Flate),
 * corrigindo estruturas incompatíveis com o pdf-lib. Não altera conteúdo
 * visual nem caixas de página (MediaBox/TrimBox/BleedBox são PRESERVADAS —
 * diferente do Ghostscript, que as descartava).
 */
export const normalizePDF = (bytes, onStatus) => run(bytes, [], onStatus);
