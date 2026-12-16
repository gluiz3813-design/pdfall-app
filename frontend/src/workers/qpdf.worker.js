/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Web Worker — executa o qpdf (Apache-2.0) em background, sem bloquear a UI.
// Substitui o antigo worker do Ghostscript (AGPL, baixado de CDN externo):
// o qpdf é AUTO-HOSPEDADO em /vendor/qpdf/ (~1,3 MB) — nenhuma dependência
// de rede externa e licença permissiva compatível com o PDFall proprietário.
//
// qpdf © qpdf authors — Apache License 2.0 (ver /vendor/qpdf/LICENSE).

const QPDF_BASE = '/vendor/qpdf';

let _instance    = null;
let _initPromise = null;

async function initQpdf(onStatus) {
  if (_instance)    return _instance;
  if (_initPromise) return _initPromise;

  _initPromise = (async () => {
    onStatus('Preparando o normalizador…');
    const { default: init } = await import(
      /* @vite-ignore */
      `${QPDF_BASE}/qpdf.mjs`
    );
    _instance = await init({
      locateFile: file => `${QPDF_BASE}/${file}`,
      print:    () => {},
      printErr: () => {},
    });
    _initPromise = null;
    return _instance;
  })();

  return _initPromise;
}

// Argumentos de normalização — equivalente funcional do antigo
// "-sDEVICE=pdfwrite -dCompatibilityLevel=1.4" do Ghostscript:
//   --decode-level=generalized  reencoda LZW/RunLength/etc. para Flate
//                               (DCT/JPX de imagens são preservados sem perda)
//   --object-streams=disable    desfaz ObjStm (PDF 1.5+) → objetos clássicos
//   --stream-data=compress      recomprime streams com Flate
//   --force-version=1.4         garante xref clássico, sem recursos 1.5+
//   --decrypt                   remove criptografia quando não há senha de dono
const NORMALIZE_ARGS = [
  '--decode-level=generalized',
  '--object-streams=disable',
  '--stream-data=compress',
  '--force-version=1.4',
  '--decrypt',
];

self.onmessage = async ({ data }) => {
  const { id, pdfBytes, args = [] } = data;

  try {
    const qpdf = await initQpdf(msg => self.postMessage({ id, type: 'status', msg }));

    self.postMessage({ id, type: 'status', msg: 'Normalizando o PDF…' });

    for (const f of ['/input.pdf', '/output.pdf']) {
      try { qpdf.FS.unlink(f); } catch { /* não existia */ }
    }

    qpdf.FS.writeFile('/input.pdf', new Uint8Array(pdfBytes));

    // Exit code 0 = ok; 3 = concluído com avisos (saída ainda é válida).
    // callMain pode lançar em builds Emscripten quando o programa chama exit()
    // com código ≠ 0 — por isso o try/catch e a leitura do arquivo em seguida.
    try {
      qpdf.callMain([...NORMALIZE_ARGS, ...args, '/input.pdf', '/output.pdf']);
    } catch { /* avalia pelo arquivo de saída */ }

    let out;
    try   { out = qpdf.FS.readFile('/output.pdf'); }
    catch { throw new Error('O normalizador não gerou saída — PDF pode estar protegido por senha ou corrompido.'); }

    if (!out || out.length < 64)
      throw new Error('O normalizador retornou arquivo vazio — verifique se o PDF não está protegido.');

    const result = new Uint8Array(out);
    self.postMessage({ id, type: 'result', bytes: result }, [result.buffer]);
  } catch (err) {
    self.postMessage({ id, type: 'error', message: err?.message ?? String(err) });
  }
};
