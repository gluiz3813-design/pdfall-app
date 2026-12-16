/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// lazy() resiliente a deploys. Quando um chunk (código dividido) falha ao
// carregar — quase sempre porque um deploy novo trocou os hashes dos arquivos e
// a aba antiga pede um nome que não existe mais — recarrega a página UMA vez para
// buscar a versão nova, em vez de mostrar erro. Guarda um carimbo de tempo para
// não entrar em loop caso a falha seja real (arquivo genuinamente ausente).
import { lazy } from 'react';

const RELOAD_KEY = 'pdfall-chunk-reload-at';
const COOLDOWN_MS = 10000;

export function lazyWithReload(factory) {
  return lazy(() =>
    factory().catch(err => {
      let last = 0;
      try { last = Number(sessionStorage.getItem(RELOAD_KEY) || 0); } catch { /* */ }
      if (Date.now() - last > COOLDOWN_MS) {
        try { sessionStorage.setItem(RELOAD_KEY, String(Date.now())); } catch { /* */ }
        try { location.reload(); } catch { /* */ }
        // Nunca resolve: a página está recarregando; evita renderizar um erro no meio.
        return new Promise(() => {});
      }
      // Já recarregamos há pouco e ainda falhou → erro real; deixa o ErrorBoundary tratar.
      throw err;
    })
  );
}
