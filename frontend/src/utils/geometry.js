/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
export const PT_PER_MM = 72 / 25.4;
export const mm = pt => pt / PT_PER_MM;
export const pt = mmVal => mmVal * PT_PER_MM;
export const fmt = v =>
  (Math.round(v * 10) / 10).toLocaleString('pt-BR', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });

export function boxSizeMm(boxes, media, boxName) {
  const b = boxes[boxName];
  return {
    w: Math.max(0, media.w - b.left - b.right),
    h: Math.max(0, media.h - b.top - b.bot),
  };
}

export function boxRectPt(boxes, media, mediaRect, boxName) {
  const b = boxes[boxName];
  const M = mediaRect;
  const w = Math.max(1, media.w - b.left - b.right) * PT_PER_MM;
  const h = Math.max(1, media.h - b.top - b.bot) * PT_PER_MM;
  return {
    x: M.x + b.left * PT_PER_MM,
    y: M.y + b.bot * PT_PER_MM,
    w,
    h,
  };
}

export function initBoxesFromDetection(state) {
  const M = state.mediaRect;
  const T = state.trimRect;
  const trimM = {
    left: Math.max(0, mm(T.x - M.x)),
    right: Math.max(0, mm(M.x + M.w - (T.x + T.w))),
    bot: Math.max(0, mm(T.y - M.y)),
    top: Math.max(0, mm(M.y + M.h - (T.y + T.h))),
  };
  // Sangria lida do BleedBox do arquivo vale POR LADO (ex.: 3 lados sem
  // lombada, topo maior). Antes a média dos 4 lados ia para todos: pegava
  // sangria inexistente num lado e cortava sangria real nos outros. Marcas de
  // corte e valor digitado continuam uniformes.
  const d = state.method === 'boxes' ? state.detectedBleed : null;
  const bl = state.bleed || 0;
  const side = k => (d ? (d[k === 'bot' ? 'bottom' : k] ?? bl) : bl);
  const bleedM = {
    left: Math.max(0, trimM.left - side('left')),
    right: Math.max(0, trimM.right - side('right')),
    bot: Math.max(0, trimM.bot - side('bot')),
    top: Math.max(0, trimM.top - side('top')),
  };
  return { trim: trimM, bleed: bleedM };
}

export function centerTrimRect(trimW, trimH, mediaRect) {
  const wPt = trimW * PT_PER_MM;
  const hPt = trimH * PT_PER_MM;
  const M = mediaRect;
  return { x: M.x + (M.w - wPt) / 2, y: M.y + (M.h - hPt) / 2, w: wPt, h: hPt };
}

export function clampBoxHierarchy(boxes) {
  const tr = { ...boxes.trim };
  const bl = { ...boxes.bleed };
  for (const side of ['top', 'bot', 'left', 'right']) {
    if (bl[side] > tr[side]) bl[side] = tr[side];
    if (tr[side] < 0) tr[side] = 0;
    if (bl[side] < 0) bl[side] = 0;
  }
  return { trim: tr, bleed: bl };
}

export function syncLegacyFromBoxes(boxes, media, mediaRect) {
  const tSize = boxSizeMm(boxes, media, 'trim');
  const trimRect = boxRectPt(boxes, media, mediaRect, 'trim');
  const tr = boxes.trim;
  const bl = boxes.bleed;
  const diffs = [tr.left - bl.left, tr.right - bl.right, tr.top - bl.top, tr.bot - bl.bot].map(v => Math.max(0, v));
  const bleed = Math.min(...diffs);
  return { trim: { w: tSize.w, h: tSize.h }, trimRect, bleed };
}

/**
 * Calcula as margens de BleedBox a partir das margens de TrimBox e da sangria desejada.
 * A sangria se estende para fora do TrimBox; o BleedBox é limitado ao MediaBox (margem >= 0).
 * @param {object} trimBoxes - { top, bot, left, right } — margens do TrimBox a partir do MediaBox (mm)
 * @param {object} sangria   - { top, bot, left, right } — extensão da sangria além do TrimBox (mm)
 * @returns {{ top, bot, left, right }} — margens do BleedBox a partir do MediaBox (mm)
 */
export function computeBleedFromSangria(trimBoxes, sangria) {
  return {
    top:   Math.max(0, trimBoxes.top   - sangria.top),
    bot:   Math.max(0, trimBoxes.bot   - sangria.bot),
    left:  Math.max(0, trimBoxes.left  - sangria.left),
    right: Math.max(0, trimBoxes.right - sangria.right),
  };
}

/**
 * Deriva a sangria (extensão do BleedBox além do TrimBox) a partir das margens das caixas.
 * @param {object} boxes - { trim: { top, bot, left, right }, bleed: { ... } }
 * @returns {{ top, bot, left, right }} — mm por lado
 */
export function sangriaFromBoxes(boxes) {
  return {
    top:   Math.max(0, boxes.trim.top   - boxes.bleed.top),
    bot:   Math.max(0, boxes.trim.bot   - boxes.bleed.bot),
    left:  Math.max(0, boxes.trim.left  - boxes.bleed.left),
    right: Math.max(0, boxes.trim.right - boxes.bleed.right),
  };
}
