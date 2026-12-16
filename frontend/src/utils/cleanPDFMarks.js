/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
import { normalizePDF }   from '../services/pdfNormalizeService.js';
import { PT_PER_MM, bleedOffsetsMm, artSizeMm } from '../imposition/layout.js';
import { sangriaFromBoxes } from './geometry.js';
import { removeCropMarksFromPDF } from './removeCropMarks.js';
import { hasRegistrationSpotColor, stripRegistrationMarks } from './pdfStripMarks.js';

/**
 * Recorta cada página do PDF ao tamanho exato BleedBox (TrimBox + sangria).
 *
 * Processamento individual por página: se a página tiver TrimBox explícito
 * significativamente menor que o MediaBox, usa aquele TrimBox. Caso contrário,
 * usa o TrimBox derivado do wsState. Isso garante que páginas com layouts de
 * marcas diferentes (ou sem marcas) sejam tratadas individualmente.
 *
 * Retorna { croppedBytes, newMedia, newMediaRect, newBoxes }.
 */
async function cropPagesToBleed(pdfBytes, wsState) {
  const { PDFDocument, PDFName } = window.PDFLib;

  const { artW, artH } = artSizeMm(wsState);
  if (artW <= 0 || artH <= 0) throw new Error('artSizeMm inválido');

  const bld    = bleedOffsetsMm(wsState);
  const bL     = bld.left  * PT_PER_MM;
  const bR     = bld.right * PT_PER_MM;
  const bB     = bld.bot   * PT_PER_MM;
  const bT     = bld.top   * PT_PER_MM;
  const artWpt = artW * PT_PER_MM;
  const artHpt = artH * PT_PER_MM;
  const bleedWpt = artWpt + bL + bR;
  const bleedHpt = artHpt + bB + bT;

  // Clip padrão derivado do wsState (em coordenadas PDF do arquivo fonte)
  const { mediaRect, boxes } = wsState;
  const defTrimX = mediaRect.x + boxes.trim.left * PT_PER_MM;
  const defTrimY = mediaRect.y + boxes.trim.bot  * PT_PER_MM;
  const defClip  = {
    left:   defTrimX - bL,
    bottom: defTrimY - bB,
    right:  defTrimX + artWpt + bR,
    top:    defTrimY + artHpt + bT,
  };

  const srcDoc = await PDFDocument.load(pdfBytes, {
    ignoreEncryption:    true,
    throwOnInvalidObject: false,
  });
  const pageCount = srcDoc.getPageCount();
  const outDoc    = await PDFDocument.create();

  for (let pi = 0; pi < pageCount; pi++) {
    const srcPage = srcDoc.getPage(pi);
    let clip = defClip;

    // ── Detecção individual por página ───────────────────────────────────────
    // Se a página tiver TrimBox explícito que difere significativamente do
    // MediaBox, usa esse TrimBox para calcular o clip (mais preciso).
    try {
      const hasTrimProp = srcPage.node.get(PDFName.of('TrimBox'));
      if (hasTrimProp) {
        const tb = srcPage.getTrimBox();
        const mb = srcPage.getMediaBox();
        const marginL = tb.x - mb.x;
        const marginB = tb.y - mb.y;
        const marginR = (mb.x + mb.width)  - (tb.x + tb.width);
        const marginT = (mb.y + mb.height) - (tb.y + tb.height);
        // Só usa se pelo menos 5pt de margem em algum lado (página com marcas)
        if (marginL > 5 || marginB > 5 || marginR > 5 || marginT > 5) {
          clip = {
            left:   tb.x - bL,
            bottom: tb.y - bB,
            right:  tb.x + tb.width  + bR,
            top:    tb.y + tb.height + bT,
          };
        }
      }
    } catch { /* usa defClip */ }

    // ── Nova página exatamente no tamanho do BleedBox ────────────────────────
    const newPage = outDoc.addPage([bleedWpt, bleedHpt]);

    // embed clipa ao BleedBox — conteúdo fora (marcas, registro, cor) é descartado
    const [emb] = await outDoc.embedPages([srcPage], [clip]);
    newPage.drawPage(emb, { x: 0, y: 0, width: bleedWpt, height: bleedHpt });

    // TrimBox dentro da nova página (na posição dos offsets de sangria)
    if (bL > 0.5 || bR > 0.5 || bB > 0.5 || bT > 0.5) {
      newPage.node.set(
        PDFName.of('TrimBox'),
        outDoc.context.obj([bL, bB, bL + artWpt, bB + artHpt])
      );
    }
  }

  const croppedBytes = await outDoc.save();

  // ── Atualiza campos do wsState para refletir o novo layout ───────────────
  // Após o crop: MediaBox = BleedBox, TrimBox = offset de sangria dentro da página
  const newBoxes = {
    ...wsState.boxes,
    trim:  { left: bld.left, right: bld.right, bot: bld.bot, top: bld.top },
    bleed: { left: 0,        right: 0,         bot: 0,       top: 0       },
  };

  return {
    croppedBytes,
    newMedia:    { w: artW + bld.left + bld.right, h: artH + bld.bot + bld.top },
    newMediaRect: { x: 0, y: 0, w: bleedWpt, h: bleedHpt },
    newBoxes,
  };
}

/**
 * Executada no ripe (upload): normaliza via GS e recorta cada página ao
 * tamanho exato BleedBox, eliminando marcas de corte embutidas.
 *
 * marksRemoved: true quando o recorte foi concluído (geração pode usar
 * os bytes diretamente sem reprocessamento).
 */
export async function cleanPDFMarksAfterRip(wsState, onStatus) {
  if (wsState.method !== 'marks') return wsState;

  const status = msg => { try { onStatus?.(msg); } catch {} };

  let bytes = wsState.pdfBytes;

  // ── 1. Normaliza via GS (sempre — elimina ObjStm incompatível) ───────────
  status('Normalizando PDF…');
  let gsOk = false;
  try {
    bytes = await normalizePDF(bytes);
    gsOk  = true;
  } catch (e) {
    console.warn('[PDFall cleanPDFMarks] GS normalize falhou:', e?.message ?? e);
  }

  // ── 2. Recorta cada página ao BleedBox (determinístico) ──────────────────
  try {
    status('Recortando páginas ao tamanho exato…');
    const { croppedBytes, newMedia, newMediaRect, newBoxes } = await cropPagesToBleed(bytes, wsState);
    status('');

    return {
      ...wsState,
      pdfBytes:     croppedBytes,
      media:        newMedia,
      mediaRect:    newMediaRect,
      boxes:        newBoxes,
      sangria:      sangriaFromBoxes(newBoxes),
      marksRemoved: true,
    };
  } catch (e) {
    console.warn('[PDFall cleanPDFMarks] Falha ao recortar páginas:', e?.message ?? e);
    status('');
    // Crop falhou mas GS normalizou com sucesso: marca como processado para que
    // prepSrcBytes não rode GS novamente na geração (evita custo duplicado).
    if (gsOk) return { ...wsState, pdfBytes: bytes, marksRemoved: true };
    return wsState;
  }
}



/**
 * Remove marcas de corte do documento ATUAL para visualização (ação do usuário).
 * Diferente do cleanPDFMarksAfterRip, não faz crop dimensional — apenas limpa
 * o conteúdo visualmente e grava TrimBox/BleedBox no arquivo para preservar
 * a geometria caso o analyzer rode novamente.
 *
 * Após esta função, pdfBytes é trocado via onStateChange e o PreviewCanvas
 * re-renderiza automaticamente (pdfjs renderiza a partir de state.pdfBytes).
 */
export async function removeMarksForViewing(wsState, onStatus) {
  if (wsState.marksCleaned) return wsState;
  console.log('[PDFall removeMarksForViewing] iniciando, method=', wsState.method,
    'boxes=', wsState.boxes, 'marksRemoved=', wsState.marksRemoved);
  const status = msg => { try { onStatus?.(msg); } catch {} };
  const { PDFDocument, PDFName } = window.PDFLib;

  // ── 1. Normaliza via GS (re-origina p/ 0,0 e elimina ObjStm) ────────────
  status('Normalizando PDF…');
  let bytes = wsState.pdfBytes;
  let gsOk  = false;
  try {
    bytes = await normalizePDF(bytes);
    gsOk  = true;
  } catch (e) {
    console.warn('[removeMarksForViewing] GS falhou:', e?.message ?? e);
  }

  // ── 2. Lê a origem REAL pós-GS (GS pode ter reoriginado para 0,0) ────────
  let mb;
  try {
    const probe = await PDFDocument.load(bytes, {
      ignoreEncryption: true, throwOnInvalidObject: false,
    });
    mb = probe.getPage(0).getMediaBox();
  } catch {
    mb = { x: wsState.mediaRect?.x ?? 0, y: wsState.mediaRect?.y ?? 0 };
  }

  const { artW, artH } = artSizeMm(wsState);
  const { boxes } = wsState;
  const trimBoxPt = {
    x: mb.x + boxes.trim.left * PT_PER_MM,
    y: mb.y + boxes.trim.bot  * PT_PER_MM,
    w: artW * PT_PER_MM,
    h: artH * PT_PER_MM,
  };
  const bld     = bleedOffsetsMm(wsState);
  const bleedPt = {
    left:  bld.left  * PT_PER_MM,
    right: bld.right * PT_PER_MM,
    top:   bld.top   * PT_PER_MM,
    bot:   bld.bot   * PT_PER_MM,
  };

  // ── 3. Remove / cobre marcas via content streams ──────────────────────────
  status('Removendo marcas de corte…');
  let cleaned = await removeCropMarksFromPDF(bytes, trimBoxPt, bleedPt);

  // ── 4. Passa pelo pdfStripMarks (cor spot Registration) ──────────────────
  try {
    if (await hasRegistrationSpotColor(cleaned)) {
      status('Removendo marcas Registration…');
      cleaned = await stripRegistrationMarks(cleaned);
    }
  } catch (e) {
    console.warn('[removeMarksForViewing] stripRegistrationMarks falhou:', e?.message ?? e);
  }

  // ── 5. Grava TrimBox/BleedBox no arquivo ─────────────────────────────────
  // Sem as marcas visuais, o analyzer não redetecta a geometria — gravar as
  // caixas garante que o arquivo carregue corretamente em outras ferramentas.
  try {
    const doc = await PDFDocument.load(cleaned, {
      ignoreEncryption: true, throwOnInvalidObject: false,
    });
    for (let i = 0; i < doc.getPageCount(); i++) {
      const p = doc.getPage(i);
      p.node.set(PDFName.of('TrimBox'), doc.context.obj([
        trimBoxPt.x, trimBoxPt.y,
        trimBoxPt.x + trimBoxPt.w, trimBoxPt.y + trimBoxPt.h,
      ]));
      p.node.set(PDFName.of('BleedBox'), doc.context.obj([
        trimBoxPt.x - bleedPt.left,
        trimBoxPt.y - bleedPt.bot,
        trimBoxPt.x + trimBoxPt.w + bleedPt.right,
        trimBoxPt.y + trimBoxPt.h + bleedPt.top,
      ]));
    }
    cleaned = await doc.save();
  } catch (e) {
    console.warn('[removeMarksForViewing] setTrimBox/BleedBox falhou:', e?.message ?? e);
  }

  status('');
  return {
    ...wsState,
    pdfBytes:     cleaned,
    mediaRect:    { x: mb.x, y: mb.y, w: mb.width, h: mb.height },
    marksRemoved: gsOk,
    marksCleaned: true,
  };
}
