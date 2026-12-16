/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Carrega as bibliotecas de PDF (pdf-lib + pdf.js, auto-hospedadas em /vendor/)
// SOB DEMANDA. Antes eram <script> bloqueantes no <head>: ~845 KB processados
// antes de a landing aparecer. Continuam expostas como window.PDFLib /
// window.pdfjsLib (o resto do código não muda); quem for usar faz
// `await ensurePdfLibs()` antes.
let _promise = null;

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src; s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`Falha ao carregar ${src}`));
    document.head.appendChild(s);
  });
}

export function ensurePdfLibs() {
  if (window.PDFLib && window.pdfjsLib) return Promise.resolve();
  if (!_promise) {
    _promise = Promise.all([
      window.PDFLib ? null : loadScript('/vendor/pdf-lib.min.js'),
      window.pdfjsLib ? null : loadScript('/vendor/pdfjs/pdf.min.js'),
    ]).then(() => {
      if (window.pdfjsLib) window.pdfjsLib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.js';
    }).catch(e => { _promise = null; throw e; });
  }
  return _promise;
}

/** Só o pdf.js (para quem só vai VER, ex.: link público do Folhear). */
let _jsOnly = null;
export function ensurePdfJs() {
  if (window.pdfjsLib) return Promise.resolve();
  if (!_jsOnly) {
    _jsOnly = loadScript('/vendor/pdfjs/pdf.min.js').then(() => {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.js';
    }).catch(e => { _jsOnly = null; throw e; });
  }
  return _jsOnly;
}

/** Pré-carrega quando o navegador estiver ocioso (não compete com a 1ª pintura). */
export function preloadPdfLibsWhenIdle(delayMs = 2500) {
  const go = () => { ensurePdfLibs().catch(() => {}); };
  setTimeout(() => {
    if ('requestIdleCallback' in window) window.requestIdleCallback(go, { timeout: 4000 });
    else go();
  }, delayMs);
}
