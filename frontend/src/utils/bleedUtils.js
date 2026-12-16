/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
/**
 * Calcula a extensão de sangria (mm) ALÉM do TrimBox para cada modo de escala.
 * Retorna { left, right, top, bot } >= 0.
 *
 * Reutilizável por N-Up, Step & Repeat e qualquer outro gerador que precise
 * propagar a sangria proporcionalmente.
 */
export function computeScaledBleed(scaleType, artW, artH, targetW, targetH, bld, preserveBleed) {
  if (!preserveBleed || !artW || !artH) return { left: 0, right: 0, top: 0, bot: 0 };

  if (scaleType === 'stretch') {
    const sx = targetW / artW;
    const sy = targetH / artH;
    return {
      left:  bld.left  * sx,
      right: bld.right * sx,
      top:   bld.top   * sy,
      bot:   bld.bot   * sy,
    };
  }

  if (scaleType === 'letterbox') {
    const s      = Math.min(targetW / artW, targetH / artH);
    const artOffX = (targetW - artW * s) / 2;  // mm: espaço de borda no eixo X
    const artOffY = (targetH - artH * s) / 2;  // mm: espaço de borda no eixo Y
    // A sangria extrapola o TrimBox apenas onde a arte encostar na borda do target
    return {
      left:  Math.max(0, bld.left  * s - artOffX),
      right: Math.max(0, bld.right * s - artOffX),
      top:   Math.max(0, bld.top   * s - artOffY),
      bot:   Math.max(0, bld.bot   * s - artOffY),
    };
  }

  // cover: o crop recorta a sangria — sem extensão além do TrimBox
  return { left: 0, right: 0, top: 0, bot: 0 };
}
