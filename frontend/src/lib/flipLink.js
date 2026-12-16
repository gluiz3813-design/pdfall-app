/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Folhear compartilhado — partes sem dependências (testáveis no Node):
// endereço https://<app>/f/<uuid> (o main.jsx decide por aqui se abre o app
// ou só o visualizador), corte do arquivo em pedaços e leitura por trechos.
export const shareUrl = id => `${window.location.origin}/f/${id}`;
export const sharedIdFromPath = (path = window.location.pathname) =>
  path.match(/^\/f\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?$/i)?.[1]?.toLowerCase() ?? null;

/** Corta os bytes em pedaços (sem copiar: são "janelas" do mesmo arquivo). */
export function byteParts(bytes, partBytes) {
  const out = [];
  for (let at = 0; at < bytes.byteLength; at += partBytes) out.push(bytes.subarray(at, Math.min(bytes.byteLength, at + partBytes)));
  return out;
}

/**
 * Lê o trecho [begin, end) de um arquivo guardado em vários pedaços
 * ({ url, size }), pedindo a cada pedaço só os bytes que faltam (Range).
 */
export function rangeReader(files, fetchFn = (...a) => fetch(...a)) {
  const starts = [];
  let acc = 0;
  for (const f of files) { starts.push(acc); acc += f.size; }
  return async (begin, end) => {
    const out = new Uint8Array(end - begin);
    const jobs = [];
    files.forEach((f, i) => {
      const a = Math.max(begin, starts[i]), b = Math.min(end, starts[i] + f.size);
      if (a >= b) return;
      const from = a - starts[i], to = b - starts[i];
      jobs.push(fetchFn(f.url, { headers: { Range: `bytes=${from}-${to - 1}` } }).then(async r => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        let buf = new Uint8Array(await r.arrayBuffer());
        if (r.status === 200) buf = buf.subarray(from, to);   // servidor ignorou o Range
        out.set(buf.subarray(0, to - from), a - begin);
      }));
    });
    await Promise.all(jobs);
    return out;
  };
}
