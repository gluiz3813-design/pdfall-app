/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Memória do pdf.js: ao desenhar (ou ler as operações de) uma página, o pdf.js
// guarda as imagens já descompactadas e a lista de operações dela até o
// arquivo ser fechado. Num livro de 500 páginas com fotos isso passa de vários
// GB e trava o navegador inteiro. releasePage() solta esse cache depois do uso
// (o pdf.js ignora o pedido se a página ainda estiver desenhando, então é
// seguro chamar mesmo com outra tela usando a mesma página).
export function releasePage(page) {
  try { page?.cleanup(); } catch { /* página já liberada ou documento fechado */ }
}

// Fila de desenho: no máximo `limit` tarefas ao mesmo tempo. Rolar a lista de
// miniaturas pedia dezenas de páginas de uma vez, todas descompactando
// imagens juntas — o pico de memória vinha daí.
export function createRenderQueue(limit = 2) {
  let running = 0;
  const waiting = [];
  const next = () => {
    if (running >= limit || waiting.length === 0) return;
    running++;
    const { task, resolve, reject } = waiting.shift();
    Promise.resolve().then(task).then(resolve, reject).finally(() => { running--; next(); });
  };
  return task => new Promise((resolve, reject) => { waiting.push({ task, resolve, reject }); next(); });
}
