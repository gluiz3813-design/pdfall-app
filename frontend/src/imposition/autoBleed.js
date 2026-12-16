/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Sangria automática por ESPELHAMENTO DE BORDA — portado do gerador de sangria
// validado da Dayall (gerador-sangria_VF_.html). Estratégia decidida com o Luiz:
// pré-processar a arte (gerar sangria espelhada) ANTES de impor, para não tocar
// no pipeline de imposição já validado contra o Quite Imposing.
//
// Técnica (idêntica ao HTML de referência):
//  • rasteriza a página (pdf.js) para obter os pixels da arte;
//  • compõe um "anel" de sangria espelhando as bordas para fora (com base
//    esticada por baixo, garantindo zero pixel vazio se a sangria > área);
//  • no PDF de saída, o VETOR original é preservado 100% por cima e apenas as
//    4 tiras do anel entram como PNG sem perda por baixo (300 DPI).
//
// Resultado: um PDF cujo TrimBox = arte original e BleedBox = arte + sangria
// espelhada. Esse PDF entra na Imposição/Step & Repeat como arte que já tem
// sangria real — sem nenhuma mudança nas funções de geração.

import { bakeRotation, computePageBoxes } from '../utils/docOps.js';
import { releasePage } from '../lib/pdfPages.js';

const PT_PER_MM = 72 / 25.4;
const mm2pt = mm => mm * PT_PER_MM;
const PDF_RING_DPI = 300;          // resolução do anel (igual ao HTML)
const MAX_CANVAS_DIM = 12000;      // trava por DIMENSÃO do canvas
// Teto por ÁREA (megapixels): no caminho raster (página inteira — PDFs sem vetor
// ou rotacionados), formatos grandes a 300 DPI explodem a memória e TRAVAM a aba
// (um 90×120 cm chega a ~150 MP ≈ 600 MB de RGBA). Limitamos a área do canvas; o
// DPI cai só em formatos grandes — A4/A3 continuam em 300 DPI (ficam sob o teto).
// A sangria é uma faixa espelhada que sai fora da linha de corte, então uma
// resolução menor no formato grande é imperceptível no impresso.
const MAX_MEGAPIXELS = 24e6;       // ~24 MP → ~96 MB por canvas
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// DPI seguro: reduz em páginas gigantes para não estourar o canvas nem travar.
function safeDPI(requested, effWpt, effHpt, bleedPt) {
  const wIn = (effWpt + 2 * bleedPt) / 72;
  const hIn = (effHpt + 2 * bleedPt) / 72;
  const maxByW = wIn > 0 ? MAX_CANVAS_DIM / wIn : requested;
  const maxByH = hIn > 0 ? MAX_CANVAS_DIM / hIn : requested;
  const area   = wIn * hIn;
  const maxByArea = area > 0 ? Math.sqrt(MAX_MEGAPIXELS / area) : requested;
  return Math.max(72, Math.floor(Math.min(requested, maxByW, maxByH, maxByArea)));
}

function freeCanvas(c) { if (c) { c.width = 0; c.height = 0; } }

// Recorta uma região retangular de um canvas num novo canvas branco.
function cropCanvasRegion(canvas, sx, sy, sw, sh) {
  const c = document.createElement('canvas');
  c.width  = Math.max(1, Math.round(sw));
  c.height = Math.max(1, Math.round(sh));
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(canvas,
    Math.round(sx), Math.round(sy), Math.round(sw), Math.round(sh),
    0, 0, c.width, c.height
  );
  return c;
}

// Rasteriza a página do pdf.js num canvas branco à resolução dpi.
async function renderSource(pdfjsDoc, pageNum, dpi) {
  const page = await pdfjsDoc.getPage(pageNum);
  const vp = page.getViewport({ scale: dpi / 72 });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(vp.width));
  canvas.height = Math.max(1, Math.round(vp.height));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: vp, background: 'rgba(255,255,255,1)' }).promise;
  releasePage(page);
  return canvas;
}


// ── OTIMIZAÇÃO DE DESEMPENHO (anel sem rasterizar o miolo) ────────────────────
// O espelhamento só precisa dos pixels PRÓXIMOS ÀS BORDAS da arte. Rasterizar a
// página inteira a 300 DPI só para usar 3 mm de cada beirada desperdiça memória
// de forma explosiva em formatos grandes (um 90×120 cm chega a ~150 megapixels =
// ~600 MB por canvas, e o compose dobra isso). Aqui renderizamos apenas as 4
// FAIXAS de borda — custo 2·bd·(W+H) pixels em vez de W·H.
//
// pdf.js: page.render aceita `transform` ("Additional transform, applied just
// before viewport transform"), permitindo renderizar uma sub-região num canvas
// do tamanho da faixa. Técnica padrão de tiling.

// Renderiza a região [rx, ry, rw, rh] (em px, coords do canvas da página) da página.
//
// IMPORTANTE (pdf.js): guardamos o RenderTask e aguardamos a .promise antes de
// devolver o canvas. As 4 faixas de uma página compartilham o MESMO objeto
// PDFPageProxy (pdfjsDoc.getPage(i) é cacheado — retorna sempre a mesma página),
// então os renders PRECISAM ser estritamente seriais: cada faixa só começa depois
// que a anterior terminou. Em caso de erro (ex.: "Cannot use the same canvas
// during multiple render() operations", quando algum estado de render anterior
// não foi liberado a tempo), cancelamos a task e propagamos — o chamador cai no
// render completo da página, que é o caminho comprovadamente estável.
async function renderRegion(page, scale, rx, ry, rw, rh) {
  const vp = page.getViewport({ scale });
  const c = document.createElement('canvas');
  c.width  = Math.max(1, Math.round(rw));
  c.height = Math.max(1, Math.round(rh));
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, c.width, c.height);
  const task = page.render({
    canvasContext: ctx,
    viewport: vp,
    transform: [1, 0, 0, 1, -Math.round(rx), -Math.round(ry)],
    background: 'rgba(255,255,255,1)',
  });
  try {
    await task.promise;
  } catch (e) {
    try { task.cancel(); } catch { /* já finalizada/cancelada */ }
    freeCanvas(c);
    throw e;
  }
  return c;
}

/**
 * Monta as 4 tiras do anel de sangria a partir das 4 faixas de borda da arte.
 * Produz EXATAMENTE as mesmas tiras que composeBleed()+extractStrips() produziriam
 * a partir da arte inteira (equivalência validada pixel a pixel em tests/).
 *
 * @param {{top,bottom,left,right}} bands  faixas de borda (top/bottom: W×bd; left/right: bd×H)
 * @param {number} W,H  tamanho da arte em px
 * @param {number} b    sangria em px
 */
export function buildRingStrips(bands, W, H, b, mkCanvas = defaultCanvas) {
  const bd = Math.min(b, W, H);
  const { top, bottom, left, right } = bands;

  // ── tira SUPERIOR: (W+2b) × b — inclui os dois cantos de cima
  const T = mkCanvas(W + 2 * b, b);
  {
    const x = T.getContext('2d');
    // base esticada (linha da borda), cobre inclusive os cantos
    x.drawImage(top, 0, 0, W, 1, b, 0, W, b);
    x.drawImage(top, 0, 0, 1, 1, 0, 0, b, b);
    x.drawImage(top, W - 1, 0, 1, 1, b + W, 0, b, b);
    // espelho da borda superior
    x.save(); x.translate(b, b); x.scale(1, -1);
    x.drawImage(top, 0, 0, W, bd, 0, 0, W, bd); x.restore();
    // cantos espelhados nos dois eixos
    x.save(); x.translate(b, b); x.scale(-1, -1);
    x.drawImage(top, 0, 0, bd, bd, 0, 0, bd, bd); x.restore();
    x.save(); x.translate(b + W, b); x.scale(-1, -1);
    x.drawImage(top, W - bd, 0, bd, bd, -bd, 0, bd, bd); x.restore();
  }

  // ── tira INFERIOR: (W+2b) × b — a faixa `bottom` tem as ÚLTIMAS bd linhas da arte
  const B = mkCanvas(W + 2 * b, b);
  {
    const x = B.getContext('2d');
    x.drawImage(bottom, 0, bd - 1, W, 1, b, 0, W, b);
    x.drawImage(bottom, 0, bd - 1, 1, 1, 0, 0, b, b);
    x.drawImage(bottom, W - 1, bd - 1, 1, 1, b + W, 0, b, b);
    x.save(); x.translate(b, 0); x.scale(1, -1);
    x.drawImage(bottom, 0, 0, W, bd, 0, -bd, W, bd); x.restore();
    x.save(); x.translate(b, 0); x.scale(-1, -1);
    x.drawImage(bottom, 0, 0, bd, bd, 0, -bd, bd, bd); x.restore();
    x.save(); x.translate(b + W, 0); x.scale(-1, -1);
    x.drawImage(bottom, W - bd, 0, bd, bd, -bd, -bd, bd, bd); x.restore();
  }

  // ── tira ESQUERDA: b × H (sem cantos — já estão em T/B)
  const L = mkCanvas(b, H);
  {
    const x = L.getContext('2d');
    x.drawImage(left, 0, 0, 1, H, 0, 0, b, H);
    x.save(); x.translate(b, 0); x.scale(-1, 1);
    x.drawImage(left, 0, 0, bd, H, 0, 0, bd, H); x.restore();
  }

  // ── tira DIREITA: b × H — a faixa `right` tem as ÚLTIMAS bd colunas da arte
  const R = mkCanvas(b, H);
  {
    const x = R.getContext('2d');
    x.drawImage(right, bd - 1, 0, 1, H, 0, 0, b, H);
    x.save(); x.scale(-1, 1);
    x.drawImage(right, 0, 0, bd, H, -bd, 0, bd, H); x.restore();
  }

  return { top: T, bottom: B, left: L, right: R };
}

function defaultCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

// ── SANGRIA VETORIAL (preserva CMYK, sem rasterizar) ──────────────────────────
// Espelha a PRÓPRIA arte vetorial para as 4 bordas + 4 cantos, usando UM único
// XObject (a arte já embutida) desenhado 8× com clip + matriz de espelho. Assim a
// sangria é o mesmo vetor CMYK da arte — cor idêntica, sem emenda RGB/CMYK, e o
// arquivo NÃO infla (um só XObject, não 8 cópias do conteúdo).
//
// Requer os operadores de conteúdo do pdf-lib. Se algum faltar, o chamador cai no
// caminho raster antigo. `embArt` = página embutida (clipada ao TrimBox).
function vectorOpsAvailable() {
  const P = window.PDFLib || {};
  return ['pushGraphicsState', 'popGraphicsState', 'concatTransformationMatrix',
          'moveTo', 'lineTo', 'closePath', 'clip', 'endPath', 'PDFName']
    .every(k => typeof P[k] === 'function' || k === 'PDFName') && (P.drawObject || P.paintXObject);
}

function drawVectorMirrorBleed(outDoc, outPage, embArt, effW, effH, bleedPt) {
  const {
    PDFName, pushGraphicsState, popGraphicsState, concatTransformationMatrix,
    moveTo, lineTo, closePath, clip, endPath,
  } = window.PDFLib;
  const doObj = window.PDFLib.drawObject || window.PDFLib.paintXObject;
  const b = bleedPt;

  // Registra o XObject da arte uma vez nos Resources da página.
  const res = outPage.node.Resources();
  let xo = res.lookup(PDFName.of('XObject'));
  if (!xo) { xo = outDoc.context.obj({}); res.set(PDFName.of('XObject'), xo); }
  const NAME = 'PDFallBleedArt';
  xo.set(PDFName.of(NAME), embArt.ref);

  // Overlap: cada faixa espelhada é clipada com ~0.75pt A MAIS em cada lado, para
  // as regiões vizinhas (e a arte por cima) se sobreporem e NÃO deixarem uma
  // costura fininha (antialiasing) no encontro dos clips. A arte, desenhada por
  // último SEM clip, cobre todo o excesso que invade o miolo — nada vaza.
  const OV = 0.75;
  const rectClip = (x, y, w, h) =>
    [moveTo(x - OV, y - OV), lineTo(x + w + OV, y - OV), lineTo(x + w + OV, y + h + OV), lineTo(x - OV, y + h + OV), closePath(), clip(), endPath()];
  const draw = (cm, clipRect) => outPage.pushOperators(
    pushGraphicsState(),
    ...(clipRect ? rectClip(...clipRect) : []),
    concatTransformationMatrix(...cm),
    doObj(NAME),
    popGraphicsState(),
  );

  // 8 espelhos (mesma arte). cm = [a,b,c,d,e,f]; clip = [x,y,w,h] na página de saída.
  draw([1, 0, 0, -1, b, b + 2 * effH],          [b, b + effH, effW, b]);          // topo
  draw([1, 0, 0, -1, b, b],                     [b, 0, effW, b]);                 // base
  draw([-1, 0, 0, 1, b, b],                     [0, b, b, effH]);                 // esquerda
  draw([-1, 0, 0, 1, b + 2 * effW, b],          [b + effW, b, b, effH]);          // direita
  draw([-1, 0, 0, -1, b, b + 2 * effH],         [0, b + effH, b, b]);             // canto TL
  draw([-1, 0, 0, -1, b + 2 * effW, b + 2 * effH], [b + effW, b + effH, b, b]);   // canto TR
  draw([-1, 0, 0, -1, b, b],                    [0, 0, b, b]);                    // canto BL
  draw([-1, 0, 0, -1, b + 2 * effW, b],         [b + effW, 0, b, b]);             // canto BR
  // Arte original por cima, sem clip.
  draw([1, 0, 0, 1, b, b], null);
}

// Compõe o anel de sangria espelhando as bordas (idêntico ao composeBleed do HTML).
export function composeBleed(src, bleedPx, mkCanvas = defaultCanvas) {
  const W = src.width, H = src.height;
  const b = clamp(Math.round(bleedPx), 1, MAX_CANVAS_DIM);
  const out = mkCanvas(W + 2 * b, H + 2 * b);
  const ctx = out.getContext('2d');

  // Base esticada cobre tudo primeiro (evita pixel vazio se sangria > área espelhável)
  ctx.drawImage(src, 0, 0, W, 1, b, 0, W, b);
  ctx.drawImage(src, 0, H - 1, W, 1, b, H + b, W, b);
  ctx.drawImage(src, 0, 0, 1, H, 0, b, b, H);
  ctx.drawImage(src, W - 1, 0, 1, H, W + b, b, b, H);
  ctx.drawImage(src, 0, 0, 1, 1, 0, 0, b, b);
  ctx.drawImage(src, W - 1, 0, 1, 1, W + b, 0, b, b);
  ctx.drawImage(src, 0, H - 1, 1, 1, 0, H + b, b, b);
  ctx.drawImage(src, W - 1, H - 1, 1, 1, W + b, H + b, b, b);

  // Espelhamento real das bordas
  const bd = Math.min(b, W, H);
  ctx.save(); ctx.translate(b, b); ctx.scale(-1, 1); ctx.drawImage(src, 0, 0, bd, H, 0, 0, bd, H); ctx.restore();
  ctx.save(); ctx.translate(b + W, b); ctx.scale(-1, 1); ctx.drawImage(src, W - bd, 0, bd, H, -bd, 0, bd, H); ctx.restore();
  ctx.save(); ctx.translate(b, b); ctx.scale(1, -1); ctx.drawImage(src, 0, 0, W, bd, 0, 0, W, bd); ctx.restore();
  ctx.save(); ctx.translate(b, b + H); ctx.scale(1, -1); ctx.drawImage(src, 0, H - bd, W, bd, 0, -bd, W, bd); ctx.restore();
  ctx.save(); ctx.translate(b, b); ctx.scale(-1, -1); ctx.drawImage(src, 0, 0, bd, bd, 0, 0, bd, bd); ctx.restore();
  ctx.save(); ctx.translate(b + W, b); ctx.scale(-1, -1); ctx.drawImage(src, W - bd, 0, bd, bd, -bd, 0, bd, bd); ctx.restore();
  ctx.save(); ctx.translate(b, b + H); ctx.scale(-1, -1); ctx.drawImage(src, 0, H - bd, bd, bd, 0, -bd, bd, bd); ctx.restore();
  ctx.save(); ctx.translate(b + W, b + H); ctx.scale(-1, -1); ctx.drawImage(src, W - bd, H - bd, bd, bd, -bd, -bd, bd, bd); ctx.restore();

  // Conteúdo original por cima, intacto (só usado no fallback raster)
  ctx.drawImage(src, b, b);
  return out;
}

// Recorta as 4 tiras do anel (sem o miolo), para o modo vetor.
export function extractStrips(composed, b, WpxContent, HpxContent, mkCanvas = defaultCanvas) {
  const cw = composed.width, ch = composed.height;
  const cut = (sx, sy, sw, sh) => {
    const c = mkCanvas(sw, sh);
    c.getContext('2d').drawImage(composed, sx, sy, sw, sh, 0, 0, sw, sh);
    return c;
  };
  return {
    top:    cut(0, 0, cw, b),
    bottom: cut(0, ch - b, cw, b),
    left:   cut(0, b, b, HpxContent),
    right:  cut(cw - b, b, b, HpxContent),
  };
}

function canvasToBytes(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(async blob => {
      if (!blob) { reject(new Error('Falha ao codificar o anel de sangria (canvas grande demais para este navegador).')); return; }
      resolve(new Uint8Array(await blob.arrayBuffer()));
    }, 'image/png');
  });
}

/**
 * Posições (em pts) das 4 tiras do anel na página de saída, com uma pequena
 * SOBREPOSIÇÃO `ov` nas bordas internas para eliminar as LINHAS BRANCAS
 * (costuras) entre tiras vizinhas e entre tira e vetor — muito visíveis em
 * degradês. Cada tira mantém a borda EXTERNA na beirada da página e só invade o
 * miolo por `ov`; o vetor desenhado por cima cobre essa invasão. A ordem de
 * desenho (lados primeiro, depois base/topo) faz base/topo — que carregam os
 * cantos — cobrirem o transbordo vertical dos lados, mantendo os cantos certos.
 *
 * @param {{top,bottom,left,right}} strips  tiras já montadas (canvas)
 * @param {number} effW,effH  dimensões da arte/miolo em pts
 * @param {number} bleedPt    sangria por lado em pts (= margem m)
 * @param {number} [ov]       sobreposição em pts (padrão 1pt)
 * @returns {Array<{c,x,y,w,h}>} na ordem de desenho (lados → base → topo)
 */
function ringPlacement(strips, effW, effH, bleedPt, ov = 1) {
  const m = bleedPt;
  const pageW = effW + 2 * bleedPt;
  return [
    { c: strips.left,   x: 0,             y: m - ov,        w: bleedPt + ov, h: effH + 2 * ov },
    { c: strips.right,  x: m + effW - ov, y: m - ov,        w: bleedPt + ov, h: effH + 2 * ov },
    { c: strips.bottom, x: 0,             y: 0,             w: pageW,        h: bleedPt + ov  },
    { c: strips.top,    x: 0,             y: m + effH - ov, w: pageW,        h: bleedPt + ov  },
  ];
}

/**
 * Gera um novo PDF com sangria espelhada em todas as páginas.
 * O vetor e a rasterização são recortados ao TrimBox quando definido, evitando
 * que marcas de corte pré-existentes nas margens sejam espelhadas para a sangria.
 *
 * @param {Uint8Array} srcBytes  bytes do PDF original
 * @param {object} pdfjsDoc      documento pdf.js já aberto (para rasterizar)
 * @param {number} bleedMM       sangria por lado em mm (uniforme)
 * @param {object|null} wsState  estado do workspace (fallback quando PDF não tem TrimBox)
 * @param {(pct:number, msg:string)=>void} [onProgress]
 * @returns {Promise<Uint8Array>} PDF com TrimBox=arte e BleedBox=arte+sangria
 */
export async function generateBleedPDF(srcBytes, pdfjsDoc, bleedMM, wsState, onProgress = () => {}) {
  const { PDFDocument, PDFName, degrees } = window.PDFLib;
  const targetPt = mm2pt(clamp(bleedMM, 0.1, 20));

  // Página com /Rotate: o espelho trabalha no espaço SEM giro e a página de
  // saída nasce com /Rotate 0 — a página "deitava" e o anel saía torto. Antes
  // de tudo, o giro é assado na página (redesenhada em pé, caixas junto).
  const baked = await bakeRotation(srcBytes);
  if (baked !== srcBytes) {
    srcBytes = baked;
    if (window.pdfjsLib) pdfjsDoc = await window.pdfjsLib.getDocument({ data: baked.slice(0) }).promise;
  }

  const outDoc = await PDFDocument.create();
  const srcDoc = await PDFDocument.load(srcBytes.slice(0), { ignoreEncryption: true, throwOnInvalidObject: false });
  const total = srcDoc.getPageCount();

  // Pré-embute as páginas vetoriais, clipadas ao TrimBox quando definido.
  // Se a fonte tem marcas nas margens fora do TrimBox, elas ficam excluídas.
  const embedded = [];
  const pageInfos = [];

  // wsState.boxes.trim como fallback quando o PDF não tem TrimBox definido
  const wsTrim = wsState?.boxes?.trim;
  const hasWsTrimInfo = wsTrim &&
    (wsTrim.left > 0.5 || wsTrim.right > 0.5 || wsTrim.top > 0.5 || wsTrim.bot > 0.5);
  // O wsTrim (caixas da 1ª página analisada) só é válido para páginas do MESMO
  // tamanho. Em documentos COMBINADOS com páginas de tamanhos diferentes, cada
  // página que difere usa seu PRÓPRIO MediaBox — assim não aplicamos a margem da
  // página 0 a uma dimensão diferente (a sangria saía errada nas outras páginas).
  const wsMediaW = wsState?.mediaRect?.w ?? (wsState?.media?.w ? wsState.media.w * PT_PER_MM : null);
  const wsMediaH = wsState?.mediaRect?.h ?? (wsState?.media?.h ? wsState.media.h * PT_PER_MM : null);

  for (let i = 0; i < total; i++) {
    const pg = srcDoc.getPage(i);
    const mb = pg.getMediaBox();
    const rot = ((pg.getRotation().angle % 360) + 360) % 360;

    // Detectar TrimBox diferente do MediaBox → área real de arte
    let tb;
    try { tb = pg.getTrimBox(); } catch { tb = null; }
    const hasTrim = tb != null && (
      Math.abs(tb.x - mb.x)                          > 0.5 ||
      Math.abs(tb.y - mb.y)                          > 0.5 ||
      Math.abs(tb.width  - mb.width)                 > 0.5 ||
      Math.abs(tb.height - mb.height)                > 0.5
    );

    // wsTrim só se aplica quando a página casa com o tamanho analisado (1ª pág).
    const pageMatchesWs = wsMediaW != null && wsMediaH != null &&
      Math.abs(mb.width - wsMediaW) < 1 && Math.abs(mb.height - wsMediaH) < 1;
    const useWs = hasWsTrimInfo && pageMatchesWs;

    // Offset e dimensões da área de arte dentro do MediaBox (pts).
    // Prioridade: TrimBox do PDF → wsState.boxes.trim (só se casa o tamanho) → MediaBox.
    let effX, effY, effW, effH;
    if (hasTrim) {
      effX = tb.x - mb.x;  effY = tb.y - mb.y;
      effW = tb.width;      effH = tb.height;
    } else if (useWs) {
      effX = wsTrim.left  * PT_PER_MM;
      effY = wsTrim.bot   * PT_PER_MM;
      effW = mb.width  - (wsTrim.left + wsTrim.right) * PT_PER_MM;
      effH = mb.height - (wsTrim.bot  + wsTrim.top)   * PT_PER_MM;
    } else {
      effX = 0; effY = 0; effW = mb.width; effH = mb.height;
    }

    // Sangria REAL já existente (BleedBox declarado além do TrimBox, com o
    // conteúdo do designer): é mantida e o espelho só completa o que falta até
    // a sangria pedida. Sem BleedBox declarado não há sangria (regra do PDF e
    // do QI) — o pdf-lib devolveria o CropBox/MediaBox no lugar, por isso a
    // checagem é pela chave na página.
    let real = 0;
    if (hasTrim && pg.node.get(PDFName.of('BleedBox'))) {
      try {
        const bb = pg.getBleedBox();
        real = Math.min(
          tb.x - Math.max(bb.x, mb.x),
          Math.min(bb.x + bb.width, mb.x + mb.width) - (tb.x + tb.width),
          tb.y - Math.max(bb.y, mb.y),
          Math.min(bb.y + bb.height, mb.y + mb.height) - (tb.y + tb.height),
        );
        real = real > 0.05 ? Math.min(real, targetPt) : 0;
      } catch { real = 0; }
    }
    effX -= real; effY -= real; effW += 2 * real; effH += 2 * real;

    const useTrim = hasTrim || useWs;

    // Clip de embed: TrimBox (+ sangria real) ou MediaBox completo
    const clipBox = useTrim
      ? { left: mb.x + effX, bottom: mb.y + effY, right: mb.x + effX + effW, top: mb.y + effY + effH }
      : { left: mb.x, bottom: mb.y, right: mb.x + mb.width, top: mb.y + mb.height };

    try {
      embedded.push(await outDoc.embedPage(pg, clipBox));
    } catch (e) {
      console.warn('[PDFall autoBleed] página', i + 1, 'sem vetor, usará raster:', e?.message ?? e);
      embedded.push(null);
    }
    pageInfos.push({ mb, effX, effY, effW, effH, rot, useTrim, real });
    // Cede a thread a cada poucas páginas — embedPage é pesado em docs longos.
    if ((i & 7) === 7) await new Promise(r => setTimeout(r, 0));
  }

  for (let i = 1; i <= total; i++) {
    onProgress(Math.round(((i - 1) / total) * 100), `Sangria — página ${i} de ${total}`);
    const { mb, effX, effY, effW, effH, rot, useTrim, real } = pageInfos[i - 1];
    // Espelho só no que falta além da sangria real (sem sangria real = tudo).
    const bleedPt = Math.max(0, targetPt - real);
    const setBoxes = (pg, W, H) => {
      pg.setMediaBox(0, 0, W, H);
      pg.setBleedBox(0, 0, W, H);
      pg.setTrimBox(targetPt, targetPt, W - 2 * targetPt, H - 2 * targetPt);
    };

    // Sangria real já cobre o pedido: só recorta, sem espelho.
    if (bleedPt < 0.01 && embedded[i - 1]) {
      const outPage = outDoc.addPage([effW, effH]);
      outPage.drawPage(embedded[i - 1], { x: 0, y: 0 });
      setBoxes(outPage, effW, effH);
      continue;
    }

    const dpi = safeDPI(PDF_RING_DPI, effW, effH, bleedPt);
    const s   = dpi / 72;
    const bleedPx = clamp(Math.round(bleedPt * s), 1, MAX_CANVAS_DIM);
    const hasVector = !!embedded[i - 1];

    // CAMINHO VETORIAL (preferido p/ vetor sem rotação): espelha a própria arte
    // CMYK para a sangria — cor idêntica, sem rasterizar, sem emenda RGB/CMYK.
    // Exige art >= bleed em cada eixo (senão o espelho não preenche) e os
    // operadores de conteúdo do pdf-lib. Caso contrário, cai no raster abaixo.
    const useVectorMirror = hasVector && rot === 0 &&
      effW >= bleedPt && effH >= bleedPt && vectorOpsAvailable();

    if (useVectorMirror) {
      const pageW = effW + 2 * bleedPt;
      const pageH = effH + 2 * bleedPt;
      const outPage = outDoc.addPage([pageW, pageH]);
      const m = bleedPt;
      try {
        drawVectorMirrorBleed(outDoc, outPage, embedded[i - 1], effW, effH, bleedPt);
        setBoxes(outPage, pageW, pageH);
        await new Promise(r => setTimeout(r, 0));
        continue;  // página resolvida em vetor puro
      } catch (e) {
        // Falha inesperada nos operadores → remove a página e cai no raster.
        console.warn('[PDFall autoBleed] sangria vetorial falhou na página', i, '— usando raster:', e?.message ?? e);
        try { outDoc.removePage(outDoc.getPageCount() - 1); } catch { /* nada */ }
      }
    }

    // CAMINHO RÁPIDO (vetor + página sem rotação): renderiza SÓ as 4 faixas de
    // borda da arte, nunca o miolo. É o que torna formatos grandes viáveis.
    const fastPath = hasVector && rot === 0;

    let strips = null, composed = null, src = null;

    // CAMINHO RÁPIDO com REDE DE SEGURANÇA: se qualquer render de faixa falhar
    // (ex.: erro de canvas do pdf.js), descartamos o resultado parcial e caímos
    // no render completo SÓ desta página. Assim a ferramenta nunca quebra e a
    // saída nunca sai com faixa espelhada corrompida (degradê) — no pior caso a
    // página usa o caminho pesado, que é o comportamento antigo e estável.
    if (fastPath) {
      const Wpx = Math.max(1, Math.round(effW * s));
      const Hpx = Math.max(1, Math.round(effH * s));
      const bd  = Math.min(bleedPx, Wpx, Hpx);
      // arte no canvas da página (pdf.js inverte Y: topo do canvas = topo do MediaBox)
      const ax = effX * s;
      const ay = (mb.height - effY - effH) * s;

      const page = await pdfjsDoc.getPage(i);
      let bands = null;
      try {
        // Renders ESTRITAMENTE seriais (cada await conclui antes do próximo):
        // as 4 faixas compartilham o mesmo PDFPageProxy, encadear é obrigatório.
        const top    = await renderRegion(page, s, ax,            ay,            Wpx, bd);
        const bottom = await renderRegion(page, s, ax,            ay + Hpx - bd, Wpx, bd);
        const left   = await renderRegion(page, s, ax,            ay,            bd,  Hpx);
        const right  = await renderRegion(page, s, ax + Wpx - bd, ay,            bd,  Hpx);
        bands = { top, bottom, left, right };
        strips = buildRingStrips(bands, Wpx, Hpx, bleedPx);
      } catch (e) {
        console.warn('[PDFall autoBleed] caminho rápido falhou na página', i,
                     '— usando render completo:', e?.message ?? e);
        strips = null; // força o fallback abaixo
      } finally {
        if (bands) for (const k of ['top', 'bottom', 'left', 'right']) freeCanvas(bands[k]);
        releasePage(page);
      }
    }

    // Caminho completo: usado por páginas sem vetor, rotacionadas, OU quando o
    // caminho rápido acima falhou (strips continua null).
    if (!strips) {
      const fullCanvas = await renderSource(pdfjsDoc, i, dpi);
      const needsCrop = useTrim && (effX > 0.5 || effY > 0.5 ||
                         Math.abs(effW - mb.width) > 0.5 ||
                         Math.abs(effH - mb.height) > 0.5);
      if (needsCrop && rot === 0) {
        src = cropCanvasRegion(fullCanvas, effX * s, (mb.height - effY - effH) * s, effW * s, effH * s);
        freeCanvas(fullCanvas);
      } else {
        src = fullCanvas;
      }
      composed = composeBleed(src, bleedPx);
    }

    const pageW = effW + 2 * bleedPt;
    const pageH = effH + 2 * bleedPt;
    const outPage = outDoc.addPage([pageW, pageH]);
    const m = bleedPt;

    if (hasVector) {
      // Camada de baixo: 4 tiras do anel; camada de cima: vetor original
      if (!strips) strips = extractStrips(composed, bleedPx, src.width, src.height);
      const place = ringPlacement(strips, effW, effH, bleedPt);
      for (const strip of place) {
        const img = await outDoc.embedPng(await canvasToBytes(strip.c));
        outPage.drawImage(img, { x: strip.x, y: strip.y, width: strip.w, height: strip.h });
        freeCanvas(strip.c);
      }
      // Vetor por cima, respeitando a rotação da página
      const posByRot = {
        0:   { x: m,          y: m,           r: 0   },
        90:  { x: m,          y: m + effW,    r: -90 },
        180: { x: m + effW,   y: m + effH,    r: 180 },
        270: { x: m + effH,   y: m,           r: 90  },
      };
      const d = posByRot[rot] || posByRot[0];
      outPage.drawPage(embedded[i - 1], { x: d.x, y: d.y, rotate: degrees(d.r) });
    } else {
      // Fallback raster: composição inteira em PNG sem perda
      const img = await outDoc.embedPng(await canvasToBytes(composed));
      outPage.drawImage(img, { x: m - bleedPt, y: m - bleedPt, width: effW + 2 * bleedPt, height: effH + 2 * bleedPt });
    }

    setBoxes(outPage, pageW, pageH);

    freeCanvas(composed);
    freeCanvas(src);

    // Cede a thread para o navegador repintar a barra de progresso (evita "travado")
    await new Promise(r => setTimeout(r, 0));
  }

  onProgress(100, 'Gravando PDF…');
  const out = await outDoc.save();
  onProgress(100, 'Sangria pronta');
  return out;
}


/**
 * Variante rápida de generateBleedPDF: sem PDFDocument.load do source,
 * sem embedPage — só pdfjs + JPEG por página. Mais rápida porque:
 *   • nenhuma travessia do grafo de objetos PDF da fonte;
 *   • JPEG é ~10× mais veloz que PNG para codificar;
 *   • outDoc.save() é simples (só dados JPEG, sem XObjects complexos).
 * Sem diferença de cor: tudo passa pelo mesmo pipeline pdfjs → saída uniforme.
 *
 * @param {object} pdfjsDoc   documento pdf.js já aberto
 * @param {number} bleedMM    sangria por lado em mm (uniforme)
 * @param {(pct:number, msg:string)=>void} [onProgress]
 * @returns {Promise<Uint8Array>}
 */
export async function generateBleedRasterPDF(pdfjsDoc, bleedMM, onProgress = () => {}) {
  const { PDFDocument } = window.PDFLib;
  const bleedPt = mm2pt(clamp(bleedMM, 0.1, 20));
  const outDoc  = await PDFDocument.create();
  const total   = pdfjsDoc.numPages;

  for (let i = 1; i <= total; i++) {
    onProgress(Math.round(((i - 1) / total) * 100), `Sangria — página ${i} de ${total}`);

    const pg  = await pdfjsDoc.getPage(i);
    const vp  = pg.getViewport({ scale: 1 });
    const effW = vp.width;   // pts — após resize, MediaBox = TrimBox
    const effH = vp.height;

    const dpi        = safeDPI(PDF_RING_DPI, effW, effH, bleedPt);
    const fullCanvas = await renderSource(pdfjsDoc, i, dpi);
    const bleedPx    = clamp(Math.round(bleedPt * (dpi / 72)), 1, MAX_CANVAS_DIM);
    const composed   = composeBleed(fullCanvas, bleedPx);
    freeCanvas(fullCanvas);

    const pageW   = effW + 2 * bleedPt;
    const pageH   = effH + 2 * bleedPt;
    const outPage = outDoc.addPage([pageW, pageH]);

    const jpegBytes = await new Promise((resolve, reject) => {
      composed.toBlob(async blob => {
        if (!blob) { reject(new Error('Falha ao codificar JPEG da sangria')); return; }
        resolve(new Uint8Array(await blob.arrayBuffer()));
      }, 'image/jpeg', 0.95);
    });
    freeCanvas(composed);

    const img = await outDoc.embedJpg(jpegBytes);
    outPage.drawImage(img, { x: 0, y: 0, width: pageW, height: pageH });
    outPage.setMediaBox(0, 0, pageW, pageH);
    outPage.setBleedBox(0, 0, pageW, pageH);
    outPage.setTrimBox(bleedPt, bleedPt, effW, effH);
  }

  onProgress(100, 'Sangria pronta');
  return outDoc.save();
}

/**
 * MESMO RESULTADO de generateBleedRasterPDF (idêntica geometria de saída:
 * página = página inteira + `bleed` em todos os lados; TrimBox = página inteira),
 * porém MUITO mais leve em formatos grandes: o miolo é mantido como VETOR
 * (embedPage) e só as 4 FAIXAS de borda são rasterizadas para o espelhamento —
 * custo 2·bd·(W+H) px em vez de W·H (a página inteira a 300 DPI). Um 47×66 cm sai
 * de ~43 megapixels por página para umas poucas centenas de milhares.
 *
 * Rede de segurança POR PÁGINA: se o render de alguma faixa (ou o embed do vetor)
 * falhar, a página cai no caminho raster completo — idêntico a
 * generateBleedRasterPDF —, então a saída nunca quebra nem sai corrompida.
 *
 * @param {Uint8Array} srcBytes  bytes do PDF já redimensionado (vetor)
 * @param {object} pdfjsDoc      documento pdf.js do MESMO PDF (render das faixas)
 * @param {number} bleedMM       sangria por lado em mm (uniforme)
 * @param {(pct:number, msg:string)=>void} [onProgress]
 * @returns {Promise<Uint8Array>}
 */
export async function generateBleedVectorPDF(srcBytes, pdfjsDoc, bleedMM, onProgress = () => {}) {
  const { PDFDocument } = window.PDFLib;
  const bleedPt = mm2pt(clamp(bleedMM, 0.1, 20));
  const outDoc  = await PDFDocument.create();
  const srcDoc  = await PDFDocument.load(srcBytes.slice(0), { ignoreEncryption: true, throwOnInvalidObject: false });
  const total   = pdfjsDoc.numPages;

  for (let i = 1; i <= total; i++) {
    onProgress(Math.round(((i - 1) / total) * 100), `Sangria — página ${i} de ${total}`);

    const pg   = await pdfjsDoc.getPage(i);
    const vp   = pg.getViewport({ scale: 1 });
    const effW = vp.width;   // pts — página redimensionada inteira = "arte"
    const effH = vp.height;

    const dpi     = safeDPI(PDF_RING_DPI, effW, effH, bleedPt);
    const s       = dpi / 72;
    const bleedPx = clamp(Math.round(bleedPt * s), 1, MAX_CANVAS_DIM);

    const pageW   = effW + 2 * bleedPt;
    const pageH   = effH + 2 * bleedPt;
    const m       = bleedPt;
    const outPage = outDoc.addPage([pageW, pageH]);

    // Caminho VETOR + faixas (leve). Em qualquer erro → raster completo (abaixo).
    let done = false;
    let bands = null;
    try {
      const Wpx = Math.max(1, Math.round(effW * s));
      const Hpx = Math.max(1, Math.round(effH * s));
      const bd  = Math.min(bleedPx, Wpx, Hpx);

      // Renders ESTRITAMENTE seriais no mesmo PDFPageProxy (obrigatório).
      const top    = await renderRegion(pg, s, 0,        0,        Wpx, bd);
      const bottom = await renderRegion(pg, s, 0,        Hpx - bd, Wpx, bd);
      const left   = await renderRegion(pg, s, 0,        0,        bd,  Hpx);
      const right  = await renderRegion(pg, s, Wpx - bd, 0,        bd,  Hpx);
      bands = { top, bottom, left, right };
      const strips = buildRingStrips(bands, Wpx, Hpx, bleedPx);

      // 4 tiras do anel por baixo, com sobreposição para não deixar costura branca
      const place = ringPlacement(strips, effW, effH, bleedPt);
      for (const strip of place) {
        const img = await outDoc.embedPng(await canvasToBytes(strip.c));
        outPage.drawImage(img, { x: strip.x, y: strip.y, width: strip.w, height: strip.h });
        freeCanvas(strip.c);
      }
      // Vetor original por cima, cobrindo o miolo exatamente
      const emb = await outDoc.embedPage(srcDoc.getPage(i - 1));
      outPage.drawPage(emb, { x: m, y: m, width: effW, height: effH });
      done = true;
    } catch (e) {
      console.warn('[PDFall autoBleed] sangria vetor falhou na página', i, '— usando raster:', e?.message ?? e);
    } finally {
      if (bands) for (const k of ['top', 'bottom', 'left', 'right']) freeCanvas(bands[k]);
    }

    if (!done) {
      // Fallback raster completo (idêntico a generateBleedRasterPDF). O JPEG a
      // (0,0)×página inteira cobre quaisquer faixas parciais já desenhadas.
      const fullCanvas = await renderSource(pdfjsDoc, i, dpi);
      const composed   = composeBleed(fullCanvas, bleedPx);
      freeCanvas(fullCanvas);
      const jpegBytes = await new Promise((resolve, reject) => {
        composed.toBlob(async blob => {
          if (!blob) { reject(new Error('Falha ao codificar JPEG da sangria')); return; }
          resolve(new Uint8Array(await blob.arrayBuffer()));
        }, 'image/jpeg', 0.95);
      });
      freeCanvas(composed);
      const img = await outDoc.embedJpg(jpegBytes);
      outPage.drawImage(img, { x: 0, y: 0, width: pageW, height: pageH });
    }

    outPage.setMediaBox(0, 0, pageW, pageH);
    outPage.setBleedBox(0, 0, pageW, pageH);
    outPage.setTrimBox(m, m, effW, effH);

    // Cede a thread para a barra de progresso repintar (evita "travado")
    await new Promise(r => setTimeout(r, 0));
  }

  onProgress(100, 'Gravando PDF…');
  const out = await outDoc.save({ useObjectStreams: false, updateFieldAppearances: false });
  onProgress(100, 'Sangria pronta');
  return out;
}


/**
 * Prepara a arte com sangria espelhada e devolve um wsState pronto para impor.
 * O PDF resultante tem TrimBox = arte original e BleedBox = arte + sangria, então
 * o pipeline de imposição passa a enxergar a sangria como se fosse real.
 *
 * @returns {Promise<{ bytes: Uint8Array, wsState: object }>}
 */
export async function prepareArtWithBleed(srcBytes, pdfjsDoc, bleedMM, baseWsState, onProgress) {
  const bytes = await generateBleedPDF(srcBytes, pdfjsDoc, bleedMM, baseWsState, onProgress);
  const { PDFDocument } = window.PDFLib;
  const doc = await PDFDocument.load(bytes.slice(0), { ignoreEncryption: true });
  const page = doc.getPage(0);
  const media = page.getMediaBox();
  const trim  = page.getTrimBox();
  const bleed = page.getBleedBox();
  const toMm = pt => pt / PT_PER_MM;

  // Boxes como MARGENS do MediaBox (mm), no mesmo formato que o analyzer usa.
  const wsState = {
    ...baseWsState,
    pdfBytes: bytes,
    // Caixas POR PÁGINA do PDF novo — as do arquivo de origem não valem mais
    // (tamanhos mudaram) e as ferramentas de tamanhos mistos leem estas.
    pageBoxes: computePageBoxes(doc),
    mediaRect: { x: 0, y: 0, w: media.width, h: media.height },
    media: { w: toMm(media.width), h: toMm(media.height) },
    boxes: {
      trim: {
        left:  toMm(trim.x - media.x),
        bot:   toMm(trim.y - media.y),
        right: toMm(media.x + media.width  - (trim.x + trim.width)),
        top:   toMm(media.y + media.height - (trim.y + trim.height)),
      },
      bleed: {
        left:  toMm(bleed.x - media.x),
        bot:   toMm(bleed.y - media.y),
        right: toMm(media.x + media.width  - (bleed.x + bleed.width)),
        top:   toMm(media.y + media.height - (bleed.y + bleed.height)),
      },
    },
  };
  return { bytes, wsState };
}
