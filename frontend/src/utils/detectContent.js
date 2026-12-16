/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Detecção da BOUNDING BOX do conteúdo (área não-branca) de cada página, para a
// função "Remover borda branca": rasteriza a página, acha as bordas do conteúdo
// e devolve o trim = conteúdo (margens brancas viram recorte). Assim o
// Redimensionar trata o CONTEÚDO como a arte, cortando o branco em volta.

import { releasePage } from '../lib/pdfPages.js';

const PT_PER_MM = 72 / 25.4;
const toMm = pt => pt / PT_PER_MM;

/**
 * Para cada página do pdfjsDoc, devolve as caixas (formato de pageBoxes) onde o
 * TRIM = bounding box do conteúdo. Página sem borda branca (conteúdo já toca as
 * bordas) → null (não recorta). Página vazia → null.
 *
 * @param {object} pdfjsDoc  documento pdf.js já aberto
 * @param {object} [opts]  { dpi=150, threshold=248, padMm=0.2 }
 * @returns {Promise<Array<object|null>>}  índice = página (0-based)
 */
export async function detectContentBoxes(pdfjsDoc, opts = {}) {
  // threshold 244: trata como "branco" tudo >= 244 em TODOS os canais. Pega
  // margens quase-brancas (245+, incluindo leve tom/ruído de JPEG) SEM cortar
  // conteúdo de design claro (cinza <= 243, que a 236 era cortado por engano).
  const { dpi = 150, threshold = 244, padMm = 0.2 } = opts;
  const out = [];
  const scale = dpi / 72;
  const padPt = padMm * PT_PER_MM;

  for (let i = 1; i <= pdfjsDoc.numPages; i++) {
    const page = await pdfjsDoc.getPage(i);
    const vp1  = page.getViewport({ scale: 1 });
    const Wpt = vp1.width, Hpt = vp1.height;
    const vp  = page.getViewport({ scale });

    const canvas = document.createElement('canvas');
    canvas.width  = Math.max(1, Math.ceil(vp.width));
    canvas.height = Math.max(1, Math.ceil(vp.height));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp, background: 'rgba(255,255,255,1)' }).promise;
    releasePage(page);

    const W = canvas.width, H = canvas.height;
    const d = ctx.getImageData(0, 0, W, H).data;
    let x0 = W, y0 = H, x1 = -1, y1 = -1;
    for (let y = 0; y < H; y++) {
      const row = y * W * 4;
      for (let x = 0; x < W; x++) {
        const k = row + x * 4;
        if (d[k] < threshold || d[k + 1] < threshold || d[k + 2] < threshold) {
          if (x < x0) x0 = x; if (x > x1) x1 = x;
          if (y < y0) y0 = y; if (y > y1) y1 = y;
        }
      }
    }
    canvas.width = 0; canvas.height = 0;   // libera memória

    if (x1 < 0) { out.push(null); continue; }   // página vazia

    // Canvas → pontos PDF. pdf.js: y do canvas cresce p/ baixo; topo do PDF = Hpt.
    const leftPt   = Math.max(0,   x0 / scale - padPt);
    const rightPt  = Math.min(Wpt, (x1 + 1) / scale + padPt);
    const topPt    = Math.min(Hpt, Hpt - y0 / scale + padPt);
    const bottomPt = Math.max(0,   Hpt - (y1 + 1) / scale - padPt);

    const marginL = toMm(leftPt);
    const marginR = toMm(Wpt - rightPt);
    const marginT = toMm(Hpt - topPt);
    const marginB = toMm(bottomPt);

    // Sem borda relevante (conteúdo já ocupa a página) → não recorta.
    if (marginL < 0.5 && marginR < 0.5 && marginT < 0.5 && marginB < 0.5) { out.push(null); continue; }

    const box = { left: marginL, right: marginR, top: marginT, bot: marginB };
    out.push({
      media:     { w: toMm(Wpt), h: toMm(Hpt) },
      mediaRect: { x: 0, y: 0, w: Wpt, h: Hpt },
      boxes:     { trim: box, bleed: { ...box } },
    });
  }
  return out;
}
