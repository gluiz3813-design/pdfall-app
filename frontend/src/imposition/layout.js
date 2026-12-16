/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Motor de layout de imposição — funções puras, sem dependências de UI

export const PT_PER_MM = 72 / 25.4;

const DEBUG = false;
const log = (...a) => DEBUG && console.log(...a);

// Sem mínimos rígidos — o usuário é responsável (como no Quite Imposing)
export const MIN_GAP    = 0;
export const MIN_MARGIN = 0;

export const STANDARD_SHEETS = [
  { id: 'a6',     name: 'A6',          w: 105,   h: 148   },
  { id: 'a5',     name: 'A5',          w: 148,   h: 210   },
  { id: 'a4',     name: 'A4',          w: 210,   h: 297   },
  { id: 'letter', name: 'US Letter',   w: 215.9, h: 279.4 },
  { id: 'legal',  name: 'US Legal',    w: 215.9, h: 355.6 },
  { id: 'a3',     name: 'A3',          w: 297,   h: 420   },
  { id: 'sra3',   name: 'SRA3',        w: 320,   h: 450   },
  { id: 'sr33',   name: 'SR33',        w: 320,   h: 470   },
  { id: '33x47',  name: '33 × 47 cm',  w: 330,   h: 470   },
  { id: '33x48',  name: '33 × 48 cm',  w: 330,   h: 480   },
  { id: '47x66',  name: '47 × 66 cm',  w: 470,   h: 660   },
  { id: '66x96',  name: '66 × 96 cm',  w: 660,   h: 960   },
];

// ── Custom sheets (localStorage) ──────────────────────────────────────────────

export function getCustomSheets() {
  try {
    const raw = localStorage.getItem('pdfall-custom-sheets');
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}

export function saveCustomSheets(sheets) {
  try { localStorage.setItem('pdfall-custom-sheets', JSON.stringify(sheets)); }
  catch { /* ignore */ }
}

export function getAllSheets() {
  return [...STANDARD_SHEETS, ...getCustomSheets()];
}

export function getSheetById(id) {
  return getAllSheets().find(s => s.id === id) || STANDARD_SHEETS[2]; // fallback SRA3
}

// ── Grid calculation ───────────────────────────────────────────────────────────

// n = floor((sheetDim - 2*margin + gap) / (trimDim + gap))
// Tolerância dimensional (mm) p/ encaixes justos: medidas vindas do PDF chegam
// com ruído de ponto flutuante (ex.: 297.00000000000006) e sem isso um encaixe
// exato viraria 0 no floor.
const FIT_EPS = 0.05;

function fitCount(sheetDim, margin, trimDim, gap) {
  if (trimDim <= 0 || sheetDim - 2 * margin < trimDim - FIT_EPS) return 0;
  return Math.max(0, Math.floor((sheetDim - 2 * margin + gap + FIT_EPS) / (trimDim + gap)));
}

/**
 * Grid para artW × artH (TrimBox) em uma folha sheetW × sheetH.
 * @returns {{ cols, rows, count, utilization, rotated }}
 */
export function calcGrid(artW, artH, sheetW, sheetH, margin, gap, rotated = false) {
  const aw = rotated ? artH : artW;
  const ah = rotated ? artW : artH;
  const cols = fitCount(sheetW, margin, aw, gap);
  const rows = fitCount(sheetH, margin, ah, gap);
  const count = cols * rows;
  const utilization = (sheetW * sheetH) > 0
    ? Math.round((count * aw * ah) / (sheetW * sheetH) * 1000) / 10
    : 0;
  return { cols, rows, count, utilization, rotated };
}

/**
 * Testa 0° e 90°, retorna o layout com mais cópias.
 * Em empate: maior aproveitamento; ainda empatado: prefere 0°.
 */
export function calcBestLayout(artW, artH, sheetW, sheetH, margin, gap) {
  const g0  = calcGrid(artW, artH, sheetW, sheetH, margin, gap, false);
  const g90 = calcGrid(artW, artH, sheetW, sheetH, margin, gap, true);
  if (g90.count > g0.count) return g90;
  if (g90.count === g0.count && g90.utilization > g0.utilization) return g90;
  return g0;
}

/** @param {'auto'|'0'|'90'} rotationMode */
export function calcLayout(artW, artH, sheetW, sheetH, margin, gap, rotationMode = 'auto') {
  if (rotationMode === '90') return calcGrid(artW, artH, sheetW, sheetH, margin, gap, true);
  if (rotationMode === '0')  return calcGrid(artW, artH, sheetW, sheetH, margin, gap, false);
  return calcBestLayout(artW, artH, sheetW, sheetH, margin, gap);
}

/**
 * Posições TrimBox BL de cada cópia na folha, centralizadas.
 * Retorna [{ x, y, rotated }] em mm, origem canto inferior-esquerdo da folha.
 */
export function calcPositions(layout, artW, artH, sheetW, sheetH, gap) {
  const { cols, rows, rotated } = layout;
  if (cols === 0 || rows === 0) return [];

  const aw = rotated ? artH : artW;
  const ah = rotated ? artW : artH;

  const gridW = cols * aw + (cols - 1) * gap;
  const gridH = rows * ah + (rows - 1) * gap;
  const startX = (sheetW - gridW) / 2;
  const startY = (sheetH - gridH) / 2;

  const positions = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      positions.push({
        x: startX + c * (aw + gap),
        y: startY + r * (ah + gap),
        rotated,
      });
    }
  }
  return positions;
}

// ── Helpers de geometria ───────────────────────────────────────────────────────

/**
 * Orientação VISUAL de uma arte, considerando dimensões CRUAS e o /Rotate.
 *
 * A orientação visual depende de duas coisas que podem divergir: as dimensões da
 * página (largura × altura) e o atributo de rotação. Uma página 210×297 (retrato
 * pelas dimensões) com /Rotate 90 é VISUALMENTE paisagem. Aplicamos a rotação às
 * dimensões para obter o tamanho visual efetivo e só então decidimos.
 *
 * @param {number} rawW      largura crua (só a razão importa; mm ou pt)
 * @param {number} rawH      altura crua
 * @param {number} rotation  /Rotate em graus (qualquer múltiplo de 90; default 0)
 * @returns {'portrait'|'landscape'}  quadrado (w===h) → 'portrait' (padrão documentado)
 */
export function visualOrientation(rawW, rawH, rotation = 0) {
  const rot  = (((Math.round(rotation / 90) * 90) % 360) + 360) % 360;
  const swap = rot === 90 || rot === 270;
  const w = swap ? rawH : rawW;
  const h = swap ? rawW : rawH;
  return w > h ? 'landscape' : 'portrait';
}

/**
 * Encaixe SIMPLES (prateleira) de blocos retangulares numa folha — "gang" de
 * TAMANHOS DIFERENTES. Cada bloco é a PÁGINA INTEIRA (arte + marcas já embutidas)
 * e entra no seu tamanho natural: sem escala, sem grade por célula, sem cálculo
 * complexo. Preenche em linhas (esquerda→direita); quebra linha quando não cabe
 * na largura útil; nova folha quando a próxima linha não cabe na altura útil.
 *
 * @param {Array<{w:number,h:number}>} blocks  tamanhos dos blocos (mesma unidade de availW/H)
 * @param {number} availW  largura útil (folha menos margens)
 * @param {number} availH  altura útil
 * @param {number} [gap]   espaço entre blocos
 * @returns {Array<{i:number,sheet:number,x:number,y:number,w:number,h:number,overflow:boolean}>}
 *          x,y = canto INFERIOR-ESQUERDO do bloco DENTRO da área útil (origem
 *          inf-esq), pronto para somar a margem da folha.
 */
export function packGang(blocks, availW, availH, gap = 0) {
  const out = [];
  const EPS = 0.01;
  let sheet = 0, cx = 0, top = 0, rowH = 0;   // top = distância do topo da área útil
  for (let i = 0; i < blocks.length; i++) {
    const w = blocks[i].w, h = blocks[i].h;

    // Bloco maior que a folha inteira: folha própria, canto, sinaliza overflow.
    if (w > availW + EPS || h > availH + EPS) {
      if (cx > 0 || rowH > 0) { sheet++; cx = 0; top = 0; rowH = 0; }
      out.push({ i, sheet, x: 0, y: Math.max(0, availH - h), w, h, overflow: true });
      sheet++; cx = 0; top = 0; rowH = 0;
      continue;
    }
    if (cx + w > availW + EPS) { top += rowH + gap; cx = 0; rowH = 0; }   // quebra de linha
    if (top + h > availH + EPS) { sheet++; cx = 0; top = 0; rowH = 0; }    // nova folha
    out.push({ i, sheet, x: cx, y: availH - top - h, w, h, overflow: false });
    cx += w + gap;
    rowH = Math.max(rowH, h);
  }
  return out;
}

/**
 * Dimensões do TrimBox (tamanho de corte final) — base do grid.
 * @returns {{ artW, artH }} em mm
 */
export function artSizeMm(wsState) {
  const { media, boxes } = wsState;
  return {
    artW: media.w - boxes.trim.left - boxes.trim.right,
    artH: media.h - boxes.trim.top  - boxes.trim.bot,
  };
}

/**
 * Quanto a sangria (BleedBox) estende além do TrimBox em cada lado (mm).
 * @returns {{ left, right, top, bot }} em mm
 */
export function bleedOffsetsMm(wsState) {
  const { boxes } = wsState;
  return {
    left:  Math.max(0, boxes.trim.left  - boxes.bleed.left),
    right: Math.max(0, boxes.trim.right - boxes.bleed.right),
    top:   Math.max(0, boxes.trim.top   - boxes.bleed.top),
    bot:   Math.max(0, boxes.trim.bot   - boxes.bleed.bot),
  };
}

/**
 * Verifica se o arquivo tem um TrimBox definido (menor que o MediaBox).
 * Sem TrimBox não é possível impor.
 */
export function hasTrimBox(wsState) {
  if (!wsState?.boxes) return false;
  const { trim } = wsState.boxes;
  const EPS = 0.1; // mm
  return trim.left > EPS || trim.right > EPS || trim.top > EPS || trim.bot > EPS;
}

/**
 * Tamanho da folha de saída para um Step & Repeat dado.
 * @returns {{ sheetW, sheetH }} em mm
 */
export function calcStepRepeatSheetSize(cols, rows, artW, artH, gapH, gapV, margin) {
  return {
    sheetW: 2 * margin + cols * artW + Math.max(0, cols - 1) * gapH,
    sheetH: 2 * margin + rows * artH + Math.max(0, rows - 1) * gapV,
  };
}

/**
 * Posições TrimBox BL de cada cópia num Step & Repeat.
 * Sem rotação — o Step & Repeat usa sempre 0°.
 * @returns {Array<{x, y, rotated: false}>}
 */
export function calcStepRepeatPositions(cols, rows, artW, artH, gapH, gapV, margin) {
  const positions = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      positions.push({
        x: margin + c * (artW + gapH),
        y: margin + r * (artH + gapV),
        rotated: false,
      });
    }
  }
  return positions;
}

/**
 * Dimensões reais da folha levando em conta orientação.
 * @returns {{ sheetW, sheetH }} em mm
 */
export function sheetSizeMm(sheet, landscape) {
  return landscape
    ? { sheetW: Math.max(sheet.w, sheet.h), sheetH: Math.min(sheet.w, sheet.h) }
    : { sheetW: Math.min(sheet.w, sheet.h), sheetH: Math.max(sheet.w, sheet.h) };
}

// ── Imposição N-up style (Quite Imposing) ─────────────────────────────────────

/**
 * Dimensões de cada célula numa grade sobre a folha.
 */
export function calcCellSize(cols, rows, sheetW, sheetH, margin, gap) {
  const cellW = cols > 0 ? (sheetW - 2 * margin - Math.max(0, cols - 1) * gap) / cols : 0;
  const cellH = rows > 0 ? (sheetH - 2 * margin - Math.max(0, rows - 1) * gap) / rows : 0;
  return { cellW: Math.max(0, cellW), cellH: Math.max(0, cellH) };
}

/**
 * Resolve orientação da folha.
 * 'tall'=retrato, 'wide'=paisagem, 'best'=maior aproveitamento a 100%,
 * 'art'=a folha SEGUE a orientação da arte (arte deitada → folha deitada).
 * Use 'art' quando o "melhor encaixe" virar a folha e bagunçar a imposição.
 */
export function resolveSheetLandscape(sheet, orientation, artW, artH, margin, gap) {
  if (orientation === 'tall') return false;
  if (orientation === 'wide') return true;
  if (orientation === 'art')  return artW > artH;
  const portrait   = calcGrid(artW, artH, sheet.w, sheet.h, margin, gap, false);
  const landscape  = calcGrid(artW, artH, sheet.h, sheet.w, margin, gap, false);
  if (landscape.count > portrait.count) return true;
  if (landscape.count === portrait.count && landscape.utilization > portrait.utilization) return true;
  return false;
}

/**
 * Escala da arte para caber em uma célula.
 * scaleMode '100': sem escala — avisa se não couber.
 * scaleMode 'scale', scaleType 'fit': escala uniforme (mantém proporção).
 * scaleMode 'scale', scaleType 'stretch': escala independente por eixo.
 * @returns {{ scaleX, scaleY, fits, distorted }}
 */
export function calcCellScale(artW, artH, cellW, cellH, scaleMode, scaleType = 'fit') {
  if (scaleMode === '100' || cellW <= 0 || cellH <= 0) {
    return { scaleX: 1, scaleY: 1, fits: artW <= cellW + 0.01 && artH <= cellH + 0.01, distorted: false };
  }
  if (scaleType === 'stretch') {
    const scaleX = cellW / artW, scaleY = cellH / artH;
    return { scaleX, scaleY, fits: true, distorted: Math.abs(scaleX - scaleY) > 0.001 };
  }
  // fit (proporcional)
  const s = Math.min(cellW / artW, cellH / artH);
  return { scaleX: s, scaleY: s, fits: true, distorted: false };
}

/**
 * Layout completo de imposição N-up.
 * opts = { sheetId, orientation, maxCols, maxRows, gap, margin, scaleMode, scaleType, trimSheet }
 * Retorna { cols, rows, count, cellW, cellH, sheetW, sheetH, positions, scale, warnings, utilization, ... }
 * positions[] = { x, y, cellX, cellY, cellW, cellH, scaleX, scaleY, rotated }
 */
export function calcImpositionLayout(wsState, opts) {
  const {
    sheetId      = 'sra3',
    sheet:       sheetOverride,
    orientation  = 'best',
    maxCols      = 0,
    maxRows      = 0,
    gap          = 5,
    margin       = 7,
    scaleMode    = '100',
    scaleType    = 'fit',
    trimSheet    = false,
  } = opts;

  const { artW, artH } = artSizeMm(wsState);
  const sheet     = sheetOverride ?? getSheetById(sheetId);
  const landscape = resolveSheetLandscape(sheet, orientation, artW, artH, margin, gap);
  const rawW = landscape ? Math.max(sheet.w, sheet.h) : Math.min(sheet.w, sheet.h);
  const rawH = landscape ? Math.min(sheet.w, sheet.h) : Math.max(sheet.w, sheet.h);

  // Determina cols/rows
  const autoCols = fitCount(rawW, margin, artW, gap);
  const autoRows = fitCount(rawH, margin, artH, gap);
  let cols, rows;
  if (scaleMode === '100') {
    cols = maxCols > 0 ? Math.min(maxCols, autoCols) : autoCols;
    rows = maxRows > 0 ? Math.min(maxRows, autoRows) : autoRows;
  } else {
    cols = maxCols > 0 ? maxCols : Math.max(1, autoCols);
    rows = maxRows > 0 ? maxRows : Math.max(1, autoRows);
  }
  cols = Math.max(0, cols);
  rows = Math.max(0, rows);
  const count = cols * rows;

  const { cellW, cellH } = calcCellSize(cols, rows, rawW, rawH, margin, gap);
  const scale   = calcCellScale(artW, artH, cellW, cellH, scaleMode, scaleType);
  const scaledW = artW * scale.scaleX;
  const scaledH = artH * scale.scaleY;

  const gridW = cols > 0 ? cols * cellW + Math.max(0, cols - 1) * gap : 0;
  const gridH = rows > 0 ? rows * cellH + Math.max(0, rows - 1) * gap : 0;

  // Folha de saída (aparada ou original)
  const trimmedW = 2 * margin + gridW;
  const trimmedH = 2 * margin + gridH;
  const sheetW   = trimSheet ? trimmedW : rawW;
  const sheetH   = trimSheet ? trimmedH : rawH;

  const startX = (sheetW - gridW) / 2;
  const startY = (sheetH - gridH) / 2;

  const positions = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const cellX = startX + c * (cellW + gap);
      const cellY = startY + r * (cellH + gap);
      positions.push({
        x:     cellX + (cellW - scaledW) / 2,
        y:     cellY + (cellH - scaledH) / 2,
        cellX, cellY, cellW, cellH,
        scaleX: scale.scaleX, scaleY: scale.scaleY,
        rotated: false,
      });
    }
  }

  const warnings = [];
  if (scaleMode === '100' && !scale.fits && count > 0)
    warnings.push('Arte maior que a célula — não cabe a 100%.');
  if (scale.distorted)
    warnings.push(
      `Proporção da arte não corresponde à célula — esticando ` +
      `(${(scale.scaleX * 100).toFixed(1)}% × ${(scale.scaleY * 100).toFixed(1)}%).`
    );
  if (scaleMode === 'scale' && scaleType === 'fit' && !scale.distorted && count > 0 &&
      Math.abs(artW / artH - cellW / cellH) > 0.01)
    warnings.push('Proporção da arte não corresponde à célula — sobra espaço nas bordas (fit).');

  const utilization = sheetW * sheetH > 0
    ? Math.round(count * scaledW * scaledH / (sheetW * sheetH) * 1000) / 10
    : 0;

  log('[PDFall Imposição] Grid calculado:', {
    cols, rows, count,
    cellW: +cellW.toFixed(2), cellH: +cellH.toFixed(2),
    scaleX: +scale.scaleX.toFixed(4), scaleY: +scale.scaleY.toFixed(4),
    scaleMode, scaleType: scaleMode === 'scale' ? scaleType : 'n/a',
    fits: scale.fits, distorted: scale.distorted,
    sheetW: +sheetW.toFixed(1), sheetH: +sheetH.toFixed(1),
    landscape, orientation, trimSheet, warnings,
    utilization: utilization + '%',
  });

  return {
    cols, rows, count, autoCols, autoRows, cellW, cellH,
    sheetW, sheetH, rawSheetW: rawW, rawSheetH: rawH,
    landscape, trimmedW, trimmedH,
    positions, scale, warnings, utilization,
    artW, artH, scaleMode, scaleType,
    margin, gap,
  };
}

// ── Imposição por aproveitamento máximo ───────────────────────────────────────

/**
 * Plano completo de imposição: máximas cópias de uma arte numa folha.
 * Unidade do grid = TrimBox. Sangria compartilhada simetricamente entre vizinhos.
 *
 * opts:
 *   sheetId     — id do formato (padrão 'sra3'); ignorado se opts.sheet fornecido
 *   sheet       — objeto { w, h } de dimensões brutas (override de sheetId)
 *   orientation — 'tall' | 'wide' | 'best'
 *   cols        — colunas manuais (0 = automático)
 *   rows        — linhas manuais  (0 = automático)
 *   gap         — distância entre TrimBox vizinhos (mm)
 *   margin      — margem mínima da borda da folha até o TrimBox externo (mm)
 *
 * Retorna:
 *   artW/H, bld, sheetW/H, landscape,
 *   cols, rows, count, autoCols, autoRows,
 *   gridW/H, startX/Y,
 *   positions[] = { c, r, trimX, trimY, bleedL, bleedR, bleedT, bleedB }
 *   cutX[], cutY[] — posições das linhas de corte (mm da borda esq/inf da folha)
 *   utilization, warnings[]
 */
export function calcImpositionPlan(wsState, opts = {}) {
  const {
    sheetId     = 'sra3',
    sheet:      sheetOverride,
    orientation = 'best',
    cols:       userCols = 0,
    rows:       userRows = 0,
    gap         = 0,
    margin      = 0,
    trimSheet   = false,
  } = opts;

  const { artW, artH } = artSizeMm(wsState);
  // Sem TrimBox: sangria = 0 por segurança (MediaBox é a arte, não há bleed definido)
  const bld = hasTrimBox(wsState)
    ? bleedOffsetsMm(wsState)
    : { left: 0, right: 0, top: 0, bot: 0 };

  const sheet      = sheetOverride ?? getSheetById(sheetId);
  const landscape  = resolveSheetLandscape(sheet, orientation, artW, artH, margin, gap);
  const rawSheetW  = landscape ? Math.max(sheet.w, sheet.h) : Math.min(sheet.w, sheet.h);
  const rawSheetH  = landscape ? Math.min(sheet.w, sheet.h) : Math.max(sheet.w, sheet.h);

  // Grid automático sempre baseado no tamanho nominal da folha (não aparado)
  const autoGrid = calcGrid(artW, artH, rawSheetW, rawSheetH, margin, gap, false);
  const autoCols = autoGrid.cols;
  const autoRows = autoGrid.rows;

  const cols  = userCols > 0 ? userCols : autoCols;
  const rows  = userRows > 0 ? userRows : autoRows;
  const count = cols * rows;

  // Dimensões do bloco de TrimBoxes (sem sangria)
  const gridW = cols > 0 ? cols * artW + (cols - 1) * gap : 0;
  const gridH = rows > 0 ? rows * artH + (rows - 1) * gap : 0;

  // Folha de saída: tamanho nominal ou aparado ao conteúdo + margens
  const sheetW = trimSheet && count > 0 ? 2 * margin + gridW : rawSheetW;
  const sheetH = trimSheet && count > 0 ? 2 * margin + gridH : rawSheetH;

  // Centralização do grupo na folha (= margin quando trimSheet, centralizado quando não)
  const startX = count > 0 ? (sheetW - gridW) / 2 : 0;
  const startY = count > 0 ? (sheetH - gridH) / 2 : 0;

  // Posições com sangria efetiva por lado (regra de compartilhamento)
  const positions = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      positions.push({
        c, r,
        trimX:  startX + c * (artW + gap),
        trimY:  startY + r * (artH + gap),
        bleedL: c === 0        ? bld.left  : Math.min(bld.left,  gap / 2),
        bleedR: c === cols - 1 ? bld.right : Math.min(bld.right, gap / 2),
        bleedB: r === 0        ? bld.bot   : Math.min(bld.bot,   gap / 2),
        bleedT: r === rows - 1 ? bld.top   : Math.min(bld.top,   gap / 2),
      });
    }
  }

  // Linhas de corte (mm a partir da borda esq/inf da folha)
  // Externas = bordas do TrimBox; internas = centro do gap entre vizinhos
  const cutX = [];
  if (cols > 0) {
    cutX.push(startX);
    for (let c = 0; c < cols - 1; c++) {
      cutX.push(startX + (c + 1) * artW + c * gap + gap / 2);
    }
    cutX.push(startX + gridW);
  }
  const cutY = [];
  if (rows > 0) {
    cutY.push(startY);
    for (let r = 0; r < rows - 1; r++) {
      cutY.push(startY + (r + 1) * artH + r * gap + gap / 2);
    }
    cutY.push(startY + gridH);
  }

  const utilization = sheetW * sheetH > 0
    ? Math.round(count * artW * artH / (sheetW * sheetH) * 1000) / 10
    : 0;

  const warnings = [];
  if (count === 0)
    warnings.push('A arte não cabe na folha com esses parâmetros.');
  if (userCols > 0 && userCols > autoCols && autoCols > 0)
    warnings.push(`${userCols} col excede o máximo automático (${autoCols}).`);
  if (userRows > 0 && userRows > autoRows && autoRows > 0)
    warnings.push(`${userRows} lin excede o máximo automático (${autoRows}).`);
  if (count > 0 && (startX < bld.left || startX < bld.right))
    warnings.push(`Margem horizontal insuficiente para a sangria (↔ ${Math.max(bld.left, bld.right).toFixed(1)} mm > espaço ${startX.toFixed(1)} mm).`);
  if (count > 0 && (startY < bld.bot || startY < bld.top))
    warnings.push(`Margem vertical insuficiente para a sangria (↕ ${Math.max(bld.bot, bld.top).toFixed(1)} mm > espaço ${startY.toFixed(1)} mm).`);

  // Logs de diagnóstico (DEBUG = false por padrão — ativar por arquivo)
  log('[PDFall Imposição] calcImpositionPlan ————————————————');
  log(`  Arte TrimBox: ${artW.toFixed(2)} × ${artH.toFixed(2)} mm`);
  log(`  Sangria fonte: ↑${bld.top.toFixed(2)} ↓${bld.bot.toFixed(2)} ←${bld.left.toFixed(2)} →${bld.right.toFixed(2)} mm`);
  log(`  Folha: ${sheetW} × ${sheetH} mm | ${landscape ? 'paisagem' : 'retrato'}`);
  log(`  Grid: ${cols}×${rows} = ${count} | gap: ${gap} mm | margem: ${margin} mm`);
  log(`  Bloco: ${gridW.toFixed(2)} × ${gridH.toFixed(2)} mm | startX: ${startX.toFixed(2)} | startY: ${startY.toFixed(2)}`);
  log(`  Aproveitamento: ${utilization}%`);
  if (bld.left + bld.right > 0.01)
    log(`  Sangria H: ${gap < 2 * Math.max(bld.left, bld.right) ? `COMPARTILHA → interna = gap/2 = ${(gap / 2).toFixed(2)} mm` : 'integral em todos os lados'}`);
  if (bld.top + bld.bot > 0.01)
    log(`  Sangria V: ${gap < 2 * Math.max(bld.top, bld.bot)   ? `COMPARTILHA → interna = gap/2 = ${(gap / 2).toFixed(2)} mm` : 'integral em todos os lados'}`);
  positions.forEach(p => log(
    `  [${p.c},${p.r}] TrimBox=(${p.trimX.toFixed(2)},${p.trimY.toFixed(2)}) mm` +
    ` | sangria ↑${p.bleedT.toFixed(2)} ↓${p.bleedB.toFixed(2)} ←${p.bleedL.toFixed(2)} →${p.bleedR.toFixed(2)} mm`
  ));
  log(`  CutX: ${cutX.map(x => x.toFixed(2)).join(', ')} mm`);
  log(`  CutY: ${cutY.map(y => y.toFixed(2)).join(', ')} mm`);
  let cutOk = true;
  for (const pos of positions) {
    for (const cx of cutX) {
      if (cx > pos.trimX + 0.01 && cx < pos.trimX + artW - 0.01) {
        log(`  ⚠ ERRO: corte X=${cx.toFixed(2)} cai dentro da arte [${pos.c},${pos.r}]`);
        cutOk = false;
      }
    }
    for (const cy of cutY) {
      if (cy > pos.trimY + 0.01 && cy < pos.trimY + artH - 0.01) {
        log(`  ⚠ ERRO: corte Y=${cy.toFixed(2)} cai dentro da arte [${pos.c},${pos.r}]`);
        cutOk = false;
      }
    }
  }
  if (cutOk && count > 0) log('  ✓ Nenhuma linha de corte cai dentro de uma arte.');

  return {
    artW, artH, bld,
    sheetW, sheetH, rawSheetW, rawSheetH, landscape, trimSheet,
    cols, rows, count, autoCols, autoRows,
    gridW, gridH, startX, startY,
    positions, cutX, cutY,
    utilization, warnings,
    gap, margin,
  };
}

// ── Step & Repeat: plano completo (auto e manual) ─────────────────────────────

/**
 * Plano do Step & Repeat: a MESMA arte repetida em grade.
 * Difere da Imposição (que distribui páginas diferentes) mas usa a mesma
 * regra de sangria compartilhada: cheia na borda externa, min(bleed, gap/2)
 * entre vizinhos — e as mesmas linhas de corte no centro dos gaps.
 *
 * opts:
 *   mode         — 'auto' (folha fixa, grade máxima, rotação opcional)
 *                  'manual' (cols×rows definem a folha resultante)
 *   sheet        — { w, h } (modo auto)
 *   landscape    — boolean (modo auto)
 *   rotationMode — 'auto' | '0' | '90' (modo auto; manual é sempre 0°)
 *   cols, rows   — grade manual
 *   gap          — gap uniforme (modo auto)
 *   gapH, gapV   — gaps por eixo (modo manual)
 *   margin       — margem da folha
 *
 * Retorna o mesmo shape de calcImpositionPlan (positions com bleeds efetivos,
 * cutX/cutY, sheetW/H...) + { rotated, srcArtW, srcArtH, srcBld }.
 */
export function calcStepRepeatPlan(wsState, opts = {}) {
  const {
    mode = 'auto',
    sheet = { w: 320, h: 450 },
    landscape = false,
    rotationMode = 'auto',
    cols: userCols = 2,
    rows: userRows = 2,
    gap = 5,
    gapH = 5,
    gapV = 5,
    margin = 7,
    keepSource = false,
  } = opts;

  // keepSource: a unidade repetida é a PÁGINA INTEIRA (MediaBox), preservando as
  // marcas já embutidas (booklet), em vez do TrimBox. Sem sangria compartilhada.
  const trimSize = artSizeMm(wsState);
  const srcArtW = keepSource ? wsState.media.w : trimSize.artW;
  const srcArtH = keepSource ? wsState.media.h : trimSize.artH;
  const srcBld = (keepSource || !hasTrimBox(wsState))
    ? { left: 0, right: 0, top: 0, bot: 0 }
    : bleedOffsetsMm(wsState);

  let rotated, cols, rows, gH, gV, sheetW, sheetH, startX, startY;

  if (mode === 'auto') {
    const dims = sheetSizeMm(sheet, landscape);
    sheetW = dims.sheetW; sheetH = dims.sheetH;
    const lay = calcLayout(srcArtW, srcArtH, sheetW, sheetH, margin, gap, rotationMode);
    rotated = lay.rotated; cols = lay.cols; rows = lay.rows;
    gH = gap; gV = gap;
  } else {
    rotated = false;
    cols = Math.max(1, userCols); rows = Math.max(1, userRows);
    gH = gapH; gV = gapV;
    const s = calcStepRepeatSheetSize(cols, rows, srcArtW, srcArtH, gH, gV, margin);
    sheetW = s.sheetW; sheetH = s.sheetH;
  }

  // Dimensões efetivas da arte na folha (pós-rotação)
  const artW = rotated ? srcArtH : srcArtW;
  const artH = rotated ? srcArtW : srcArtH;

  // Sangria efetiva por lado NA FOLHA (remapeada se rotacionada 90° CCW:
  // topo da fonte vira esquerda; esquerda vira baixo; baixo vira direita; direita vira topo)
  const bld = rotated
    ? { left: srcBld.top, bot: srcBld.left, right: srcBld.bot, top: srcBld.right }
    : { ...srcBld };

  const count = cols * rows;
  const gridW = cols > 0 ? cols * artW + (cols - 1) * gH : 0;
  const gridH = rows > 0 ? rows * artH + (rows - 1) * gV : 0;
  startX = count > 0 ? (sheetW - gridW) / 2 : 0;
  startY = count > 0 ? (sheetH - gridH) / 2 : 0;

  const positions = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      positions.push({
        c, r,
        trimX: startX + c * (artW + gH),
        trimY: startY + r * (artH + gV),
        bleedL: c === 0        ? bld.left  : Math.min(bld.left,  gH / 2),
        bleedR: c === cols - 1 ? bld.right : Math.min(bld.right, gH / 2),
        bleedB: r === 0        ? bld.bot   : Math.min(bld.bot,   gV / 2),
        bleedT: r === rows - 1 ? bld.top   : Math.min(bld.top,   gV / 2),
      });
    }
  }

  const cutX = [];
  if (cols > 0) {
    cutX.push(startX);
    for (let c = 0; c < cols - 1; c++) cutX.push(startX + (c + 1) * artW + c * gH + gH / 2);
    cutX.push(startX + gridW);
  }
  const cutY = [];
  if (rows > 0) {
    cutY.push(startY);
    for (let r = 0; r < rows - 1; r++) cutY.push(startY + (r + 1) * artH + r * gV + gV / 2);
    cutY.push(startY + gridH);
  }

  const utilization = sheetW * sheetH > 0
    ? Math.round(count * artW * artH / (sheetW * sheetH) * 1000) / 10
    : 0;

  const warnings = [];
  if (count === 0) warnings.push('A arte não cabe na folha com esses parâmetros.');
  if (count > 0 && (startX < bld.left || startX < bld.right))
    warnings.push('Margem horizontal insuficiente para a sangria externa.');
  if (count > 0 && (startY < bld.bot || startY < bld.top))
    warnings.push('Margem vertical insuficiente para a sangria externa.');

  return {
    artW, artH, bld, srcArtW, srcArtH, srcBld, rotated,
    sheetW, sheetH, cols, rows, count,
    gridW, gridH, startX, startY,
    positions, cutX, cutY,
    utilization, warnings,
    // gap único p/ clip das marcas: o menor dos eixos (conservador, nunca invade)
    gap: Math.min(gH, gV), gapH: gH, gapV: gV, margin,
  };
}

// ── Booklet (saddle-stitch) ───────────────────────────────────────────────────

/**
 * Ordem de páginas para caderno dobrado e grampeado.
 * Completa com brancas (0) até múltiplo de 4.
 *
 * Ex. 8 páginas → F1:[8,1] V1:[2,7] F2:[6,3] V2:[4,5]
 *
 * @returns {{ padded, blanks, sheetCount, spreads: Array<{side, left, right}> }}
 *          left/right são números de página 1-based; 0 = página em branco.
 */
export function calcBookletSpreads(pageCount) {
  const padded = Math.max(4, Math.ceil(pageCount / 4) * 4);
  const blanks = padded - pageCount;
  const sheetCount = padded / 4;
  const spreads = [];
  for (let s = 0; s < sheetCount; s++) {
    const fL = padded - 2 * s, fR = 1 + 2 * s;
    const bL = 2 + 2 * s,      bR = padded - 1 - 2 * s;
    spreads.push({ side: 'front', left: fL > pageCount ? 0 : fL, right: fR > pageCount ? 0 : fR });
    spreads.push({ side: 'back',  left: bL > pageCount ? 0 : bL, right: bR > pageCount ? 0 : bR });
  }
  return { padded, blanks, sheetCount, spreads };
}

/**
 * Lombada quadrada (cola/PUR): o miolo é dividido em CADERNOS de `sigPages`
 * páginas (múltiplo de 4); cada caderno é dobrado como um livreto próprio e os
 * cadernos são empilhados na ordem. Ex. 32 págs em cadernos de 16 →
 * caderno 1 = págs 1–16, caderno 2 = págs 17–32.
 *
 * O último caderno, se incompleto, é completado com brancas até o tamanho
 * cheio (fill 'full') ou só até múltiplo de 4 (fill 'mult4').
 * Com um único caderno o resultado é idêntico ao calcBookletSpreads.
 *
 * Cada spread traz `creepT` (0..1 = posição da folha DENTRO do caderno), para o
 * creep recomeçar a cada caderno, e `signature` (1-based).
 *
 * @returns {{ padded, blanks, sheetCount, signatures, spreads }}
 */
export function calcBookletSignatures(pageCount, sigPages = 16, fill = 'full') {
  const sig = Math.max(4, Math.round(sigPages / 4) * 4);
  const spreads = [];
  const signatures = [];
  let start = 0, padded = 0, sheetCount = 0;
  while (start < pageCount || start === 0) {
    const remaining = pageCount - start;
    const size = remaining >= sig ? sig : (fill === 'mult4' ? Math.max(4, Math.ceil(remaining / 4) * 4) : sig);
    const sheets = size / 4;
    const at = n => {             // página local (1..size) → página do documento
      const g = start + n;
      return n > remaining || g > pageCount ? 0 : g;
    };
    for (let s = 0; s < sheets; s++) {
      const creepT = sheets > 1 ? s / (sheets - 1) : 0;
      const signature = signatures.length + 1;
      spreads.push({ side: 'front', left: at(size - 2 * s), right: at(1 + 2 * s), creepT, signature });
      spreads.push({ side: 'back',  left: at(2 + 2 * s),    right: at(size - 1 - 2 * s), creepT, signature });
    }
    signatures.push({ first: start + 1, last: Math.min(start + size, pageCount), size, sheets });
    padded += size; sheetCount += sheets; start += size;
  }
  return { padded, blanks: padded - pageCount, sheetCount, signatures, spreads };
}

// ── Corte e empilha (cut & stack) ─────────────────────────────────────────────

/**
 * Mapeia célula (ordem visual) + folha → página do documento, de modo que,
 * após cortar a pilha de folhas, cada pilha de posição contenha páginas em
 * sequência e as pilhas empilhadas (na ordem visual) reconstituam 1..N.
 *
 * @param {number} cellIdx   índice da célula em ordem visual (0-based)
 * @param {number} sheetIdx  índice da folha (0-based)
 * @param {number} sheetCount total de folhas
 * @returns {number} página 1-based, ou 0 se além do total (branca)
 */
export function cutStackPage(cellIdx, sheetIdx, sheetCount, pageCount) {
  const p = cellIdx * sheetCount + sheetIdx + 1;
  return p <= pageCount ? p : 0;
}

/**
 * Sub-plano do Step & Repeat para uma página de tamanho DIFERENTE do mestre.
 *
 * Comportamento observado no Quite Imposing (validado contra PDF de referência):
 * o bloco/área de layout é definido pelo plano mestre; páginas de outro tamanho
 * recebem sua própria grade DENTRO dessa área, alinhadas ao TOPO da área
 * (mesma linha superior das demais folhas) e centralizadas horizontalmente.
 * Sem TrimBox mapeável para o tamanho divergente → sangria 0.
 *
 * @returns mesmo shape de calcStepRepeatPlan (positions/cutX/cutY/etc.)
 */
export function calcStepRepeatSubPlan(masterPlan, pageW, pageH) {
  const { sheetW, sheetH, gapH, gapV, startX, startY, gridW, gridH } = masterPlan;

  const cols = pageW > 0 ? Math.max(0, Math.floor((gridW + gapH + FIT_EPS) / (pageW + gapH))) : 0;
  const rows = pageH > 0 ? Math.max(0, Math.floor((gridH + gapV + FIT_EPS) / (pageH + gapV))) : 0;
  const count = cols * rows;

  const subGridW = cols > 0 ? cols * pageW + (cols - 1) * gapH : 0;
  const subGridH = rows > 0 ? rows * pageH + (rows - 1) * gapV : 0;

  // Horizontal: centralizado na área mestre; vertical: TOPO alinhado ao topo da área
  const subStartX = startX + (gridW - subGridW) / 2;
  const areaTop   = startY + gridH;
  const subStartY = areaTop - subGridH;

  const positions = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      positions.push({
        c, r,
        trimX: subStartX + c * (pageW + gapH),
        trimY: subStartY + r * (pageH + gapV),
        bleedL: 0, bleedR: 0, bleedT: 0, bleedB: 0,
      });
    }
  }

  const cutX = [];
  if (cols > 0) {
    cutX.push(subStartX);
    for (let c = 0; c < cols - 1; c++) cutX.push(subStartX + (c + 1) * pageW + c * gapH + gapH / 2);
    cutX.push(subStartX + subGridW);
  }
  const cutY = [];
  if (rows > 0) {
    cutY.push(subStartY);
    for (let r = 0; r < rows - 1; r++) cutY.push(subStartY + (r + 1) * pageH + r * gapV + gapV / 2);
    cutY.push(subStartY + subGridH);
  }

  return {
    artW: pageW, artH: pageH,
    bld: { left: 0, right: 0, top: 0, bot: 0 },
    rotated: false,
    sheetW, sheetH, cols, rows, count,
    gridW: subGridW, gridH: subGridH, startX: subStartX, startY: subStartY,
    positions, cutX, cutY,
    utilization: sheetW * sheetH > 0 ? Math.round(count * pageW * pageH / (sheetW * sheetH) * 1000) / 10 : 0,
    warnings: count === 0 ? ['A página não cabe na área de layout.'] : [],
    gap: Math.min(gapH, gapV), gapH, gapV, margin: masterPlan.margin,
  };
}

/**
 * Tamanho automático da folha do booklet, regra observada no Quite Imposing:
 * largura = 2 × página mais larga + 2 × margem; altura = página mais alta + 2 × margem.
 * (Referência: fonte com páginas 297×210 e uma 297×317,48, margem 15
 *  → folha 624 × 347,48.)
 */
export function calcBookletAutoSheet(pageSizes, margin = 15) {
  const maxW = Math.max(...pageSizes.map(s => s.w), 0);
  const maxH = Math.max(...pageSizes.map(s => s.h), 0);
  return { sheetW: 2 * maxW + 2 * margin, sheetH: maxH + 2 * margin, maxW, maxH };
}

/**
 * Corte e empilha FRENTE E VERSO (documento com páginas alternadas 1F,1V,2F,2V…).
 *
 * Cada "item" (frente+verso) ocupa a mesma posição física na prancha: a frente
 * na página de frente da prancha, o verso na de verso. Ao virar a folha na
 * impressão duplex, as células se espelham — por isso o verso é montado
 * espelhado, para frente e verso de cada item casarem fisicamente.
 *
 * @param {number} colVisual  coluna visual da célula (0-based, esq→dir)
 * @param {number} rowVisual  linha visual da célula (0-based, topo→baixo)
 * @param {number} sheetIdx   prancha física (0-based)
 * @param {number} sheetCount total de pranchas
 * @param {number} cols,rows  grade
 * @param {number} pageCount  páginas do documento de entrada
 * @param {'front'|'back'} side  lado da prancha sendo montado
 * @param {'long'|'short'} flipEdge  viragem: borda longa espelha colunas,
 *                                   borda curta espelha linhas
 * @returns {number} página fonte 1-based, ou 0 = branca
 */
export function cutStackDuplexSource(colVisual, rowVisual, sheetIdx, sheetCount, cols, rows, pageCount, side, flipEdge = 'long') {
  const itemCount = Math.ceil(pageCount / 2);
  let col = colVisual, row = rowVisual;
  if (side === 'back') {
    if (flipEdge === 'long') col = cols - 1 - colVisual;   // espelha colunas
    else                     row = rows - 1 - rowVisual;   // espelha linhas
  }
  const cellIdx = row * cols + col;                        // célula física (ordem visual da frente)
  const item = cellIdx * sheetCount + sheetIdx;            // pilha sequencial por posição
  if (item >= itemCount) return 0;
  const page = side === 'front' ? item * 2 + 1 : item * 2 + 2;
  return page <= pageCount ? page : 0;                     // verso do último item pode não existir
}
