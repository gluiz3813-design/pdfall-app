/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Utilidades de página no estilo Quite Imposing: juntar pares em página dupla
// e numerar páginas. Trabalham sobre bytes e devolvem bytes novos (o original
// não é alterado). Usam o pdf-lib global (window.PDFLib), como o resto do app.

import { PT_PER_MM } from '../imposition/layout.js';

const boxOf = (page, getter) => {
  try { const b = page[getter](); return b && b.width > 0 && b.height > 0 ? b : null; } catch { return null; }
};

/**
 * Junta páginas lado a lado, duas a duas ("Doppelseiten" do QI): a página
 * esquerda à esquerda, a direita encostada nela, sem mudar margens nem escala,
 * centralizadas na vertical. Com `coverAlone` a página 1 (capa) fica sozinha e
 * os pares começam em 2–3, como numa revista aberta. Página que sobrar sozinha
 * no fim vai como está.
 *
 * O TrimBox da página dupla é a união dos TrimBox das duas (ou do MediaBox de
 * quem não tiver), para as ferramentas seguintes enxergarem o corte certo.
 */
export async function joinPagePairs(bytes, { coverAlone = false } = {}) {
  const { PDFDocument, PDFName } = window.PDFLib;
  const src = await PDFDocument.load(bytes, { ignoreEncryption: true, throwOnInvalidObject: false });
  const out = await PDFDocument.create();
  const n = src.getPageCount();

  const groups = [];
  let i = 0;
  if (coverAlone && n > 0) { groups.push([0]); i = 1; }
  for (; i < n; i += 2) groups.push(i + 1 < n ? [i, i + 1] : [i]);

  for (const g of groups) {
    const pages = g.map(k => src.getPage(k));
    // Página em branco (sem /Contents) não pode ser embutida — só ocupa o lugar.
    const embeds = await Promise.all(pages.map(p => (p.node.Contents() ? out.embedPage(p) : null)));
    const media = pages.map(p => p.getMediaBox());
    const W = media.reduce((s, m) => s + m.width, 0);
    const H = Math.max(...media.map(m => m.height));
    const page = out.addPage([W, H]);

    let x = 0, trim = null;
    pages.forEach((p, k) => {
      const m = media[k];
      const y = (H - m.height) / 2;
      if (embeds[k]) page.drawPage(embeds[k], { x, y, width: m.width, height: m.height });
      const t = boxOf(p, 'getTrimBox') ?? m;
      const r = { x1: x + t.x - m.x, y1: y + t.y - m.y, x2: x + t.x - m.x + t.width, y2: y + t.y - m.y + t.height };
      trim = trim ? { x1: Math.min(trim.x1, r.x1), y1: Math.min(trim.y1, r.y1), x2: Math.max(trim.x2, r.x2), y2: Math.max(trim.y2, r.y2) } : r;
      x += m.width;
    });
    page.node.set(PDFName.of('TrimBox'), out.context.obj([trim.x1, trim.y1, trim.x2, trim.y2]));
  }
  return out.save({ useObjectStreams: false });
}

/** Texto de uma página: prefixo + número (com zeros à esquerda) + sufixo. */
export function pageLabel(n, { start = '1', prefix = '', suffix = '', noNumber = false } = {}) {
  if (noNumber) return `${prefix}${suffix}`;
  const digits = /^0\d/.test(String(start)) ? String(start).length : 0;
  const num = digits ? String(n).padStart(digits, '0') : String(n);
  return `${prefix}${num}${suffix}`;
}

/**
 * Numera páginas ("Seitenzahlen aufbringen" do QI).
 *
 * opts:
 *  start     primeiro número, como texto ("0098" mantém 4 dígitos: 0098, 0099, 0100…)
 *  prefix / suffix / noNumber   texto antes/depois; noNumber = só o texto
 *  position  'tl' | 'tc' | 'tr' | 'bl' | 'bc' | 'br'
 *  mirror    em páginas pares troca esquerda↔direita (número sempre no lado externo)
 *  offXmm / offYmm   distância da borda (no centro, offX desloca para a direita);
 *                    na vertical a medida vai até a linha de base do texto
 *  sizePt    tamanho da fonte
 *  fontBytes + fontkit   fonte TTF/OTF a EMBUTIR (subconjunto) — o QI usa fonte
 *            base não embutida, o que reprova em preflight/PDF/X. Sem eles, cai
 *            na Helvetica base.
 *  which     'all' | 'odd' | 'even'  (a contagem continua nas páginas puladas)
 *  from / to intervalo 1-based (padrão: documento inteiro)
 *  color     'black' (K 100) | 'registration' (C100 M100 Y100 K100, para folhas montadas)
 *
 * A medida parte do TrimBox (o formato final) quando o arquivo tem um;
 * senão, da borda da página.
 */
export async function numberPages(bytes, opts = {}) {
  const { PDFDocument, StandardFonts, cmyk } = window.PDFLib;
  const {
    position = 'bc', mirror = false, offXmm = 0, offYmm = 10, sizePt = 9,
    which = 'all', from = 1, to = Infinity, color = 'black',
  } = opts;
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, throwOnInvalidObject: false });
  let font;
  if (opts.fontBytes && opts.fontkit) {
    doc.registerFontkit(opts.fontkit);
    font = await doc.embedFont(opts.fontBytes, { subset: true });
  } else {
    font = await doc.embedFont(StandardFonts.Helvetica);
  }
  const ink = color === 'registration' ? cmyk(1, 1, 1, 1) : cmyk(0, 0, 0, 1);
  const first = parseInt(opts.start ?? '1', 10) || 0;
  const offX = offXmm * PT_PER_MM, offY = offYmm * PT_PER_MM;

  const pages = doc.getPages();
  const last = Math.min(to, pages.length);
  for (let p = Math.max(1, from); p <= last; p++) {
    if (which === 'odd' && p % 2 === 0) continue;
    if (which === 'even' && p % 2 === 1) continue;
    const page = pages[p - 1];
    const box = boxOf(page, 'getTrimBox') ?? page.getMediaBox();
    const text = pageLabel(first + (p - from), opts);
    if (!text) continue;
    const tw = font.widthOfTextAtSize(text, sizePt);

    let pos = position;
    if (mirror && p % 2 === 0) pos = pos.replace('l', '#').replace('r', 'l').replace('#', 'r');
    const horiz = pos[1], vert = pos[0];
    const x = horiz === 'l' ? box.x + offX
            : horiz === 'r' ? box.x + box.width - offX - tw
            : box.x + box.width / 2 + offX - tw / 2;
    const y = vert === 't' ? box.y + box.height - offY : box.y + offY;
    page.drawText(text, { x, y, size: sizePt, font, color: ink });
  }
  return doc.save({ useObjectStreams: false });
}

/**
 * Máscara ("Maskierfolie" do QI): retângulos BRANCOS (C0 M0 Y0 K0, sem
 * contorno) por cima do conteúdo, no MESMO lugar em cada página escolhida —
 * para cobrir numeração antiga, um carimbo, um texto que não deve sair.
 *
 * rects   [{x, y, w, h}] em pontos, no espaço da página (o da prévia)
 * which   'all' | 'current' | 'odd' | 'even'
 * current página atual (1-based), para which === 'current'
 *
 * Cobre o conteúdo na impressão; o que estiver embaixo continua no arquivo
 * (não é uma remoção — como no QI).
 */
export async function applyMasks(bytes, rects, { which = 'all', current = 1 } = {}) {
  const { PDFDocument, cmyk } = window.PDFLib;
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, throwOnInvalidObject: false });
  const white = cmyk(0, 0, 0, 0);
  doc.getPages().forEach((page, i) => {
    const p = i + 1;
    if (which === 'current' && p !== current) return;
    if (which === 'odd' && p % 2 === 0) return;
    if (which === 'even' && p % 2 === 1) return;
    for (const r of rects) page.drawRectangle({ x: r.x, y: r.y, width: r.w, height: r.h, color: white, borderWidth: 0 });
  });
  return doc.save({ useObjectStreams: false });
}
