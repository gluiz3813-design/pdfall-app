/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Geração do PDF imposto — geometria baseada no TrimBox (estilo Quite Imposing)

import { PT_PER_MM, bleedOffsetsMm, artSizeMm, calcStepRepeatSubPlan, cutStackDuplexSource, packGang, visualOrientation } from './layout.js';
import { effectivePageBoxes } from '../utils/docOps.js';
import { computeScaledBleed } from '../utils/bleedUtils.js';
import { normalizePDF } from '../services/pdfNormalizeService.js';

const pt = mm => mm * PT_PER_MM;

// Inset mínimo (pt) do TrimBox/BleedBox da folha imposta em relação ao MediaBox.
// A folha imposta é cortada no próprio tamanho (o corte da arte é pelas marcas),
// então o "trim" da folha é a folha inteira. Mas se gravarmos TrimBox == MediaBox,
// o analyzer trata como "trim não real" e cai no detectCropMarks — que interpreta
// as marcas de UMA célula como se fossem o TrimBox da arte (caixa fantasma no
// preview). Um inset de 1pt (>0,5pt de tolerância do analyzer) mantém trimIsReal
// e faz o corte reportado ≈ folha inteira, sem custo visual perceptível.
const SHEET_TRIM_EPS = 1;   // pt
const sheetTrimArr = (wPt, hPt) => [SHEET_TRIM_EPS, SHEET_TRIM_EPS, wPt - SHEET_TRIM_EPS, hPt - SHEET_TRIM_EPS];

/**
 * Retorna coordenadas efetivas do TrimBox da página fonte em pontos.
 * Prefere sempre o TrimBox embutido no PDF (lido via pdf-lib), pois é o valor
 * autoritativo e evita arredondamentos do wsState. Isso garante que o clip da
 * imposição seja exatamente o TrimBox, excluindo marcas pré-existentes nas margens.
 * Cai para wsState quando o PDF não tem TrimBox real (igual ao MediaBox).
 */
function resolvedSrcTrimPts(srcPage, wsState) {
  // Corte DEFINIDO pelo usuário (aba Caixas / desenho): as margens valem para
  // TODAS as páginas, cada uma sobre o PRÓPRIO MediaBox — antes o TrimBox do
  // arquivo ganhava (ignorava a edição) e, sem TrimBox, todas usavam o
  // retângulo da página 1. Sem edição, o comportamento validado (QI) é o mesmo.
  if (wsState.boxesEdited && wsState.boxes) {
    try {
      const mb = srcPage.getMediaBox();
      const t  = wsState.boxes.trim;
      const w  = mb.width  - (t.left + t.right) * PT_PER_MM;
      const h  = mb.height - (t.top  + t.bot)   * PT_PER_MM;
      if (w > PT_PER_MM && h > PT_PER_MM) {
        return { trimL: mb.x + t.left * PT_PER_MM, trimB: mb.y + t.bot * PT_PER_MM, artWpt: w, artHpt: h };
      }
    } catch { /* margens inválidas → segue p/ o TrimBox do arquivo */ }
  }
  // Tenta ler TrimBox diretamente do PDF — mais preciso do que derivar do wsState
  try {
    const mb = srcPage.getMediaBox();
    const tb = srcPage.getTrimBox();
    if (tb && (Math.abs(tb.x      - mb.x)      > 0.5 ||
               Math.abs(tb.y      - mb.y)      > 0.5 ||
               Math.abs(tb.width  - mb.width)  > 0.5 ||
               Math.abs(tb.height - mb.height) > 0.5)) {
      return { trimL: tb.x, trimB: tb.y, artWpt: tb.width, artHpt: tb.height };
    }
  } catch { /* caixa ilegível → fallback abaixo */ }
  // Página de OUTRO tamanho sem TrimBox próprio: a arte é a página inteira
  // (não o retângulo da página 1, que cortava/deslocava a arte).
  try {
    const mb = srcPage.getMediaBox();
    if (wsState.media &&
        (Math.abs(mb.width  - pt(wsState.media.w)) > 1.5 ||
         Math.abs(mb.height - pt(wsState.media.h)) > 1.5)) {
      return { trimL: mb.x, trimB: mb.y, artWpt: mb.width, artHpt: mb.height };
    }
  } catch { /* caixa ilegível → fallback abaixo */ }
  // Fallback: deriva do wsState (PDFs sem TrimBox real ou após GS normalize)
  const { mediaRect, boxes } = wsState;
  const { artW, artH } = artSizeMm(wsState);
  return {
    trimL:  mediaRect.x + boxes.trim.left * PT_PER_MM,
    trimB:  mediaRect.y + boxes.trim.bot  * PT_PER_MM,
    artWpt: pt(artW),
    artHpt: pt(artH),
  };
}

const DEBUG = false;
const log      = (...a) => DEBUG && console.log(...a);
const logGroup    = (...a) => DEBUG && console.group(...a);
const logGroupEnd = ()    => DEBUG && console.groupEnd();

// Cache de normalização: { src: Uint8Array, out: Uint8Array | null }
// null = PDF é compatível com pdf-lib, não precisa de normalização GS.
let _normCache = null;

/**
 * Garante que o PDF possa ser processado pelo pdf-lib.
 * Normaliza sempre via qpdf (PDF 1.4) — sem probe de detecção,
 * pois o probe via copyPages não ativa o mesmo caminho lazy que embedPages.
 * Só cacheia sucesso; falhas não são cacheadas para permitir nova tentativa.
 */
async function ensureCompatiblePDF(srcBytes) {
  if (_normCache !== null && _normCache.src === srcBytes) {
    return _normCache.out; // sempre non-null quando cacheado
  }

  let out = null;
  try {
    out = await normalizePDF(srcBytes);
  } catch (nErr) {
    console.warn('[PDFall] normalização (qpdf) falhou, usando bytes originais:', nErr?.message ?? nErr);
  }

  if (out !== null) {
    _normCache = { src: srcBytes, out };
  }
  return out ?? srcBytes;
}

/**
 * Prepara os bytes do PDF fonte antes de qualquer operação de imposição.
 * Caso cleanPDFMarksAfterRip já rodou no ripe (wsState.marksRemoved),
 * retorna srcBytes imediatamente — nenhum reprocessamento necessário.
 * Caso contrário (upload falhou antes do crop), tenta ao menos normalizar via GS
 * para garantir compatibilidade com pdf-lib.
 */
export async function prepSrcBytes(srcBytes, wsState) {
  if (wsState.marksRemoved) return srcBytes; // recortado no ripe — geração usa direto
  if (wsState.method !== 'marks') return srcBytes; // sem marcas — nenhum preparo necessário
  try {
    return await ensureCompatiblePDF(srcBytes);
  } catch (e) {
    console.warn('[PDFall prepSrcBytes] GS normalize falhou:', e?.message ?? e);
    return srcBytes;
  }
}

const MARK_OFFSET_MM  = 3;    // mm: recuo padrão (distância do corte ao início da marca)
const MARK_LENGTH_MM  = 5;    // mm: comprimento padrão da marca
const MARK_WEIGHT_PT  = 0.25; // pt: espessura

/**
 * Desenha marcas de corte nos quatro cantos do TrimBox.
 * tx, ty: BL do TrimBox na folha de saída (mm)
 * tw, th: dimensões do TrimBox na folha (mm)
 * markOpts: { offsetMm, lengthMm } — deslocamento e comprimento em mm
 */
function drawCropMarks(page, tx, ty, tw, th, color, markOpts = {}) {
  const off = pt(markOpts.offsetMm ?? MARK_OFFSET_MM);
  const len = pt(markOpts.lengthMm ?? MARK_LENGTH_MM);
  const cx  = [pt(tx), pt(tx + tw)];
  const cy  = [pt(ty), pt(ty + th)];
  const hd  = [-1, 1];
  const vd  = [-1, 1];

  for (let ci = 0; ci < 2; ci++) {
    for (let ri = 0; ri < 2; ri++) {
      const x = cx[ci], y = cy[ri];
      page.drawLine({ start: { x: x + hd[ci] * off,         y }, end: { x: x + hd[ci] * (off + len),   y }, thickness: MARK_WEIGHT_PT, color });
      page.drawLine({ start: { x, y: y + vd[ri] * off       }, end: { x, y: y + vd[ri] * (off + len)   }, thickness: MARK_WEIGHT_PT, color });
    }
  }
}

/**
 * Gera o PDF imposto.
 *
 * positions[] contém { x, y, rotated } onde (x,y) é o BL do TRIMBOX
 * na folha de saída (mm, origem inf-esq).
 *
 * A sangria se estende automaticamente para além do TrimBox,
 * exatamente como no Quite Imposing.
 */
export async function generateImposedPDF(srcBytes, wsState, layout, positions, sheet) {
  srcBytes = await prepSrcBytes(srcBytes, wsState);
  const { PDFDocument, cmyk, degrees } = window.PDFLib;

  const srcDoc  = await PDFDocument.load(srcBytes, { ignoreEncryption: true, throwOnInvalidObject: false });
  const srcPage = srcDoc.getPage((wsState.curPage || 1) - 1);

  const { mediaRect } = wsState;

  // ── TrimBox (em pts no PDF fonte) ────────────────────────────────────────────
  const { artW, artH } = artSizeMm(wsState);

  // ── Sangria: extensão além do TrimBox (mm) ───────────────────────────────────
  const bld = bleedOffsetsMm(wsState);
  // Dimensões do BleedBox
  const bleedW_mm = artW + bld.left + bld.right;
  const bleedH_mm = artH + bld.bot  + bld.top;
  const bleedW_pt = pt(bleedW_mm);
  const bleedH_pt = pt(bleedH_mm);

  // Posição absoluta do BleedBox no PDF fonte (pts)
  const bleedL_src = mediaRect.x + wsState.boxes.bleed.left  * PT_PER_MM;
  const bleedB_src = mediaRect.y + wsState.boxes.bleed.bot   * PT_PER_MM;

  // ── Documento de saída ───────────────────────────────────────────────────────
  const outDoc  = await PDFDocument.create();
  const outPage = outDoc.addPage([pt(sheet.w), pt(sheet.h)]);

  // Embute a página fonte clipada ao BleedBox
  const [emb] = await outDoc.embedPages([srcPage], [{
    left:   bleedL_src,
    bottom: bleedB_src,
    right:  bleedL_src + bleedW_pt,
    top:    bleedB_src + bleedH_pt,
  }]);

  const regBlack = cmyk(1, 1, 1, 1);

  // ── Posiciona cada cópia ─────────────────────────────────────────────────────
  for (const pos of positions) {
    if (!pos.rotated) {
      // ── 0° ────────────────────────────────────────────────────────────────
      // BleedBox BL na folha = TrimBox BL - sangria esquerda/inferior
      const bx = pt(pos.x - bld.left);
      const by = pt(pos.y - bld.bot);

      outPage.drawPage(emb, { x: bx, y: by, width: bleedW_pt, height: bleedH_pt });
      drawCropMarks(outPage, pos.x, pos.y, artW, artH, regBlack);

    } else {
      // ── 90° CCW ───────────────────────────────────────────────────────────
      // Após rotação 90° CCW, o BleedBox rotacionado tem: width=bleedH, height=bleedW
      // TrimBox BL no frame rotacionado: (bld.top, bld.left) desde o BleedBox BL rotacionado
      // → BleedBox BL na folha:
      //     x = pos.x - bld.top       (sangria topo vira sangria esquerda após CCW)
      //     y = pos.y - bld.left      (sangria esquerda vira sangria inferior após CCW)
      const bx = pt(pos.x - bld.top);
      const by = pt(pos.y - bld.left);

      // pdf-lib: âncora 90° CCW = BL_rotacionado + (bleedH, 0)
      outPage.drawPage(emb, {
        x:      bx + bleedH_pt,
        y:      by,
        width:  bleedW_pt,
        height: bleedH_pt,
        rotate: degrees(90),
      });
      // TrimBox rotacionado 90° CCW: w=artH, h=artW, BL em (pos.x, pos.y)
      drawCropMarks(outPage, pos.x, pos.y, artH, artW, regBlack);
    }
  }

  return outDoc.save();
}

// ── Imposição por aproveitamento ──────────────────────────────────────────────

/**
 * Marcas de corte no estilo Quite Imposing (validado contra PDFs de referência).
 *
 * Para CADA arte da grade, marca as 4 linhas do seu TrimBox:
 *   - horizontais nas alturas base/topo, saindo pelos lados esquerdo/direito;
 *   - verticais nos x esquerdo/direito, saindo por baixo/cima.
 * Offset 10 pt, comprimento 20 pt, espessura 0.3 pt (medidos da referência).
 *
 * Tudo-ou-nada: a marca só é desenhada se o espaço na direção (gap até a arte
 * vizinha, ou distância à borda da folha) comportar offset+comprimento — em
 * gaps pequenos ela é omitida, nunca encurtada, nunca invade a arte vizinha.
 * Artes vizinhas duplicam a marca na linha compartilhada (o QI faz o mesmo).
 */
// Padrões da drawImpositionMarks em pt (medidos do Quite Imposing de referência)
const IMP_MARK_OFF_PT  = 10;   // 3.53 mm
const IMP_MARK_LEN_PT  = 20;   // 7.06 mm
const IMP_MARK_WEIGHT  = 0.3;

// Sobreposição anti-costura (pt): cada cópia é desenhada ~0.25pt maior para as
// sangrias vizinhas se sobreporem na linha de corte, selando o fio branco de
// antialiasing. ~0.09mm — imperceptível e cortado fora; mantém a fidelidade QI.
const SEAM_OV = 0.25;

/**
 * Resolve markOpts → { OFF, LEN } em pontos.
 * markOpts pode ter offsetMm e/ou lengthMm; sem valor usa os padrões QI.
 */
function resolveMarkPt(markOpts = {}) {
  const OFF = markOpts.offsetMm != null ? pt(markOpts.offsetMm) : IMP_MARK_OFF_PT;
  const LEN = markOpts.lengthMm != null ? pt(markOpts.lengthMm) : IMP_MARK_LEN_PT;
  return { OFF, LEN, NEED: OFF + LEN };
}

// Comprimento MÍNIMO de uma marca ao encolher (nunca some por falta de espaço).
const IMP_MARK_MIN_PT = 2 * PT_PER_MM;   // 2 mm

/**
 * Ajusta uma marca ao espaço disponível `sp` (pt) na MARGEM externa, para que ela
 * NUNCA suma por ficar perto da borda: mantém o recuo e encolhe o comprimento;
 * se ainda não couber, reduz o recuo preservando um comprimento mínimo.
 * @returns {{off, len}|null}  null só quando não há espaço nenhum.
 */
function fitOuterTick(sp, OFF, LEN) {
  if (sp <= 1) return null;                 // sem margem real (< ~0.35 mm)
  if (sp >= OFF + LEN) return { off: OFF, len: LEN };   // cabe inteira
  const len = sp - OFF;
  if (len >= IMP_MARK_MIN_PT) return { off: OFF, len };  // encolhe só o comprimento
  const off = Math.max(0, sp - IMP_MARK_MIN_PT);         // reduz o recuo também
  return { off, len: sp - off };
}

function drawImpositionMarks(page, plan, color, markOpts = {}) {
  const { OFF, LEN, NEED } = resolveMarkPt(markOpts);
  const WEIGHT = IMP_MARK_WEIGHT;
  const { positions, artW, artH, cols, rows, sheetW, sheetH } = plan;
  const gH = pt(plan.gapH ?? plan.gap ?? 0);
  const gV = pt(plan.gapV ?? plan.gap ?? 0);

  for (const pos of positions) {
    const tx = pt(pos.trimX), ty = pt(pos.trimY);
    const tw = pt(artW), th = pt(artH);

    const outL = pos.c === 0,        outR = pos.c === cols - 1;
    const outB = pos.r === 0,        outT = pos.r === rows - 1;
    // Espaço disponível (pt) em cada direção a partir do trim desta arte
    const spL = outL ? tx                     : gH;
    const spR = outR ? pt(sheetW) - (tx + tw) : gH;
    const spB = outB ? ty                     : gV;
    const spT = outT ? pt(sheetH) - (ty + th) : gV;

    // Marca EXTERNA: encolhe até caber (nunca some). INTERNA (na calha): só se
    // couber inteira — preserva o padrão validado contra o Quite Imposing.
    const tickL = outL ? fitOuterTick(spL, OFF, LEN) : (spL >= NEED ? { off: OFF, len: LEN } : null);
    const tickR = outR ? fitOuterTick(spR, OFF, LEN) : (spR >= NEED ? { off: OFF, len: LEN } : null);
    const tickB = outB ? fitOuterTick(spB, OFF, LEN) : (spB >= NEED ? { off: OFF, len: LEN } : null);
    const tickT = outT ? fitOuterTick(spT, OFF, LEN) : (spT >= NEED ? { off: OFF, len: LEN } : null);

    // Horizontais: nas alturas do trim (base e topo), saindo p/ esquerda/direita
    for (const y of [ty, ty + th]) {
      if (tickL) page.drawLine({ start: { x: tx - tickL.off - tickL.len, y }, end: { x: tx - tickL.off, y }, thickness: WEIGHT, color });
      if (tickR) page.drawLine({ start: { x: tx + tw + tickR.off, y }, end: { x: tx + tw + tickR.off + tickR.len, y }, thickness: WEIGHT, color });
    }
    // Verticais: nos x do trim (esquerda e direita), saindo p/ baixo/cima
    for (const x of [tx, tx + tw]) {
      if (tickB) page.drawLine({ start: { x, y: ty - tickB.off - tickB.len }, end: { x, y: ty - tickB.off }, thickness: WEIGHT, color });
      if (tickT) page.drawLine({ start: { x, y: ty + th + tickT.off }, end: { x, y: ty + th + tickT.off + tickT.len }, thickness: WEIGHT, color });
    }
  }
}

/**
 * Marca de VINCO no centro de cada cópia (para livretos repetidos/impostos).
 * Traço tracejado FORA do trim, na calha entre as cópias — NUNCA entra na arte.
 * A dobra fica no centro da arte ao longo do eixo mais LARGO do spread original
 * (wideW×wideH). `rot` = a cópia foi girada 90° na folha. Só desenha o tick se
 * houver espaço (calha/margem) suficiente, como as marcas de corte.
 */
function drawFoldMarksCentered(page, pagePlan, wideW, wideH, rot, color, markOpts = {}) {
  const { OFF, LEN } = resolveMarkPt(markOpts);
  const { positions, cols, rows, sheetW, sheetH } = pagePlan;
  const gH = pt(pagePlan.gapH ?? pagePlan.gap ?? 0);
  const gV = pt(pagePlan.gapV ?? pagePlan.gap ?? 0);
  const tW = pt(pagePlan.artW), tH = pt(pagePlan.artH);
  // Dobra vertical na folha? (eixo largo horizontal). XOR com a rotação da cópia.
  const foldVertical = (wideW >= wideH) !== rot;
  const dash = [3, 2];
  for (const pos of positions) {
    const tX = pt(pos.trimX), tY = pt(pos.trimY);
    if (foldVertical) {
      const cx = tX + tW / 2;
      const spT = pos.r === rows - 1 ? pt(sheetH) - (tY + tH) : gV;
      const spB = pos.r === 0        ? tY                     : gV;
      if (spT >= OFF + LEN) page.drawLine({ start: { x: cx, y: tY + tH + OFF }, end: { x: cx, y: tY + tH + OFF + LEN }, thickness: IMP_MARK_WEIGHT, color, dashArray: dash });
      if (spB >= OFF + LEN) page.drawLine({ start: { x: cx, y: tY - OFF },      end: { x: cx, y: tY - OFF - LEN },      thickness: IMP_MARK_WEIGHT, color, dashArray: dash });
    } else {
      const cy = tY + tH / 2;
      const spL = pos.c === 0        ? tX                     : gH;
      const spR = pos.c === cols - 1 ? pt(sheetW) - (tX + tW) : gH;
      if (spL >= OFF + LEN) page.drawLine({ start: { x: tX - OFF, y: cy },      end: { x: tX - OFF - LEN, y: cy },      thickness: IMP_MARK_WEIGHT, color, dashArray: dash });
      if (spR >= OFF + LEN) page.drawLine({ start: { x: tX + tW + OFF, y: cy }, end: { x: tX + tW + OFF + LEN, y: cy }, thickness: IMP_MARK_WEIGHT, color, dashArray: dash });
    }
  }
}

/**
 * Gera PDF imposto a partir de um plano produzido por calcImpositionPlan().
 *
 * Cada cópia é desenhada com sua sangria efetiva (campo bleedL/R/T/B do pos),
 * que já incorpora a regra de compartilhamento entre vizinhos.
 * Marcas de corte nas linhas de cutX[]/cutY[].
 */
export async function generateImpositionPDF(srcBytes, wsState, plan, opts = {}) {
  srcBytes = await prepSrcBytes(srcBytes, wsState);
  const { cropMarks = true, pageFrame = false, markOpts = {} } = opts;
  const { PDFDocument, PDFName, cmyk } = window.PDFLib;
  const { artW, artH, sheetW, sheetH, positions, cols, rows } = plan;

  const { mediaRect, boxes } = wsState;

  // A grade da imposição é UMA só (célula artW×artH). Páginas na orientação
  // oposta (lote de fotos misturando deitada/em pé) estouravam a célula. Gira as
  // divergentes para a orientação da célula — no-op em docs uniformes.
  if (opts.uniformOrientation !== false) {
    srcBytes = await normalizeArtOrientation(srcBytes, artW > artH,
      { onlySwapOf: { w: pt(wsState.media.w), h: pt(wsState.media.h) } });
  }

  const srcDoc        = await PDFDocument.load(srcBytes, { ignoreEncryption: true, throwOnInvalidObject: false });
  const pageCount     = srcDoc.getPageCount();
  const cellsPerSheet = cols * rows;
  const sheetCount    = Math.ceil(pageCount / cellsPerSheet);
  const outDoc        = await PDFDocument.create();
  const regBlack      = cmyk(1, 1, 1, 1);

  // Dimensões da folha em pontos (pré-calculadas para boxes)
  const sheetWPt = pt(sheetW);
  const sheetHPt = pt(sheetH);
  // Inset mínimo de 1pt para garantir trimIsReal=true em analyzePDF,
  // evitando que detectCropMarks interprete as marcas de imposição como TrimBox da arte.
  const marginMm = Math.max(plan.margin ?? 0, 1 / PT_PER_MM);
  const marginPt = pt(marginMm);

  // Ordena posições em ordem visual: topo→baixo, esquerda→direita.
  // r maior = Y mais alto no PDF = visualmente no topo da folha.
  const visualOrder = [...positions].sort((a, b) =>
    b.r !== a.r ? b.r - a.r : a.c - b.c
  );

  // Log sempre-ativo para diagnóstico do gap (confirmar valor chegando na geração)
  log(
    `[PDFall Imposição] gap=${plan.gap}mm | grade=${cols}×${rows} | gridW=${plan.gridW?.toFixed(1)} | startX=${plan.startX?.toFixed(2)}`,
    '\n  trimX por coluna:',
    [...positions].sort((a, b) => a.c - b.c || a.r - b.r)
      .map(p => `[c${p.c}r${p.r}]=(${p.trimX.toFixed(2)},${p.trimY.toFixed(2)}) bl=${p.bleedL.toFixed(2)}/${p.bleedR.toFixed(2)}/${p.bleedT.toFixed(2)}/${p.bleedB.toFixed(2)}`)
      .join('\n    ')
  );

  logGroup('[PDFall Imposição] generateImpositionPDF');
  log(`Documento: ${pageCount} pág | Grade: ${cols}×${rows} = ${cellsPerSheet}/folha | Folhas de saída: ${sheetCount}`);

  // ── FRENTE E VERSO (duplex) ──────────────────────────────────────────────
  // Documento = 1F,1V,2F,2V,… (item i: frente = pág 2i, verso = pág 2i+1, 0-based).
  // FRENTE em ordem de leitura; VERSO na célula ESPELHADA (tombo borda LONGA =
  // espelha a coluna; borda CURTA = espelha a linha) para casar atrás após virar.
  // Front e verso usam o MESMO plano centralizado — registro perfeito.
  if (opts.duplex) {
    const flipEdge  = opts.flipEdge ?? 'long';
    const itemCount = Math.ceil(pageCount / 2);
    const pairs     = Math.ceil(itemCount / cellsPerSheet);

    const newSheet = () => {
      const op = outDoc.addPage([sheetWPt, sheetHPt]);
      try {
        const ctx = outDoc.context;
        op.node.set(PDFName.of('TrimBox'),  ctx.obj(sheetTrimArr(sheetWPt, sheetHPt)));
        op.node.set(PDFName.of('BleedBox'), ctx.obj(sheetTrimArr(sheetWPt, sheetHPt)));
      } catch (e) { console.warn('[PDFall Imposição FV] boxes:', e?.message ?? e); }
      return op;
    };
    const placeAt = async (op, pageIdx, pos) => {
      const { bleedL, bleedR, bleedT, bleedB } = pos;
      const sp = srcDoc.getPage(pageIdx);
      const { trimL, trimB, artWpt, artHpt } = resolvedSrcTrimPts(sp, wsState);
      const [emb] = await outDoc.embedPages([sp], [{
        left:   trimL - pt(bleedL),
        bottom: trimB - pt(bleedB),
        right:  trimL + artWpt + pt(bleedR),
        top:    trimB + artHpt + pt(bleedT),
      }]);
      op.drawPage(emb, {
        x: pt(pos.trimX - bleedL), y: pt(pos.trimY - bleedB),
        width: artWpt + pt(bleedL + bleedR), height: artHpt + pt(bleedT + bleedB),
      });
    };

    for (let p = 0; p < pairs; p++) {
      const front = newSheet();
      for (let cellIdx = 0; cellIdx < cellsPerSheet; cellIdx++) {
        const itemIdx = p * cellsPerSheet + cellIdx;
        if (itemIdx >= itemCount) break;
        const fp = 2 * itemIdx;
        if (fp < pageCount) await placeAt(front, fp, visualOrder[cellIdx]);
      }
      if (cropMarks) drawImpositionMarks(front, plan, regBlack, markOpts);

      const back = newSheet();
      for (let cellIdx = 0; cellIdx < cellsPerSheet; cellIdx++) {
        const itemIdx = p * cellsPerSheet + cellIdx;
        if (itemIdx >= itemCount) continue;
        const vp = 2 * itemIdx + 1;
        if (vp >= pageCount) continue;                     // item sem verso (nº ímpar)
        const rr = Math.floor(cellIdx / cols), cc = cellIdx % cols;
        const backCell = flipEdge === 'short'
          ? (rows - 1 - rr) * cols + cc                    // tombo borda curta: espelha linha
          : rr * cols + (cols - 1 - cc);                   // tombo borda longa: espelha coluna
        await placeAt(back, vp, visualOrder[backCell]);
      }
      if (cropMarks) drawImpositionMarks(back, plan, regBlack, markOpts);
    }
    logGroupEnd();
    return outDoc.save();
  }

  for (let sheet = 0; sheet < sheetCount; sheet++) {
    const outPage = outDoc.addPage([sheetWPt, sheetHPt]);

    // Definir TrimBox e BleedBox corretos para que analyzePDF use Nível 1
    // (leitura direta das boxes) em vez de Nível 2 (detectCropMarks), que
    // interpretaria as marcas de imposição como TrimBox da arte original.
    // TrimBox = área útil dentro da margem; BleedBox = MediaBox (folha inteira).
    // Caixas ZERADAS (TrimBox=BleedBox=MediaBox), padrão do Acrobat após impor —
    // o corte é pelas marcas; evita TrimBox enganoso herdado ao reabrir/reimpor.
    try {
      const ctx = outDoc.context;
      outPage.node.set(PDFName.of('TrimBox'),  ctx.obj(sheetTrimArr(sheetWPt, sheetHPt)));
      outPage.node.set(PDFName.of('BleedBox'), ctx.obj(sheetTrimArr(sheetWPt, sheetHPt)));
    } catch (e) {
      console.warn('[PDFall Imposição] Falha ao setar TrimBox/BleedBox:', e?.message ?? e);
    }

    if (sheet === 0) {
      log(
        `[PDFall Imposição] Boxes folha de saída` +
        ` | MediaBox=${sheetW.toFixed(1)}×${sheetH.toFixed(1)}mm (${sheetWPt.toFixed(0)}×${sheetHPt.toFixed(0)}pt)` +
        ` | TrimBox inset=${marginMm.toFixed(2)}mm → ${(sheetW-2*marginMm).toFixed(1)}×${(sheetH-2*marginMm).toFixed(1)}mm` +
        ` | BleedBox=MediaBox`
      );
    }

    for (let cellIdx = 0; cellIdx < cellsPerSheet; cellIdx++) {
      const srcPageIdx = sheet * cellsPerSheet + cellIdx;
      if (srcPageIdx >= pageCount) break;

      const pos = visualOrder[cellIdx];
      const { bleedL, bleedR, bleedT, bleedB } = pos;
      const srcPage = srcDoc.getPage(srcPageIdx);

      // Usa TrimBox do PDF fonte quando wsState não detectou margens,
      // evitando incluir marcas pré-existentes fora do TrimBox no output.
      const { trimL, trimB, artWpt, artHpt } = resolvedSrcTrimPts(srcPage, wsState);

      const [emb] = await outDoc.embedPages([srcPage], [{
        left:   trimL - pt(bleedL),
        bottom: trimB - pt(bleedB),
        right:  trimL + artWpt + pt(bleedR),
        top:    trimB + artHpt + pt(bleedT),
      }]);

      // SEAM_OV: mantém o canto inf-esq FIXO (posição/escala preservadas p/ a
      // fidelidade QI) e estica ~0.25pt p/ DIREITA e CIMA. Cada cópia sela a
      // costura de antialiasing com a vizinha à direita/acima; as vizinhas à
      // esquerda/abaixo selam os outros lados. O excedente é cortado fora.
      const drawX = pt(pos.trimX - bleedL);
      const drawY = pt(pos.trimY - bleedB);
      const drawW = artWpt + pt(bleedL + bleedR) + SEAM_OV;
      const drawH = artHpt + pt(bleedT + bleedB) + SEAM_OV;

      outPage.drawPage(emb, { x: drawX, y: drawY, width: drawW, height: drawH });

      if (pageFrame) {
        const fx = pt(pos.trimX), fy = pt(pos.trimY);
        const fw = pt(artW),       fh = pt(artH);
        outPage.drawLine({ start: { x: fx,    y: fy    }, end: { x: fx+fw, y: fy    }, thickness: MARK_WEIGHT_PT, color: regBlack });
        outPage.drawLine({ start: { x: fx,    y: fy+fh }, end: { x: fx+fw, y: fy+fh }, thickness: MARK_WEIGHT_PT, color: regBlack });
        outPage.drawLine({ start: { x: fx,    y: fy    }, end: { x: fx,    y: fy+fh }, thickness: MARK_WEIGHT_PT, color: regBlack });
        outPage.drawLine({ start: { x: fx+fw, y: fy    }, end: { x: fx+fw, y: fy+fh }, thickness: MARK_WEIGHT_PT, color: regBlack });
      }

      log(
        `  Folha ${sheet + 1}, célula ${cellIdx + 1}/${cellsPerSheet}: pág ${srcPageIdx + 1}` +
        ` → [c=${pos.c},r=${pos.r}] trim=(${pos.trimX.toFixed(1)},${pos.trimY.toFixed(1)})mm` +
        ` | draw=(${drawX.toFixed(0)},${drawY.toFixed(0)})pt ${drawW.toFixed(0)}×${drawH.toFixed(0)}pt`
      );
    }

    if (cropMarks) drawImpositionMarks(outPage, plan, regBlack, markOpts);
  }

  logGroupEnd();
  return outDoc.save();
}

/**
 * Gera PDF imposto com escala (a partir de calcImpositionLayout).
 * Cada cópia é escalada para caber na célula conforme scaleX/scaleY do layout.
 * Suporta múltiplas páginas-fonte: distribui uma página por célula.
 */
export async function generateScaledImpositionPDF(srcBytes, wsState, layoutResult, opts = {}) {
  srcBytes = await prepSrcBytes(srcBytes, wsState);
  const { PDFDocument, PDFName, cmyk } = window.PDFLib;
  const { cropMarks = true, pageFrame = false, markOpts = {} } = opts;
  const { positions, cols, rows, sheetW, sheetH, artW, artH, margin } = layoutResult;

  const { mediaRect, boxes } = wsState;
  const trimL_pt = mediaRect.x + boxes.trim.left * PT_PER_MM;
  const trimB_pt = mediaRect.y + boxes.trim.bot  * PT_PER_MM;
  const trimBBox = {
    left:   trimL_pt,
    bottom: trimB_pt,
    right:  trimL_pt + pt(artW),
    top:    trimB_pt + pt(artH),
  };

  const srcDoc        = await PDFDocument.load(srcBytes, { ignoreEncryption: true, throwOnInvalidObject: false });
  const pageCount     = srcDoc.getPageCount();
  const cellsPerSheet = cols * rows;
  const sheetCount    = Math.ceil(pageCount / cellsPerSheet);
  const outDoc        = await PDFDocument.create();
  const regBlack      = cmyk(1, 1, 1, 1);

  const sheetWPt  = pt(sheetW);
  const sheetHPt  = pt(sheetH);
  const marginMm  = Math.max(margin ?? 0, 1 / PT_PER_MM);
  const marginPt  = pt(marginMm);

  // Ordem visual: linha mais alta (maior Y no PDF = topo visual) primeiro, depois esquerda→direita.
  // calcImpositionLayout gera r=0 (base) → r=rows-1 (topo), c=0→cols-1 por linha.
  const visualOrder = [];
  for (let r = rows - 1; r >= 0; r--) {
    for (let c = 0; c < cols; c++) {
      visualOrder.push(positions[r * cols + c]);
    }
  }

  log(
    `[PDFall Imposição Escala] ${pageCount} pág | ${cols}×${rows} = ${cellsPerSheet}/folha | ${sheetCount} folha(s)` +
    ` | artW=${artW.toFixed(1)} artH=${artH.toFixed(1)} | sheet=${sheetW.toFixed(1)}×${sheetH.toFixed(1)}`
  );

  for (let sheet = 0; sheet < sheetCount; sheet++) {
    const outPage = outDoc.addPage([sheetWPt, sheetHPt]);
    try {
      const ctx = outDoc.context;
      outPage.node.set(PDFName.of('TrimBox'),  ctx.obj(sheetTrimArr(sheetWPt, sheetHPt)));
      outPage.node.set(PDFName.of('BleedBox'), ctx.obj(sheetTrimArr(sheetWPt, sheetHPt)));
    } catch { /* boxes opcionais */ }

    for (let cellIdx = 0; cellIdx < cellsPerSheet; cellIdx++) {
      const srcPageIdx = sheet * cellsPerSheet + cellIdx;
      if (srcPageIdx >= pageCount) break;

      const pos = visualOrder[cellIdx];
      const sx  = pos.scaleX ?? 1;
      const sy  = pos.scaleY ?? 1;

      const srcPage = srcDoc.getPage(srcPageIdx);
      const [emb]   = await outDoc.embedPages([srcPage], [trimBBox]);

      const drawW = pt(artW * sx);
      const drawH = pt(artH * sy);
      outPage.drawPage(emb, { x: pt(pos.x), y: pt(pos.y), width: drawW, height: drawH });

      if (cropMarks) drawCropMarks(outPage, pos.x, pos.y, artW * sx, artH * sy, regBlack, markOpts);

      if (pageFrame) {
        const fx = pt(pos.x), fy = pt(pos.y);
        outPage.drawLine({ start: { x: fx,    y: fy    }, end: { x: fx+drawW, y: fy    }, thickness: MARK_WEIGHT_PT, color: regBlack });
        outPage.drawLine({ start: { x: fx,    y: fy+drawH }, end: { x: fx+drawW, y: fy+drawH }, thickness: MARK_WEIGHT_PT, color: regBlack });
        outPage.drawLine({ start: { x: fx,    y: fy    }, end: { x: fx,    y: fy+drawH }, thickness: MARK_WEIGHT_PT, color: regBlack });
        outPage.drawLine({ start: { x: fx+drawW, y: fy }, end: { x: fx+drawW, y: fy+drawH }, thickness: MARK_WEIGHT_PT, color: regBlack });
      }
    }
  }

  return outDoc.save();
}

/**
 * Gera PDF imposto via wizard N-up.
 * layoutResult = resultado de calcImpositionLayout()
 *
 * Embute SOMENTE o TrimBox — nunca o MediaBox inteiro.
 * Isso evita que as margens brancas da página sobreescrevam células adjacentes
 * quando a arte é escalada para caber na célula.
 *
 * Geometria por célula:
 *   pos.x, pos.y  = BL do TrimBox escalado na folha de saída (mm)
 *   drawPage com width = artW * sx, height = artH * sy
 *   → xScale efetivo = sx, yScale efetivo = sy (verificado nos logs abaixo)
 */
export async function generateNUpPDF(srcBytes, wsState, layoutResult) {
  srcBytes = await prepSrcBytes(srcBytes, wsState);
  const { PDFDocument, cmyk } = window.PDFLib;
  const { positions, sheetW, sheetH, artW, artH } = layoutResult;

  const srcDoc  = await PDFDocument.load(srcBytes, { ignoreEncryption: true, throwOnInvalidObject: false });
  const srcPage = srcDoc.getPage((wsState.curPage || 1) - 1);

  const { mediaRect, boxes } = wsState;
  const bld = bleedOffsetsMm(wsState);

  // ── Caixa de embed: TrimBox no espaço do PDF fonte (pontos) ──────────────
  // NÃO usar o MediaBox — as margens brancas causam overflow para células vizinhas.
  const trimL_pt = mediaRect.x + boxes.trim.left * PT_PER_MM;
  const trimB_pt = mediaRect.y + boxes.trim.bot  * PT_PER_MM;
  const artW_pt  = pt(artW);
  const artH_pt  = pt(artH);

  const trimBBox = {
    left:   trimL_pt,
    bottom: trimB_pt,
    right:  trimL_pt + artW_pt,
    top:    trimB_pt + artH_pt,
  };

  const outDoc  = await PDFDocument.create();
  const outPage = outDoc.addPage([pt(sheetW), pt(sheetH)]);

  // Embute apenas o TrimBox
  const [emb] = await outDoc.embedPages([srcPage], [trimBBox]);

  // ── Log diagnóstico global ────────────────────────────────────────────────
  const srcPageW_mm = srcPage.getWidth()  / PT_PER_MM;
  const srcPageH_mm = srcPage.getHeight() / PT_PER_MM;
  logGroup('[PDFall N-Up] Início da geração');
  log('Página fonte (MediaBox):', srcPageW_mm.toFixed(1), '×', srcPageH_mm.toFixed(1), 'mm');
  log('TrimBox (artW × artH):  ', artW.toFixed(2), '×', artH.toFixed(2), 'mm');
  log('boxes.trim:             ', JSON.stringify(boxes.trim));
  log('boxes.bleed:            ', JSON.stringify(boxes.bleed));
  log('bld (extensão sangria): ', JSON.stringify({ left: bld.left.toFixed(2), right: bld.right.toFixed(2), top: bld.top.toFixed(2), bot: bld.bot.toFixed(2) }));
  log('trimBBox (pt):          ', JSON.stringify(Object.fromEntries(Object.entries(trimBBox).map(([k,v]) => [k, v.toFixed(1)]))));
  log('emb.width × emb.height: ', (emb.width ?? '?') + ' × ' + (emb.height ?? '?'), 'pt — esperado:', artW_pt.toFixed(1), '×', artH_pt.toFixed(1));
  log('Folha de saída:         ', sheetW, '×', sheetH, 'mm  /  ', pt(sheetW).toFixed(0), '×', pt(sheetH).toFixed(0), 'pt');
  log('Células:                ', positions.length);
  logGroupEnd();

  const regBlack = cmyk(1, 1, 1, 1);

  for (let i = 0; i < positions.length; i++) {
    const pos = positions[i];
    const sx  = pos.scaleX ?? 1;
    const sy  = pos.scaleY ?? 1;

    // TrimBox BL na folha de saída = pos.x, pos.y (em mm → pt)
    // Sem offset de sangria — o TrimBox começa exatamente em pos.x, pos.y
    const drawX    = pt(pos.x);
    const drawY    = pt(pos.y);
    const drawW_pt = pt(artW * sx);   // width → xScale = drawW_pt / emb.width = sx
    const drawH_pt = pt(artH * sy);   // height → yScale = drawH_pt / emb.height = sy

    const xScaleReal = emb.width  > 0 ? drawW_pt / emb.width  : sx;
    const yScaleReal = emb.height > 0 ? drawH_pt / emb.height : sy;

    log(
      `[PDFall N-Up] Célula ${i + 1}/${positions.length}:`,
      `  artFonte=${artW.toFixed(1)}×${artH.toFixed(1)}mm`,
      `  célula=${pos.cellW != null ? pos.cellW.toFixed(1)+'×'+pos.cellH.toFixed(1)+'mm' : 'n/a'}`,
      `  scaleCalc=sx${sx.toFixed(4)} sy${sy.toFixed(4)}`,
      `  scaleReal(drawPage)=x${xScaleReal.toFixed(4)} y${yScaleReal.toFixed(4)}`,
      `  artEscalada=${(artW*sx).toFixed(1)}×${(artH*sy).toFixed(1)}mm`,
      `  drawPos=(${drawX.toFixed(0)},${drawY.toFixed(0)})pt`,
      `  drawSize=${drawW_pt.toFixed(0)}×${drawH_pt.toFixed(0)}pt`
    );

    outPage.drawPage(emb, { x: drawX, y: drawY, width: drawW_pt, height: drawH_pt });
    drawCropMarks(outPage, pos.x, pos.y, artW * sx, artH * sy, regBlack);
  }

  return outDoc.save();
}

// ── N-Up: verificação e redimensionamento ─────────────────────────────────────

const mmLocal = ptVal => ptVal / PT_PER_MM;

/**
 * Verifica se todas as páginas têm exatamente o mesmo tamanho (MediaBox).
 * O redimensionamento em lote exige páginas uniformes.
 */
export async function checkPageUniformity(pdfBytes) {
  const { PDFDocument } = window.PDFLib;
  const doc   = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const count = doc.getPageCount();

  if (count === 0) return { uniform: false, pageCount: 0, reason: 'PDF sem páginas', sizes: [] };

  const sizes = [];
  for (let i = 0; i < count; i++) {
    const page = doc.getPage(i);
    const box  = page.getMediaBox();
    const w = mmLocal(box.width), h = mmLocal(box.height);
    sizes.push({ page: i + 1, w, h });
    log(`[PDFall N-Up] Página ${i + 1}: ${w.toFixed(1)} × ${h.toFixed(1)} mm`);
  }

  const ref = sizes[0];
  const EPS = 0.5; // mm
  const uniform = sizes.every(s => Math.abs(s.w - ref.w) < EPS && Math.abs(s.h - ref.h) < EPS);

  log(
    '[PDFall N-Up] Uniformidade:', uniform ? '✓' : '✗ DIVERGENTE',
    `— ${count} página(s), referência ${ref.w.toFixed(1)} × ${ref.h.toFixed(1)} mm`
  );

  return {
    uniform,
    pageCount: count,
    pageW: +ref.w.toFixed(2),
    pageH: +ref.h.toFixed(2),
    sizes,
    reason: uniform ? null : 'Páginas com tamanhos diferentes — o redimensionamento em lote exige páginas uniformes.',
  };
}

/**
 * Gera PDF com todas as páginas redimensionadas.
 * scaleType: 'fit' | 'stretch'
 *
 * Regras:
 * • A escala é calculada a partir do TrimBox (arte fechada).
 * • A sangria escala proporcionalmente (bld.left * sx, bld.top * sy, etc).
 * • O BleedBox é embedded — não o TrimBox — para que a sangria exista no render.
 * • O MediaBox de saída = BleedBox de saída (TrimBox + sangria escalada).
 * • TrimBox e BleedBox são reescritos no PDF de saída.
 * • Para fit: o TrimBox de saída pode ser menor que o target solicitado (proporcional).
 *   Para stretch: o TrimBox de saída é exatamente target.
 */
function parseHexColor(hex) {
  const h = (hex ?? '#ffffff').replace('#', '').padEnd(6, 'f');
  return {
    r: parseInt(h.slice(0, 2), 16) / 255,
    g: parseInt(h.slice(2, 4), 16) / 255,
    b: parseInt(h.slice(4, 6), 16) / 255,
  };
}

// scaleType: 'stretch' | 'letterbox' | 'cover'
// opts.borderColor:    hex string (cor de borda para letterbox, padrão '#ffffff')
// opts.preserveBleed:  boolean  (sangria escala junto com a arte, padrão true)
// opts.outputBleedMM:  number   (sangria de saída em mm por lado; 0 = usar sangria escalada)
export async function generateResizedPDF(srcBytes, wsState, targetW_mm, targetH_mm, scaleType, opts = {}) {
  srcBytes = await prepSrcBytes(srcBytes, wsState);
  const { PDFDocument, PDFName, rgb } = window.PDFLib;
  const preserveBleed  = opts.preserveBleed ?? true;
  const outputBleedMM  = opts.outputBleedMM ?? 0;

  const srcDoc    = await PDFDocument.load(srcBytes, { ignoreEncryption: true, throwOnInvalidObject: false });
  const outDoc    = await PDFDocument.create();
  const pageCount = srcDoc.getPageCount();

  // Geometria de CADA página. Em documentos de tamanhos MISTOS (imagens/PDFs
  // combinados) cada página tem MediaBox/TrimBox próprios — o analyzer entrega
  // isso em wsState.pageBoxes. Usar as caixas da página 0 para TODAS quebrava as
  // demais (arte saía menor e deslocada, fora das marcas).
  //
  // MESMA REGRA DO PREVIEW (PreviewCanvas): só usa as caixas da página quando ela
  // DIFERE em tamanho da página analisada. Numa página do mesmo tamanho vale
  // wsState.boxes — assim a edição manual na aba "Caixas" continua sendo
  // respeitada (doc uniforme = comportamento idêntico ao anterior).
  const geomFor = i => {
    // "Remover borda branca": trim detectado = conteúdo (opts.contentBoxes[i]).
    // Aplica as margens do conteúdo sobre a mediaRect REAL da página. Assim o
    // branco em volta fica FORA do trim e é recortado no embed.
    const cb = opts.contentBoxes?.[i];
    if (cb) {
      const base = wsState.pageBoxes?.[i] ?? wsState;
      const src = { media: base.media, mediaRect: base.mediaRect, boxes: cb.boxes };
      return { ...artSizeMm(src), bld: bleedOffsetsMm(src), mediaRect: src.mediaRect, boxes: src.boxes };
    }
    const pb = wsState.pageBoxes?.[i];
    const differsInSize = pb && wsState.media &&
      (Math.abs(pb.media.w - wsState.media.w) > 0.5 || Math.abs(pb.media.h - wsState.media.h) > 0.5);
    const src = differsInSize ? { ...wsState, ...pb } : wsState;
    return {
      ...artSizeMm(src),
      bld: bleedOffsetsMm(src),
      mediaRect: src.mediaRect,
      boxes: src.boxes,
    };
  };

  logGroup('[PDFall N-Up] generateResizedPDF');
  log('modo:', scaleType, '| preserveBleed:', preserveBleed, '| target:', targetW_mm, '×', targetH_mm, 'mm',
      '| páginas:', pageCount, '| caixas por página:', wsState.pageBoxes ? 'SIM' : 'não (doc uniforme)');

  const baseScaleType = scaleType;
  for (let i = 0; i < pageCount; i++) {
    // ── geometria DESTA página ──────────────────────────────────────────────
    const { artW, artH, bld, mediaRect, boxes } = geomFor(i);

    // ORIENTAÇÃO POR PÁGINA ("Manter do arquivo"): cada página recebe o alvo na
    // SUA própria orientação — foto deitada → alvo deitado, foto em pé → alvo em
    // pé. Antes a orientação era decidida uma única vez pela página 0 e aplicada
    // a todas, o que deixava o lado maior "aleatório" num lote de fotos mistas
    // (bem visível no modo "borda branca", que letterboxa o que sobra).
    let targetW = targetW_mm, targetH = targetH_mm;
    if (opts.autoOrient) {
      let rot = 0;
      try { rot = ((srcDoc.getPage(i).getRotation().angle % 360) + 360) % 360; } catch { rot = 0; }
      const land = visualOrientation(artW, artH, rot) === 'landscape';
      const mn = Math.min(targetW_mm, targetH_mm);
      const mx = Math.max(targetW_mm, targetH_mm);
      targetW = land ? mx : mn;
      targetH = land ? mn : mx;
    }
    // "Proporcional sem borda": o alvo passa a ser o CONTEÚDO escalado para caber
    // no formato pedido MANTENDO a proporção (fit). A página de saída fica do
    // tamanho do conteúdo (ex.: A4 → 297×167mm), não do formato exato — assim não
    // distorce nem sobra borda. (Antes preenchia/forçava o formato = distorcia.)
    // "Manter" em documento de tamanhos MISTOS: cada página mantém o PRÓPRIO
    // tamanho (escala 1×) — antes todas viravam o tamanho da página 0.
    if (opts.keepSize && artW > 0 && artH > 0) {
      targetW = artW;
      targetH = artH;
    }
    if (opts.noBorder && artW > 0 && artH > 0) {
      const s = Math.min(targetW / artW, targetH / artH);
      targetW = artW * s;
      targetH = artH * s;
    }

    // Bboxes fonte em coordenadas PDF (pts)
    const srcBleedW = artW + bld.left + bld.right;
    const srcBleedH = artH + bld.top  + bld.bot;
    const srcBleedL = mediaRect.x + boxes.bleed.left * PT_PER_MM;
    const srcBleedB = mediaRect.y + boxes.bleed.bot  * PT_PER_MM;
    const srcBleedBBox = {
      left:   srcBleedL,
      bottom: srcBleedB,
      right:  srcBleedL + pt(srcBleedW),
      top:    srcBleedB + pt(srcBleedH),
    };
    const srcTrimL = srcBleedL + pt(bld.left);
    const srcTrimB = srcBleedB + pt(bld.bot);
    const srcTrimBBox = {
      left:   srcTrimL,
      bottom: srcTrimB,
      right:  srcTrimL + pt(artW),
      top:    srcTrimB + pt(artH),
    };

    // Escala desta página para o alvo
    // SOBRA FINA no "Proporcional": se a borda branca que sobraria for de até
    // opts.fillTolMM por lado (padrão da Dayall: 2 mm), estica só o necessário
    // para encher o formato — sem fio branco e sem cortar conteúdo. Sobra maior:
    // mantém a borda, ou preenche cortando se o usuário confirmou (fillLarge).
    let scaleType = baseScaleType;
    if (scaleType === 'letterbox' && artW > 0 && artH > 0) {
      const s0 = Math.min(targetW / artW, targetH / artH);
      const gap = Math.max((targetW - artW * s0) / 2, (targetH - artH * s0) / 2);
      if (gap > 0.01) {
        if (gap <= (opts.fillTolMM ?? 0)) scaleType = 'stretch';
        else if (opts.fillLarge === 'cover') scaleType = 'cover';
      }
    }

    let sx, sy, s = 1;
    if (scaleType === 'stretch') {
      sx = artW > 0 ? targetW / artW : 1;
      sy = artH > 0 ? targetH / artH : 1;
    } else if (scaleType === 'letterbox') {
      s  = Math.min(artW > 0 ? targetW / artW : 1, artH > 0 ? targetH / artH : 1);
      sx = s; sy = s;
    } else { // cover
      s  = Math.max(artW > 0 ? targetW / artW : 1, artH > 0 ? targetH / artH : 1);
      sx = s; sy = s;
    }

    // Sangria de saída além do TrimBox (mm)
    const scaledBleed = computeScaledBleed(scaleType, artW, artH, targetW, targetH, bld, preserveBleed);
    const outBleed = outputBleedMM > 0
      ? { left: outputBleedMM, right: outputBleedMM, top: outputBleedMM, bot: outputBleedMM }
      : scaledBleed;
    const bleedTotalW = outBleed.left + targetW + outBleed.right;
    const bleedTotalH = outBleed.bot  + targetH + outBleed.top;

    // Geometria da página de saída — sem margens de marcas de corte
    const pageW_pt = pt(bleedTotalW);
    const pageH_pt = pt(bleedTotalH);
    const blL   = 0;
    const blB   = 0;
    const blR   = pt(bleedTotalW);
    const blT   = pt(bleedTotalH);
    const trimX = pt(outBleed.left);
    const trimY = pt(outBleed.bot);
    const trimR = trimX + pt(targetW);
    const trimT = trimY + pt(targetH);

    log(`  p${i + 1}: arte ${artW.toFixed(2)}×${artH.toFixed(2)}mm →`,
        scaleType === 'stretch' ? `sx ${sx.toFixed(4)} sy ${sy.toFixed(4)}` : `s ${s.toFixed(4)}`,
        `| saída ${bleedTotalW.toFixed(2)}×${bleedTotalH.toFixed(2)}mm`);

    const srcPage = srcDoc.getPage(i);
    const outPage = outDoc.addPage([pageW_pt, pageH_pt]);

    if (scaleType === 'stretch') {
      if (preserveBleed) {
        // Embed BleedBox completo — sangria visível além do TrimBox
        const [emb] = await outDoc.embedPages([srcPage], [srcBleedBBox]);
        outPage.drawPage(emb, { x: blL, y: blB, width: blR - blL, height: blT - blB });
      } else {
        // Embed só o TrimBox — sem sangria na saída
        const [emb] = await outDoc.embedPages([srcPage], [srcTrimBBox]);
        outPage.drawPage(emb, { x: trimX, y: trimY, width: trimR - trimX, height: trimT - trimY });
      }

    } else if (scaleType === 'letterbox') {
      // Fundo preenchido com a cor de borda (só na área do TrimBox)
      const bg = parseHexColor(opts.borderColor ?? '#ffffff');
      outPage.drawRectangle({
        x: trimX, y: trimY, width: trimR - trimX, height: trimT - trimY,
        color: rgb(bg.r, bg.g, bg.b),
        borderWidth: 0,
      });
      // Arte centralizada dentro do TrimBox
      const scaledArtW = pt(artW * s);
      const scaledArtH = pt(artH * s);
      const artOffX = ((trimR - trimX) - scaledArtW) / 2;
      const artOffY = ((trimT - trimY) - scaledArtH) / 2;
      if (preserveBleed) {
        // Embed BleedBox — sangria pode extravasar o TrimBox nos eixos justos
        const [emb] = await outDoc.embedPages([srcPage], [srcBleedBBox]);
        outPage.drawPage(emb, {
          x:      trimX + artOffX - pt(bld.left * s),
          y:      trimY + artOffY - pt(bld.bot  * s),
          width:  pt(srcBleedW * s),
          height: pt(srcBleedH * s),
        });
      } else {
        // Embed só TrimBox — arte centralizada, sem sangria
        const [emb] = await outDoc.embedPages([srcPage], [srcTrimBBox]);
        outPage.drawPage(emb, {
          x: trimX + artOffX, y: trimY + artOffY,
          width: scaledArtW,  height: scaledArtH,
        });
      }

    } else { // cover — preserveBleed não afeta (crop já limita ao TrimBox)
      const srcTrimCX = srcTrimL + pt(artW) / 2;
      const srcTrimCY = srcTrimB + pt(artH) / 2;
      const halfVisW  = pt(targetW / s) / 2;
      const halfVisH  = pt(targetH / s) / 2;
      const coverBBox = {
        left:   srcTrimCX - halfVisW,
        right:  srcTrimCX + halfVisW,
        bottom: srcTrimCY - halfVisH,
        top:    srcTrimCY + halfVisH,
      };
      const [emb] = await outDoc.embedPages([srcPage], [coverBBox]);
      outPage.drawPage(emb, { x: trimX, y: trimY, width: trimR - trimX, height: trimT - trimY });
    }

    try {
      const node = outPage.node;
      const ctx  = node.context;
      node.set(PDFName.of('BleedBox'), ctx.obj([blL,   blB,   blR,   blT  ]));
      node.set(PDFName.of('TrimBox'),  ctx.obj([trimX, trimY, trimR, trimT ]));
    } catch (e) {
      console.warn('[PDFall N-Up] Falha ao reescrever TrimBox/BleedBox:', e?.message ?? e);
    }
  }

  logGroupEnd();
  return outDoc.save();
}

/**
 * Normaliza o TrimBox (e BleedBox) de CADA página para = MediaBox (página
 * inteira = arte). Usado no encaixe de tamanhos mistos: cada arquivo é tratado
 * como a arte fechada, ignorando TrimBox embutido (que pode vir errado/no meio)
 * ou o trim detectado de outra página. Assim a sangria e as marcas ficam ao
 * redor da página inteira de cada arte, no seu próprio tamanho.
 * @param {Uint8Array} srcBytes
 * @returns {Promise<Uint8Array>}
 */
/**
 * Uniformiza a ORIENTAÇÃO das artes girando 90° as páginas divergentes.
 *
 * Numa imposição a grade é UMA só: uma foto deitada no meio de um lote retrato
 * (ou vice-versa) estoura a célula e quebra o encaixe. Aqui giramos apenas as
 * divergentes — a arte continua correta, só fica deitada no papel (é o padrão de
 * foto 10×15: o print tem sempre o mesmo tamanho físico).
 *
 * O giro é FÍSICO (redesenha o conteúdo), não via /Rotate — `embedPages`, usado
 * por toda a imposição, ignora /Rotate. TrimBox/BleedBox são remapeados junto.
 *
 * @param {Uint8Array} srcBytes
 * @param {boolean} wantLandscape  orientação desejada (true = deitada)
 * @param {object} [opts]
 * @param {{w:number,h:number}} [opts.onlySwapOf]  em PTS. Se informado, gira APENAS
 *   páginas que sejam essa medida TROCADA (a mestre girada). Páginas de tamanho
 *   realmente diferente ficam intactas — elas têm comportamento próprio validado
 *   contra o Quite Imposing (grade própria alinhada ao topo, ver
 *   calcStepRepeatSubPlan) e NÃO podem ser giradas.
 * @param {number} [opts.eps]  tolerância em pts (padrão 1.5)
 * @returns {Promise<Uint8Array>} bytes originais se nada precisou girar
 */
export async function normalizeArtOrientation(srcBytes, wantLandscape, opts = {}) {
  const { onlySwapOf = null, eps = 1.5 } = opts;
  const { PDFDocument, degrees } = window.PDFLib;
  const src = await PDFDocument.load(srcBytes.slice(0), { ignoreEncryption: true, throwOnInvalidObject: false });
  const n = src.getPageCount();

  // Quadrado (w≈h) nunca gira — não há orientação a corrigir.
  const toRotate = new Set();
  for (let i = 0; i < n; i++) {
    const mb = src.getPage(i).getMediaBox();
    if (Math.abs(mb.width - mb.height) <= 0.5) continue;
    if ((mb.width > mb.height) === wantLandscape) continue;   // já está certa
    if (onlySwapOf &&
        !(Math.abs(mb.width - onlySwapOf.h) <= eps && Math.abs(mb.height - onlySwapOf.w) <= eps)) {
      continue;   // tamanho diferente (não é a mestre girada) → preserva o QI
    }
    toRotate.add(i);
  }
  if (toRotate.size === 0) return srcBytes;   // custo zero no caso uniforme

  log(`[PDFall Imposição] uniformizando orientação: girando ${toRotate.size} de ${n} página(s) para ${wantLandscape ? 'paisagem' : 'retrato'}`);

  const out = await PDFDocument.create();
  for (let i = 0; i < n; i++) {
    if (!toRotate.has(i)) {
      const [cp] = await out.copyPages(src, [i]);
      out.addPage(cp);
      continue;
    }
    const p  = src.getPage(i);
    const mb = p.getMediaBox();

    // Página com dimensões trocadas; ponto (u,v) da fonte → (mb.height - v, u).
    const np = out.addPage([mb.height, mb.width]);
    const [emb] = await out.embedPages([p], [{
      left: mb.x, bottom: mb.y, right: mb.x + mb.width, top: mb.y + mb.height,
    }]);
    np.drawPage(emb, { x: mb.height, y: 0, rotate: degrees(90) });

    const remap = box => {
      const u0 = box.x - mb.x, v0 = box.y - mb.y;
      const u1 = u0 + box.width, v1 = v0 + box.height;
      return { x: mb.height - v1, y: u0, width: v1 - v0, height: u1 - u0 };
    };
    for (const [get, set] of [['getTrimBox', 'setTrimBox'], ['getBleedBox', 'setBleedBox']]) {
      try {
        const b = p[get]();
        if (b) { const r = remap(b); np[set](r.x, r.y, r.width, r.height); }
      } catch { /* página sem essa caixa */ }
    }
  }
  return out.save();
}

export async function setFullPageTrim(srcBytes) {
  const { PDFDocument } = window.PDFLib;
  const doc = await PDFDocument.load(srcBytes.slice(0), { ignoreEncryption: true, throwOnInvalidObject: false });
  for (const p of doc.getPages()) {
    const mb = p.getMediaBox();
    try {
      p.setTrimBox(mb.x, mb.y, mb.width, mb.height);
      p.setBleedBox(mb.x, mb.y, mb.width, mb.height);
    } catch (e) {
      console.warn('[PDFall] setFullPageTrim: não foi possível normalizar caixas:', e?.message ?? e);
    }
  }
  return doc.save();
}

/**
 * GANG de TAMANHOS DIFERENTES — encaixe simples.
 * Cada página do PDF de entrada é um BLOCO fechado (arte + marcas já embutidas)
 * e é colocada, no seu tamanho natural, numa folha, em linhas (esquerda→direita),
 * quebrando linha/folha conforme o espaço. Sem escala, sem grade por célula, sem
 * cálculo complexo — como o Luiz pediu ("considerar o arquivo como um todo e ir
 * jogando dentro de uma folha").
 *
 * NÃO desenha marcas nem redimensiona: o que já está na página é preservado. Se
 * o usuário quiser marcas, prepara cada arquivo com as marcas antes (a página já
 * vira o bloco final). Blocos maiores que a folha vão sozinhos numa folha (aviso).
 *
 * @param {Uint8Array} srcBytes
 * @param {object} opts  { sheetW, sheetH (mm), margin (mm), gap (mm) }
 * @returns {Promise<Uint8Array>}
 */
export async function generateGangImpositionPDF(srcBytes, opts = {}) {
  const { PDFDocument } = window.PDFLib;
  const { sheetW = 320, sheetH = 450, margin = 5, gap = 3 } = opts;

  const srcDoc = await PDFDocument.load(srcBytes, { ignoreEncryption: true, throwOnInvalidObject: false });
  const outDoc = await PDFDocument.create();
  const n = srcDoc.getPageCount();
  if (n === 0) return outDoc.save();

  const sheetWPt = pt(sheetW), sheetHPt = pt(sheetH);
  const marginPt = pt(margin), gapPt = pt(gap);
  const availW = Math.max(1, sheetWPt - 2 * marginPt);
  const availH = Math.max(1, sheetHPt - 2 * marginPt);

  // Cada bloco = MediaBox da página (arte + marcas já embutidas)
  const srcPages = [];
  const blocks = [];
  for (let i = 0; i < n; i++) {
    const p = srcDoc.getPage(i);
    const mb = p.getMediaBox();
    srcPages.push(p);
    blocks.push({ w: mb.width, h: mb.height });
  }

  const placements = packGang(blocks, availW, availH, gapPt);
  const sheetCount = placements.reduce((m, pl) => Math.max(m, pl.sheet), 0) + 1;

  const embedded = await outDoc.embedPages(srcPages);
  const outPages = [];
  for (let s = 0; s < sheetCount; s++) outPages.push(outDoc.addPage([sheetWPt, sheetHPt]));

  let overflowCount = 0;
  for (const pl of placements) {
    if (pl.overflow) overflowCount++;
    const outPage = outPages[pl.sheet];
    // x,y são canto inf-esq DENTRO da área útil → soma a margem da folha
    outPage.drawPage(embedded[pl.i], {
      x: marginPt + pl.x,
      y: marginPt + pl.y,
      width: pl.w,
      height: pl.h,
    });
  }
  if (overflowCount > 0) {
    console.warn(`[PDFall Gang] ${overflowCount} bloco(s) maior(es) que a folha — colocado(s) sozinho(s), pode(m) exceder a borda.`);
  }

  return outDoc.save();
}

/**
 * Passada FINAL que adiciona marcas de corte a um PDF já redimensionado
 * (e, opcionalmente, já com sangria). Lê o TrimBox de cada página, amplia a
 * MediaBox o suficiente para as marcas caberem FORA da arte (respeitando a
 * sangria existente) e desenha as marcas nas 4 linhas do TrimBox reusando a
 * função validada drawImpositionMarks (offset 10pt, comp. 20pt, esp. 0.3pt,
 * cor de registro CMYK 1/1/1/1).
 *
 * Independente do modo de escala (esticar/proporcional/cortar): as marcas
 * seguem SEMPRE o TrimBox de saída, então saem corretas nos três.
 *
 * @param {Uint8Array} srcBytes  PDF redimensionado (TrimBox definido por página)
 * @param {object} [markOpts]    { offsetMm?, lengthMm? } — padrão QI
 * @returns {Promise<Uint8Array>}
 */
export async function addCropMarks(srcBytes, markOpts = {}) {
  const { PDFDocument, PDFName, cmyk } = window.PDFLib;
  const { NEED } = resolveMarkPt(markOpts);
  const regBlack = cmyk(1, 1, 1, 1);

  const srcDoc = await PDFDocument.load(srcBytes, { ignoreEncryption: true, throwOnInvalidObject: false });
  const outDoc = await PDFDocument.create();
  const n = srcDoc.getPageCount();

  for (let i = 0; i < n; i++) {
    const srcPage = srcDoc.getPage(i);
    const mb = srcPage.getMediaBox();
    let tb; try { tb = srcPage.getTrimBox(); } catch { tb = null; }
    let bb; try { bb = srcPage.getBleedBox(); } catch { bb = null; }
    // Sem TrimBox real → nada a marcar; copia a página como está.
    const hasTrim = tb && (Math.abs(tb.width - mb.width) > 0.5 || Math.abs(tb.height - mb.height) > 0.5
                            || Math.abs(tb.x - mb.x) > 0.5 || Math.abs(tb.y - mb.y) > 0.5);
    const trim = hasTrim ? tb : { x: mb.x, y: mb.y, width: mb.width, height: mb.height };

    // Espaço do TrimBox até a borda da MediaBox atual (= área de sangria/margem)
    const spaceL = trim.x - mb.x;
    const spaceR = (mb.x + mb.width)  - (trim.x + trim.width);
    const spaceB = trim.y - mb.y;
    const spaceT = (mb.y + mb.height) - (trim.y + trim.height);
    // Margem extra além da MediaBox para a marca caber. Usamos NEED + FOLGA:
    // drawImpositionMarks só desenha se o espaço for >= NEED (regra tudo-ou-nada),
    // e sem folga o espaço fica EXATAMENTE em NEED — o arredondamento de ponto
    // flutuante às vezes reprovava a marca (ela sumia). A folga garante que as
    // marcas SEMPRE caibam e sejam desenhadas.
    const NEED_PAD = NEED + 2; // ~0.7 mm de folga
    const addL = Math.max(0, NEED_PAD - spaceL);
    const addR = Math.max(0, NEED_PAD - spaceR);
    const addB = Math.max(0, NEED_PAD - spaceB);
    const addT = Math.max(0, NEED_PAD - spaceT);

    const newW = mb.width + addL + addR;
    const newH = mb.height + addB + addT;
    const outPage = outDoc.addPage([newW, newH]);

    // Reembute a página inteira (MediaBox) deslocada para abrir a margem das marcas
    const [emb] = await outDoc.embedPages([srcPage],
      [{ left: mb.x, bottom: mb.y, right: mb.x + mb.width, top: mb.y + mb.height }]);
    outPage.drawPage(emb, { x: addL, y: addB, width: mb.width, height: mb.height });

    // TrimBox reposicionado dentro da nova página
    const ntX = addL + (trim.x - mb.x);
    const ntY = addB + (trim.y - mb.y);

    const plan = {
      positions: [{ c: 0, r: 0, trimX: ntX / PT_PER_MM, trimY: ntY / PT_PER_MM }],
      artW: trim.width / PT_PER_MM, artH: trim.height / PT_PER_MM,
      cols: 1, rows: 1,
      sheetW: newW / PT_PER_MM, sheetH: newH / PT_PER_MM,
      gapH: 0, gapV: 0,
    };
    drawImpositionMarks(outPage, plan, regBlack, markOpts);

    // Reescreve as caixas na nova página
    try {
      const node = outPage.node, ctx = node.context;
      node.set(PDFName.of('TrimBox'), ctx.obj([ntX, ntY, ntX + trim.width, ntY + trim.height]));
      if (bb) {
        const nbL = addL + (bb.x - mb.x), nbB = addB + (bb.y - mb.y);
        node.set(PDFName.of('BleedBox'), ctx.obj([nbL, nbB, nbL + bb.width, nbB + bb.height]));
      }
    } catch (e) {
      console.warn('[PDFall marcas] Falha ao reescrever caixas:', e?.message ?? e);
    }
  }

  return outDoc.save();
}

/**
 * Gera PDF recortado ao BleedBox (TrimBox + sangria).
 * O MediaBox de saída = BleedBox. TrimBox e BleedBox são reescritos nos metadados.
 * pageIndices: array 0-based de páginas a incluir. Se omitido, inclui todas.
 *
 * Debug: console.log mostra TrimBox, sangria por lado e BleedBox resultante.
 */
export async function generateCroppedPDF(srcBytes, wsState, pageIndices) {
  srcBytes = await prepSrcBytes(srcBytes, wsState);
  const { PDFDocument, PDFName } = window.PDFLib;

  // Margens (mm, a partir do MediaBox) de CADA página. Página do MESMO tamanho
  // da analisada usa state.boxes (edição da aba Caixas); página de outro
  // tamanho usa a caixa efetiva dela (margens do usuário sobre o PRÓPRIO
  // tamanho, ou as caixas do arquivo). Antes, TODAS eram cortadas no retângulo
  // da página 1 — em documentos de tamanhos variados saíam erradas.
  const eff = effectivePageBoxes(wsState);
  const boxesFor = i => {
    const pb = eff[i];
    const differs = pb && wsState.media &&
      (Math.abs(pb.media.w - wsState.media.w) > 0.5 || Math.abs(pb.media.h - wsState.media.h) > 0.5);
    return differs ? pb.boxes : wsState.boxes;
  };

  const srcDoc    = await PDFDocument.load(srcBytes, { ignoreEncryption: true, throwOnInvalidObject: false });
  const outDoc    = await PDFDocument.create();
  const pageCount = srcDoc.getPageCount();
  const indices   = pageIndices ?? Array.from({ length: pageCount }, (_, i) => i);

  logGroup('[PDFall Crop] Aplicando corte');
  for (const i of indices) {
    if (i < 0 || i >= pageCount) continue;
    const srcPage = srcDoc.getPage(i);
    const mb = srcPage.getMediaBox();
    const bx = boxesFor(i);
    const t = bx.trim, b = bx.bleed;
    const mW = mmLocal(mb.width), mH = mmLocal(mb.height);
    const artW = Math.max(0.5, mW - t.left - t.right);
    const artH = Math.max(0.5, mH - t.top - t.bot);
    const bld = {
      left:  Math.max(0, t.left  - b.left),
      right: Math.max(0, t.right - b.right),
      top:   Math.max(0, t.top   - b.top),
      bot:   Math.max(0, t.bot   - b.bot),
    };
    const bleedW = artW + bld.left + bld.right;
    const bleedH = artH + bld.top  + bld.bot;
    const srcBleedL = mb.x + b.left * PT_PER_MM;
    const srcBleedB = mb.y + b.bot  * PT_PER_MM;
    const srcBleedBBox = {
      left: srcBleedL, bottom: srcBleedB,
      right: srcBleedL + pt(bleedW), top: srcBleedB + pt(bleedH),
    };
    const trimX = pt(bld.left), trimY = pt(bld.bot);
    log(`pág ${i + 1}: corte ${artW.toFixed(2)}×${artH.toFixed(2)}mm, sangria ↑${bld.top.toFixed(2)} ↓${bld.bot.toFixed(2)} ←${bld.left.toFixed(2)} →${bld.right.toFixed(2)}`);

    const [emb]   = await outDoc.embedPages([srcPage], [srcBleedBBox]);
    const outPage = outDoc.addPage([pt(bleedW), pt(bleedH)]);
    outPage.drawPage(emb, { x: 0, y: 0, width: pt(bleedW), height: pt(bleedH) });
    try {
      const node = outPage.node, ctx = node.context;
      node.set(PDFName.of('MediaBox'), ctx.obj([0, 0, pt(bleedW), pt(bleedH)]));
      node.set(PDFName.of('BleedBox'), ctx.obj([0, 0, pt(bleedW), pt(bleedH)]));
      node.set(PDFName.of('TrimBox'),  ctx.obj([trimX, trimY, trimX + pt(artW), trimY + pt(artH)]));
    } catch (e) {
      console.warn('[PDFall Crop] Falha ao reescrever caixas:', e?.message ?? e);
    }
  }
  logGroupEnd();

  return outDoc.save();
}

// applyRotationsToPDF e reorderPages foram movidas para ./pageOps.js — usadas no
// fluxo de upload, ficam fora do motor pesado para não pesar o bundle inicial.

export function downloadPDF(bytes, filename = 'imposto.pdf') {
  if (!bytes || bytes.byteLength === 0) {
    throw new Error('PDF vazio — nada para baixar');
  }
  const blob = new Blob([bytes], { type: 'application/pdf' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href     = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 200);
}

// ══ Step & Repeat ══════════════════════════════════════════════════════════════

/**
 * Gera o PDF do Step & Repeat a partir de um plano de calcStepRepeatPlan().
 *
 * Modos (opts.pagesMode):
 *   'all'     (padrão) — CADA página do documento gera sua própria folha com as
 *              cópias daquela página (comportamento do Quite Imposing, validado
 *              contra PDF de referência).
 *   'current' — somente a página atual, uma única folha.
 *
 * Páginas com tamanho DIFERENTE do mestre (documentos não uniformes) recebem
 * sub-plano próprio dentro da mesma área de layout, alinhado ao topo
 * (calcStepRepeatSubPlan) — fidelidade observada na referência: página avulsa
 * maior ganhou 1 cópia com o topo na mesma linha do bloco das demais folhas.
 *
 * Sangria compartilhada clipada + marcas nas linhas de corte + boxes de saída.
 */
export async function generateStepRepeatPDF(srcBytes, wsState, plan, opts = {}) {
  srcBytes = await prepSrcBytes(srcBytes, wsState);
  const { pagesMode = 'all', cropMarks = true, markOpts = {}, keepSource = false } = opts;
  const { PDFDocument, PDFName, cmyk, degrees } = window.PDFLib;
  if (typeof degrees !== 'function') throw new Error('pdf-lib não carregou corretamente — recarregue a página (degrees indisponível).');
  const { sheetW, sheetH, rotated, margin } = plan;
  const { media } = wsState;

  // Uniformiza a orientação das artes ANTES de repetir. Páginas na orientação
  // oposta à mestre não batem com `isMaster` e caem em calcStepRepeatSubPlan,
  // que refaz a grade com o tamanho CRU da página (sem girar): uma mestre
  // 150×100 dá 4×2=8 por folha, enquanto uma 100×150 na mesma área dá 3×2=6 —
  // era a folha que vinha "com 6 em vez de 8". Girando as divergentes, todas
  // viram mestre e usam o plano cheio. No-op em documentos uniformes.
  if (opts.uniformOrientation !== false) {
    srcBytes = await normalizeArtOrientation(srcBytes, media.w > media.h,
      { onlySwapOf: { w: pt(media.w), h: pt(media.h) } });
  }

  const srcDoc    = await PDFDocument.load(srcBytes, { ignoreEncryption: true, throwOnInvalidObject: false });
  const pageCount = srcDoc.getPageCount();
  const pageIdxs  = pagesMode === 'current'
    ? [(wsState.curPage || 1) - 1]
    : Array.from({ length: pageCount }, (_, i) => i);

  const outDoc   = await PDFDocument.create();
  const sheetWPt = pt(sheetW), sheetHPt = pt(sheetH);
  const regBlack = cmyk(1, 1, 1, 1);

  const marginMm = Math.max(margin ?? 0, 1 / PT_PER_MM);
  const marginPt = pt(marginMm);

  const EPS = 0.5; // mm — tolerância p/ considerar a página igual ao mestre

  for (const pageIdx of pageIdxs) {
    const srcPage = srcDoc.getPage(pageIdx);
    const pW = srcPage.getWidth()  / PT_PER_MM;
    const pH = srcPage.getHeight() / PT_PER_MM;
    const isMaster = Math.abs(pW - media.w) < EPS && Math.abs(pH - media.h) < EPS;

    const pagePlan = isMaster
      ? plan
      : calcStepRepeatSubPlan(plan, pW, pH);

    const outPage = outDoc.addPage([sheetWPt, sheetHPt]);
    // Caixas ZERADAS (TrimBox=BleedBox=MediaBox), padrão do Acrobat após impor:
    // a folha imposta não tem um "trim de arte" — o corte é pelas marcas. Assim
    // ao reabrir/reimpor não fica um TrimBox enganoso herdado da folha.
    try {
      const ctx = outDoc.context;
      outPage.node.set(PDFName.of('TrimBox'),  ctx.obj(sheetTrimArr(sheetWPt, sheetHPt)));
      outPage.node.set(PDFName.of('BleedBox'), ctx.obj(sheetTrimArr(sheetWPt, sheetHPt)));
    } catch (e) {
      console.warn('[PDFall Step&Repeat] Falha ao setar boxes:', e?.message ?? e);
    }

    // Cache de embeds por assinatura de sangria (por página)
    const embCache = new Map();
    const getEmb = async pos => {
      const key = `${pos.bleedL},${pos.bleedR},${pos.bleedT},${pos.bleedB}`;
      if (embCache.has(key)) return embCache.get(key);

      let box;
      if (keepSource) {
        // Repete a PÁGINA INTEIRA (MediaBox) preservando as marcas já embutidas
        // (booklet). Sem recorte no trim, sem sangria.
        box = { left: 0, bottom: 0, right: srcPage.getWidth(), top: srcPage.getHeight() };
      } else if (isMaster) {
        // Recorte trim+sangria em coordenadas da FONTE (remapeado se rotacionado CCW).
        // resolvedSrcTrimPts usa TrimBox do PDF quando wsState não detectou margens,
        // evitando incluir marcas pré-existentes no output.
        const { trimL, trimB, artWpt, artHpt } = resolvedSrcTrimPts(srcPage, wsState);
        const exp = rotated
          ? { left: pos.bleedB, bottom: pos.bleedR, right: pos.bleedT, top: pos.bleedL }
          : { left: pos.bleedL, bottom: pos.bleedB, right: pos.bleedR, top: pos.bleedT };
        box = {
          left:   trimL - pt(exp.left),
          bottom: trimB - pt(exp.bottom),
          right:  trimL + artWpt + pt(exp.right),
          top:    trimB + artHpt + pt(exp.top),
        };
      } else {
        // Página divergente: MediaBox inteira, sem sangria
        box = { left: 0, bottom: 0, right: srcPage.getWidth(), top: srcPage.getHeight() };
      }
      const [emb] = await outDoc.embedPages([srcPage], [box]);
      const embW = box.right - box.left;
      const embH = box.top - box.bottom;
      const entry = { emb, embW, embH };
      embCache.set(key, entry);
      return entry;
    };

    const pageRotated = isMaster ? rotated : false;

    // Sela a costura entre cópias: canto inf-esq FIXO, estica só p/ direita/cima
    // (no keepSource a folha é preservada exata, sem inflar).
    const ov = keepSource ? 0 : SEAM_OV;
    for (const pos of pagePlan.positions) {
      const { emb, embW, embH } = await getEmb(pos);
      const fx = pt(pos.trimX - pos.bleedL);
      const fy = pt(pos.trimY - pos.bleedB);
      if (!pageRotated) {
        outPage.drawPage(emb, { x: fx, y: fy, width: embW + ov, height: embH + ov });
      } else {
        outPage.drawPage(emb, { x: fx + embH + ov, y: fy, width: embW + ov, height: embH + ov, rotate: degrees(90) });
      }
    }

    // keepSource preserva as marcas embutidas — não desenha marcas novas.
    if (cropMarks && !keepSource) drawImpositionMarks(outPage, pagePlan, regBlack, markOpts);
  }

  return outDoc.save();
}

// ══ Booklet (saddle-stitch, 2-up) ══════════════════════════════════════════════

/**
 * Gera o PDF de caderno (dobra e grampo) a partir dos spreads de
 * calcBookletSpreads(). Cada spread vira uma página de saída, 2-up a 100%.
 *
 * Fidelidade ao Quite Imposing (validada contra PDF de referência):
 * • Documentos NÃO uniformes são aceitos — cada página usa o próprio tamanho.
 * • Cada página é encostada na LOMBADA horizontalmente e centralizada
 *   VERTICALMENTE pelo próprio tamanho (pág. 297×317,5 na ref.: y = 15 ✓).
 * • O par é posicionado pela página mais LARGA: lombada = centro da folha.
 * • Sangria: lados externos cheios, 0 na lombada — apenas para páginas que
 *   casam com o tamanho mestre (onde o TrimBox definido se aplica).
 * • Creep desloca o conteúdo das folhas internas em direção à lombada.
 */
export async function generateBookletPDF(srcBytes, wsState, booklet, opts = {}) {
  srcBytes = await prepSrcBytes(srcBytes, wsState);
  const { PDFDocument, PDFName, cmyk } = window.PDFLib;
  const {
    sheetW, sheetH,
    margin    = 15,
    creep     = 0,
    cropMarks = true,
    foldMark  = true,     // marca de vinco na lombada (ref da dobra) — padrão ON
    markOpts  = {},
  } = opts;

  const { artW, artH } = artSizeMm(wsState);
  const bld = bleedOffsetsMm(wsState);

  const srcDoc = await PDFDocument.load(srcBytes, { ignoreEncryption: true, throwOnInvalidObject: false });
  const { media, mediaRect, boxes } = wsState;
  const srcTrimL = mediaRect.x + boxes.trim.left * PT_PER_MM;
  const srcTrimB = mediaRect.y + boxes.trim.bot  * PT_PER_MM;

  const outDoc   = await PDFDocument.create();
  const regBlack = cmyk(1, 1, 1, 1);
  const sheetWPt = pt(sheetW), sheetHPt = pt(sheetH);

  const spineX = sheetW / 2;               // lombada no centro da folha
  const EPS = 0.5;

  const { spreads, sheetCount } = booklet;

  // Dimensões (mm) de cada página fonte — usa art dimensions para páginas "master"
  // (cobre o caso em que os bytes vêm de autoBleed e media > art por causa da sangria)
  const pageDims = i => {
    const p = srcDoc.getPage(i - 1);
    const pW = p.getWidth() / PT_PER_MM, pH = p.getHeight() / PT_PER_MM;
    const EPS = 0.5;
    if (Math.abs(pW - media.w) < EPS && Math.abs(pH - media.h) < EPS) return { w: artW, h: artH };
    return { w: pW, h: pH };
  };

  // Retângulo do par (pela página mais larga/alta usada) — para boxes e marcas
  const usedPages = spreads.flatMap(s => [s.left, s.right]).filter(n => n > 0);
  const maxW = Math.max(...usedPages.map(n => pageDims(n).w), artW);
  const maxH = Math.max(...usedPages.map(n => pageDims(n).h), artH);
  const pairX = spineX - maxW, pairW = 2 * maxW;
  const pairY = (sheetH - maxH) / 2, pairH = maxH;

  // Embeds cacheados por (página, lado)
  const embCache = new Map();
  const getEmb = async (pageNum, isLeft) => {
    const key = `${pageNum}|${isLeft ? 'L' : 'R'}`;
    if (embCache.has(key)) return embCache.get(key);
    const page = srcDoc.getPage(pageNum - 1);
    const pW = page.getWidth() / PT_PER_MM, pH = page.getHeight() / PT_PER_MM;
    const isMaster = Math.abs(pW - media.w) < EPS && Math.abs(pH - media.h) < EPS;

    let box, w, h, eL = 0, eR = 0, eB = 0, eT = 0;
    if (isMaster) {
      eL = isLeft ? bld.left : 0;
      eR = isLeft ? 0        : bld.right;
      eB = bld.bot; eT = bld.top;
      // resolvedSrcTrimPts usa TrimBox do PDF quando wsState não detectou margens,
      // evitando incluir marcas pré-existentes no booklet.
      const { trimL, trimB, artWpt, artHpt } = resolvedSrcTrimPts(page, wsState);
      box = {
        left:   trimL - pt(eL),
        bottom: trimB - pt(eB),
        right:  trimL + artWpt + pt(eR),
        top:    trimB + artHpt + pt(eT),
      };
      w = artWpt / PT_PER_MM; h = artHpt / PT_PER_MM;
    } else {
      box = { left: 0, bottom: 0, right: page.getWidth(), top: page.getHeight() };
      w = pW; h = pH;
    }
    const entry = {
      emb: (await outDoc.embedPages([page], [box]))[0],
      embW: box.right - box.left, embH: box.top - box.bottom,
      w, h, eL, eR, eB, eT,
    };
    embCache.set(key, entry);
    return entry;
  };

  for (let si = 0; si < spreads.length; si++) {
    const spread   = spreads[si];
    const sheetIdx = Math.floor(si / 2);
    // Cadernos (lombada quadrada) trazem a posição da folha dentro do caderno.
    const creepT   = spread.creepT ?? (sheetCount > 1 ? sheetIdx / (sheetCount - 1) : 0);
    const shift    = creep * creepT;

    const outPage = outDoc.addPage([sheetWPt, sheetHPt]);
    try {
      const ctx = outDoc.context;
      outPage.node.set(PDFName.of('TrimBox'),  ctx.obj([pt(pairX), pt(pairY), pt(pairX + pairW), pt(pairY + pairH)]));
      outPage.node.set(PDFName.of('BleedBox'), ctx.obj([
        pt(Math.max(0, pairX - bld.left)), pt(Math.max(0, pairY - bld.bot)),
        pt(Math.min(sheetW, pairX + pairW + bld.right)), pt(Math.min(sheetH, pairY + pairH + bld.top)),
      ]));
    } catch (e) {
      console.warn('[PDFall Booklet] Falha ao setar boxes:', e?.message ?? e);
    }

    // Slot esquerdo: encostado na lombada pela DIREITA, centralizado na vertical
    if (spread.left > 0) {
      const { emb, embW, embH, w, h, eL, eB } = await getEmb(spread.left, true);
      outPage.drawPage(emb, {
        x: pt(spineX - w - eL + shift),
        y: pt((sheetH - h) / 2 - eB),
        width: embW, height: embH,
      });
    }
    // Slot direito: encostado na lombada pela ESQUERDA, centralizado na vertical
    if (spread.right > 0) {
      const { emb, embW, embH, h, eB } = await getEmb(spread.right, false);
      outPage.drawPage(emb, {
        x: pt(spineX - shift),
        y: pt((sheetH - h) / 2 - eB),
        width: embW, height: embH,
      });
    }

    if (cropMarks) {
      // Marcas estilo QI nos SLOTS (páginas do booklet = maior página cada).
      // Plano sintético 2×1 com gap 0: gera H nas alturas do slot saindo pelos
      // lados externos, V em pairX / lombada (duplicada, como no modelo) /
      // pairX+pairW saindo por cima/baixo; H internas na lombada omitidas
      // (gap 0 < espaço mínimo) — padrão idêntico ao PDF de referência.
      const marksPlan = {
        artW: maxW, artH: maxH, cols: 2, rows: 1,
        sheetW, sheetH, gapH: 0, gapV: 0, gap: 0,
        positions: [
          { c: 0, r: 0, trimX: pairX,  trimY: pairY },
          { c: 1, r: 0, trimX: spineX, trimY: pairY },
        ],
      };
      drawImpositionMarks(outPage, marksPlan, regBlack, markOpts);
    }

    // A LOMBADA já recebe marca de corte SÓLIDA de drawImpositionMarks (marcas
    // verticais em spineX, na cabeça e no pé) — é a "marca do meio" como corte
    // normal. Não desenhamos mais um vinco tracejado sobreposto.
    void foldMark;
  }

  void margin;
  return outDoc.save();
}

// ══ Corte e empilha (cut & stack) ══════════════════════════════════════════════

/**
 * Gera o PDF de corte e empilha a partir de um plano de calcImpositionPlan().
 * Igual à Imposição, mas o mapeamento página↔célula é o de pilha:
 * célula k (ordem visual), folha s → página k·folhas + s + 1.
 * Após o corte, cada pilha de posição fica em sequência (1 sobre 2 sobre 3…),
 * e as pilhas empilhadas na ordem visual reconstituem o documento.
 */
export async function generateCutStackPDF(srcBytes, wsState, plan, opts = {}) {
  srcBytes = await prepSrcBytes(srcBytes, wsState);
  const { cropMarks = true, duplex = false, flipEdge = 'long', markOpts = {} } = opts;
  const { PDFDocument, PDFName, cmyk } = window.PDFLib;
  const { artW, artH, sheetW, sheetH, positions, cols, rows } = plan;

  const { mediaRect, boxes } = wsState;
  const srcTrimL = mediaRect.x + boxes.trim.left * PT_PER_MM;
  const srcTrimB = mediaRect.y + boxes.trim.bot  * PT_PER_MM;

  const srcDoc        = await PDFDocument.load(srcBytes, { ignoreEncryption: true, throwOnInvalidObject: false });
  const pageCount     = srcDoc.getPageCount();
  const cellsPerSheet = cols * rows;
  // Duplex: cada "item" (frente+verso) ocupa 1 célula; nº de pranchas cai pela metade.
  const unitCount     = duplex ? Math.ceil(pageCount / 2) : pageCount;
  const sheetCount    = cellsPerSheet > 0 ? Math.ceil(unitCount / cellsPerSheet) : 0;
  const outDoc        = await PDFDocument.create();
  const regBlack      = cmyk(1, 1, 1, 1);

  const sheetWPt = pt(sheetW), sheetHPt = pt(sheetH);
  const marginMm = Math.max(plan.margin ?? 0, 1 / PT_PER_MM);
  const marginPt = pt(marginMm);

  // Ordem visual: topo→baixo, esquerda→direita (mesma da Imposição)
  const visualOrder = [...positions].sort((a, b) => (b.r !== a.r ? b.r - a.r : a.c - b.c));

  // Desenha uma face da prancha; sourceFor(cellIdx) → página 1-based ou 0 (branca)
  const drawFace = async sourceFor => {
    const outPage = outDoc.addPage([sheetWPt, sheetHPt]);
    try {
      const ctx = outDoc.context;
      outPage.node.set(PDFName.of('TrimBox'),  ctx.obj(sheetTrimArr(sheetWPt, sheetHPt)));
      outPage.node.set(PDFName.of('BleedBox'), ctx.obj(sheetTrimArr(sheetWPt, sheetHPt)));
    } catch (e) {
      console.warn('[PDFall Corte e empilha] Falha ao setar boxes:', e?.message ?? e);
    }

    for (let cellIdx = 0; cellIdx < cellsPerSheet; cellIdx++) {
      const srcPageNum = sourceFor(cellIdx);
      if (srcPageNum < 1 || srcPageNum > pageCount) continue;   // branca

      const pos = visualOrder[cellIdx];
      const { bleedL, bleedR, bleedT, bleedB } = pos;
      const srcPage = srcDoc.getPage(srcPageNum - 1);

      // Usa TrimBox do PDF fonte quando wsState não detectou margens,
      // evitando incluir marcas pré-existentes no output.
      const { trimL, trimB, artWpt, artHpt } = resolvedSrcTrimPts(srcPage, wsState);

      const [emb] = await outDoc.embedPages([srcPage], [{
        left:   trimL - pt(bleedL),
        bottom: trimB - pt(bleedB),
        right:  trimL + artWpt + pt(bleedR),
        top:    trimB + artHpt + pt(bleedT),
      }]);

      outPage.drawPage(emb, {
        x: pt(pos.trimX - bleedL),
        y: pt(pos.trimY - bleedB),
        width:  artWpt + pt(bleedL + bleedR),
        height: artHpt + pt(bleedT + bleedB),
      });
    }

    if (cropMarks) drawImpositionMarks(outPage, plan, regBlack, markOpts);
  };

  for (let sheet = 0; sheet < sheetCount; sheet++) {
    if (!duplex) {
      // Só frente: mapeamento de pilha clássico
      await drawFace(cellIdx => cellIdx * sheetCount + sheet + 1);
    } else {
      // Frente e verso: páginas alternadas 1F,1V,2F,2V…; verso espelhado
      // conforme a viragem, para casar fisicamente com a frente (cutStackDuplexSource).
      for (const side of ['front', 'back']) {
        await drawFace(cellIdx => {
          const col = cellIdx % cols;
          const row = Math.floor(cellIdx / cols);   // 0 = topo (ordem visual)
          return cutStackDuplexSource(col, row, sheet, sheetCount, cols, rows, pageCount, side, flipEdge);
        });
      }
    }
  }

  return outDoc.save();
}
