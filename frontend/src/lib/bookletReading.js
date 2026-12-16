/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// "Desmonta" um livreto para leitura no Folhear. Cada folha do livreto
// (frente ou verso) traz duas páginas lado a lado, fora de ordem (8|1, 2|7…).
// Aqui cada página de leitura vira { pdfPage, clip }: a folha do PDF e a
// metade dela (em pontos PDF) onde a página está. O visualizador desenha só
// esse recorte, e a leitura volta a ser capa, 2–3, 4–5…
//
// Não mexe no PDF: é só um jeito de olhar para ele.
import { calcBookletSpreads, PT_PER_MM } from '../imposition/layout.js';

/**
 * Retângulo do par (TrimBox da folha) em pontos PDF, a partir do estado do
 * documento (margens do refile em mm sobre a MediaBox).
 */
export function pairRectPts(state) {
  const m = state?.mediaRect, t = state?.boxes?.trim;
  if (!m || !t) return null;
  const r = {
    x: m.x + t.left * PT_PER_MM,
    y: m.y + t.bot * PT_PER_MM,
    w: m.w - (t.left + t.right) * PT_PER_MM,
    h: m.h - (t.top + t.bot) * PT_PER_MM,
  };
  return r.w > 0 && r.h > 0 ? r : null;
}

/**
 * Páginas de leitura de um livreto.
 * @param sheets  nº de páginas do PDF montado (cada uma = um lado de folha)
 * @param rect    retângulo do par na folha, em pontos ({x,y,w,h})
 * @param spreads ordem usada ao montar ([[esq, dir], …], 0 = branca); sem ela,
 *                assume livreto grampeado comum (um caderno só)
 * @returns array (índice = página de leitura − 1) de { pdfPage, clip } ou
 *          null para página em branco; null se o arquivo não for um livreto.
 */
export function bookletReaderPages({ sheets, rect, spreads = null }) {
  if (!rect || !(rect.w > rect.h) || !sheets) return null;
  const order = spreads ?? (sheets % 2 === 0 ? calcBookletSpreads(sheets * 2).spreads.map(s => [s.left, s.right]) : null);
  if (!order || order.length !== sheets) return null;

  const half = rect.w / 2;
  const clipL = { x: rect.x, y: rect.y, w: half, h: rect.h };
  const clipR = { x: rect.x + half, y: rect.y, w: half, h: rect.h };
  const pages = [];
  order.forEach(([left, right], i) => {
    if (left > 0) pages[left - 1] = { pdfPage: i + 1, clip: clipL };
    if (right > 0) pages[right - 1] = { pdfPage: i + 1, clip: clipR };
  });
  if (!pages.length) return null;
  for (let i = 0; i < pages.length; i++) if (!pages[i]) pages[i] = null;
  return pages;
}

/** Versão compacta para guardar no link compartilhado: [pdfPage, x, y, w, h]. */
export const packReaderPages = pages => pages.map(p => p && [p.pdfPage, ...[p.clip.x, p.clip.y, p.clip.w, p.clip.h].map(v => Math.round(v * 100) / 100)]);
export const unpackReaderPages = packed => Array.isArray(packed)
  ? packed.map(p => (Array.isArray(p) && p.length === 5 ? { pdfPage: p[0], clip: { x: p[1], y: p[2], w: p[3], h: p[4] } } : null))
  : null;
