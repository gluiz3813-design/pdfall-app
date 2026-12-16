/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Web Worker — resize + sangria vetorial em background (sem canvas, sem rasterização).
// Importa pdf-lib diretamente do npm (Vite bundla para o worker).

import { PDFDocument, PDFName, rgb } from 'pdf-lib';
import { PT_PER_MM, artSizeMm, bleedOffsetsMm, visualOrientation } from '../imposition/layout.js';
import { computeScaledBleed } from '../utils/bleedUtils.js';

const pt = mm => mm * PT_PER_MM;

function parseHexColor(hex) {
  const h = (hex ?? '#ffffff').replace('#', '').padEnd(6, '0');
  return {
    r: parseInt(h.slice(0, 2), 16) / 255,
    g: parseInt(h.slice(2, 4), 16) / 255,
    b: parseInt(h.slice(4, 6), 16) / 255,
  };
}

// Resize + sangria em uma única passagem, um único PDFDocument.load e um único save.
//
// Técnica de sangria (opts.addBleedMM > 0):
//   1 embedPages → mesmo XObject desenhado duas vezes:
//     a) escalado para preencher toda a página (cria a margem de sangria)
//     b) sobreposto em tamanho exato (arte final limpa)
//   Custo = 1 embedPages, igual ao resize sem sangria — CMYK/spot preservados.
async function resizePDF(srcBytes, wsState, targetW_mm, targetH_mm, scaleType, opts = {}, reportProgress = () => {}) {
  const preserveBleed = opts.preserveBleed ?? true;
  const outputBleedMM = opts.outputBleedMM ?? 0;
  const O = (opts.addBleedMM ?? 0) * PT_PER_MM;   // margem extra de sangria em pts

  const srcDoc    = await PDFDocument.load(srcBytes, { ignoreEncryption: true, throwOnInvalidObject: false });
  const outDoc    = await PDFDocument.create();
  const pageCount = srcDoc.getPageCount();

  // Geometria de CADA página (docs de tamanhos MISTOS). MESMA REGRA do
  // PreviewCanvas/generateResizedPDF: só usa as caixas próprias da página quando
  // ela DIFERE em tamanho da analisada; senão vale wsState.boxes (respeita a
  // edição manual na aba Caixas). Antes, a página 0 ditava tudo e as demais
  // saíam com arte menor e deslocada.
  const geomFor = i => {
    // "Remover borda branca": trim = conteúdo detectado (opts.contentBoxes[i]).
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

  const baseScaleType = scaleType;
  for (let i = 0; i < pageCount; i++) {
    reportProgress(
      Math.round((i / pageCount) * 100),
      pageCount > 1 ? `Redimensionando página ${i + 1} de ${pageCount}…` : 'Redimensionando…'
    );

    const { artW, artH, bld, mediaRect, boxes } = geomFor(i);

    // ORIENTAÇÃO POR PÁGINA ("Manter do arquivo"): foto deitada → alvo deitado;
    // foto em pé → alvo em pé. Antes a orientação vinha só da página 0, o que
    // deixava o lado maior "aleatório" num lote de fotos mistas.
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
    // "Proporcional sem borda": alvo = conteúdo escalado p/ caber no formato
    // mantendo a proporção (fit). Página de saída = tamanho do conteúdo.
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
    } else {
      s  = Math.max(artW > 0 ? targetW / artW : 1, artH > 0 ? targetH / artH : 1);
      sx = s; sy = s;
    }

    const scaledBleed = computeScaledBleed(scaleType, artW, artH, targetW, targetH, bld, preserveBleed);
    const outBleed = outputBleedMM > 0
      ? { left: outputBleedMM, right: outputBleedMM, top: outputBleedMM, bot: outputBleedMM }
      : scaledBleed;
    const bleedTotalW = outBleed.left + targetW + outBleed.right;
    const bleedTotalH = outBleed.bot  + targetH + outBleed.top;

    // Tamanho final da página inclui O (margem extra de sangria) em cada lado
    const pageW_pt = pt(bleedTotalW) + 2 * O;
    const pageH_pt = pt(bleedTotalH) + 2 * O;

    // Todas as posições deslocadas por O para abrir espaço da sangria
    const blL = O,     blB = O;
    const blR = O + pt(bleedTotalW);
    const blT = O + pt(bleedTotalH);
    const trimX = O + pt(outBleed.left);
    const trimY = O + pt(outBleed.bot);
    const trimR  = trimX + pt(targetW);
    const trimT  = trimY + pt(targetH);

    const srcPage = srcDoc.getPage(i);
    const outPage = outDoc.addPage([pageW_pt, pageH_pt]);

    if (scaleType === 'stretch') {
      const clip = preserveBleed ? srcBleedBBox : srcTrimBBox;
      const [emb] = await outDoc.embedPages([srcPage], [clip]);
      if (O > 0) {
        // Fundo: mesmo XObject escalado para cobrir a página inteira → gera a sangria
        outPage.drawPage(emb, { x: 0, y: 0, width: pageW_pt, height: pageH_pt });
      }
      // Arte: posição/tamanho exatos por cima
      outPage.drawPage(emb, { x: blL, y: blB, width: blR - blL, height: blT - blB });

    } else if (scaleType === 'letterbox') {
      // Letterbox: fundo = cor de borda (cobre a sangria também quando O > 0)
      const bg = parseHexColor(opts.borderColor ?? '#ffffff');
      outPage.drawRectangle({
        x: 0, y: 0, width: pageW_pt, height: pageH_pt,
        color: rgb(bg.r, bg.g, bg.b),
        borderWidth: 0,
      });
      const scaledArtW = pt(artW * s);
      const scaledArtH = pt(artH * s);
      const artOffX = ((trimR - trimX) - scaledArtW) / 2;
      const artOffY = ((trimT - trimY) - scaledArtH) / 2;
      if (preserveBleed) {
        const [emb] = await outDoc.embedPages([srcPage], [srcBleedBBox]);
        outPage.drawPage(emb, {
          x:      trimX + artOffX - pt(bld.left * s),
          y:      trimY + artOffY - pt(bld.bot  * s),
          width:  pt(srcBleedW * s),
          height: pt(srcBleedH * s),
        });
      } else {
        const [emb] = await outDoc.embedPages([srcPage], [srcTrimBBox]);
        outPage.drawPage(emb, {
          x: trimX + artOffX, y: trimY + artOffY,
          width: scaledArtW,  height: scaledArtH,
        });
      }

    } else { // cover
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
      if (O > 0) {
        outPage.drawPage(emb, { x: 0, y: 0, width: pageW_pt, height: pageH_pt });
      }
      outPage.drawPage(emb, { x: trimX, y: trimY, width: trimR - trimX, height: trimT - trimY });
    }

    try {
      const node = outPage.node;
      const ctx  = node.context;
      node.set(PDFName.of('BleedBox'), ctx.obj([0,     0,     pageW_pt, pageH_pt]));
      node.set(PDFName.of('TrimBox'),  ctx.obj([trimX, trimY, trimR,    trimT   ]));
    } catch {}
  }

  // Otimização de velocidade (sem mudança visual): pular a regeneração de
  // aparências de formulário (irrelevante em arte de impressão) e evitar a
  // compressão em object streams — mais rápido de serializar em arquivos com
  // muitos objetos. Custo: arquivo um pouco maior; o gargalo era a CPU do save.
  return outDoc.save({ useObjectStreams: false, updateFieldAppearances: false });
}

self.onmessage = async ({ data }) => {
  const { id, type, srcBuffer, wsState, targetW_mm, targetH_mm, scaleType, opts } = data;

  if (type === 'resize') {
    try {
      const srcBytes = new Uint8Array(srcBuffer);
      const reportProgress = (pct, msg) => self.postMessage({ id, type: 'progress', pct, msg });
      const bytes = await resizePDF(srcBytes, wsState, targetW_mm, targetH_mm, scaleType, opts, reportProgress);
      self.postMessage({ id, success: true, bytes }, [bytes.buffer]);
    } catch (e) {
      self.postMessage({ id, success: false, error: e?.message ?? String(e) });
    }
  }
};
