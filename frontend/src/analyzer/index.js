/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
import { mm, centerTrimRect, initBoxesFromDetection, PT_PER_MM } from '../utils/geometry.js';
import { detectCropMarks } from './detectCropMarks.js';
import { computePageBoxes, inspectAsync, repairAsync } from '../utils/docOps.js';

const DEBUG = false;
const log = (...a) => DEBUG && console.log(...a);

/**
 * PDF protegido/encriptado NÃO é processado (destravar por conta própria corrompe
 * o arquivo). Detectamos a proteção e avisamos o usuário para removê-la — melhor
 * que entregar um resultado bugado. PDFs normais passam direto.
 */
const PROTECTED_MSG = 'Este PDF está protegido/bloqueado (senha ou restrições de segurança). Remova a proteção no arquivo — por exemplo, abrindo no Acrobat/leitor e usando "Imprimir como PDF" — e tente novamente.';

async function assertNotProtected(bytes, PDFDocument) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let probe;
  try {
    probe = await PDFDocument.load(u8.slice(0), { ignoreEncryption: true });
  } catch {
    return;   // não deu pra sondar — o fluxo normal segue e trata o erro
  }
  if (probe.isEncrypted) throw new Error(PROTECTED_MSG);
}

const DAMAGED_MSG = 'Este PDF está danificado ou incompleto (pode ter sido cortado ao baixar, copiar ou salvar) e não deu para consertar. Baixe ou exporte o arquivo de novo e tente outra vez.';

// Abre o PDF; se a leitura falhar por arquivo "mal fechado", tenta consertar
// (repairAsync) e abre a versão consertada. PDF protegido não passa por aqui.
export async function analyzePDF(bytes, onProgress) {
  try {
    return await analyzeOnce(bytes, onProgress);
  } catch (e) {
    if (e?.message === PROTECTED_MSG) throw e;
    console.warn('[PDFall analyzer] leitura falhou, tentando consertar:', e?.message ?? e);
    onProgress('O arquivo parece danificado — tentando consertar…');
    let fixed;
    try { fixed = await repairAsync(bytes); }
    catch { throw new Error(DAMAGED_MSG); }
    try { return await analyzeOnce(fixed, onProgress); }
    catch { throw new Error(DAMAGED_MSG); }
  }
}

async function analyzeOnce(bytes, onProgress) {
  const { PDFDocument } = window.PDFLib;

  onProgress('Analisando boxes (TrimBox / BleedBox)…');
  // UMA leitura só no pdf-lib (antes eram duas: sondagem de proteção + leitura
  // real — o dobro de memória/tempo, pesado em arquivos de centenas de MB).
  // O pdf-lib NÃO destaca nem altera o buffer, então dispensa cópia.
  let libDoc;
  try {
    // Preferido: ler as caixas no worker (não trava a tela em arquivos grandes).
    libDoc = await inspectAsync(bytes);
  } catch {
    libDoc = null;   // sem worker ou falhou → leitura normal abaixo (mesmo comportamento de antes)
  }
  if (!libDoc) try {
    libDoc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  } catch (e) {
    await assertNotProtected(bytes, PDFDocument);   // erro de leitura pode ser proteção
    throw e;
  }
  if (libDoc.isEncrypted) {
    // Bloqueia PDFs protegidos com aviso claro (não tentamos destravar).
    throw new Error(PROTECTED_MSG);
  }
  const page = libDoc.getPage(0);
  const pages = libDoc.getPageCount();

  onProgress('Carregando renderizador PDF…');
  // pdfjs usa uma cópia separada do buffer. Carregado ANTES das caixas para
  // servir de fallback caso o pdf-lib falhe ao ler uma caixa malformada.
  const pdfjsDoc = await window.pdfjsLib.getDocument({ data: bytes.slice(0) }).promise;

  // Leitura ROBUSTA das caixas: um PDF com caixa malformada (array de coordenadas
  // com valor faltando) faz o pdf-lib lançar "Expected instance of..., got
  // undefined" e derruba a leitura inteira. Protegemos cada leitura:
  //  • MediaBox: fallback para as dimensões que o pdf.js lê (mais tolerante).
  //  • TrimBox/BleedBox: fallback para o MediaBox (como já é feito por página).
  let media;
  try {
    media = page.getMediaBox();
  } catch (e) {
    console.warn('[PDFall analyzer] getMediaBox falhou, usando pdf.js:', e?.message ?? e);
    const p1 = await pdfjsDoc.getPage(1);
    const [x0, y0, x1, y1] = p1.view;   // MediaBox em pt (sem rotação)
    media = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  }
  let trim, bleedBox;
  try { trim = page.getTrimBox(); }   catch { trim = media; }
  try { bleedBox = page.getBleedBox(); } catch { bleedBox = trim; }

  // /Rotate embutido da 1ª página (graus, normalizado 0/90/180/270). Necessário
  // para determinar a orientação VISUAL: uma página 210×297 com /Rotate 90 é
  // visualmente paisagem. Ver visualOrientation() em layout.js.
  let rotation = 0;
  try { rotation = ((((page.getRotation().angle ?? 0) % 360) + 360) % 360); } catch { rotation = 0; }

  const mediaW = mm(media.width);
  const mediaH = mm(media.height);
  const mediaRect = { x: media.x, y: media.y, w: media.width, h: media.height };

  log('[PDFall analyzer] MediaBox:', mediaW.toFixed(1), '×', mediaH.toFixed(1), 'mm');
  log('[PDFall analyzer] TrimBox (raw):', trim.x, trim.y, trim.width, trim.height);

  // ─── Nível 1: TrimBox embutido no arquivo ───────────────────────────────────
  const tol = 0.5; // pt — diferença mínima para considerar o TrimBox "real"
  let trimIsReal =
    Math.abs(trim.x      - media.x)      > tol ||
    Math.abs(trim.y      - media.y)      > tol ||
    Math.abs(trim.width  - media.width)  > tol ||
    Math.abs(trim.height - media.height) > tol;

  log('[PDFall analyzer] TrimBox é real?', trimIsReal);

  let method, trimDims, trimRect, bleed;
  let detectedBleed = null, marksInfo = null;

  // TrimBox "de enfeite": alguns arquivos (exportações/fluxos de gráfica) gravam
  // TrimBox = BleedBox quase do tamanho da página, mas desenham as marcas de
  // corte DENTRO dele. Marca de corte nunca fica dentro da área de corte real
  // — então, se as marcas definem um retângulo bem menor dentro do TrimBox,
  // elas é que valem.
  let marks = null, marksTried = false, fakeTrim = false;
  const findMarks = async () => {
    if (marksTried) return marks;
    marksTried = true;
    onProgress('Procurando marcas de corte vetoriais…');
    try { marks = await detectCropMarks(pdfjsDoc, mediaRect); }
    catch (e) { console.warn('[PDFall analyzer] detectCropMarks lançou exceção:', e); }
    return marks;
  };
  const MIN_INSET = 2 * PT_PER_MM;
  if (trimIsReal) {
    const noSeparateBleed =
      Math.abs(bleedBox.width  - trim.width)  <= tol &&
      Math.abs(bleedBox.height - trim.height) <= tol;
    if (noSeparateBleed && await findMarks()) {
      const r = marks.rect;
      const inside =
        r.x >= trim.x - tol && r.y >= trim.y - tol &&
        r.x + r.w <= trim.x + trim.width + tol && r.y + r.h <= trim.y + trim.height + tol;
      const smaller = trim.width - r.w >= MIN_INSET && trim.height - r.h >= MIN_INSET;
      if (inside && smaller) {
        log('[PDFall analyzer] TrimBox do arquivo contém as marcas de corte — usando as marcas.');
        trimIsReal = false;
        fakeTrim = true;
      }
    }
  }

  if (trimIsReal) {
    // ── Nível 1 ─────────────────────────────────────────────────────────────
    method = 'boxes';
    trimDims = { w: mm(trim.width), h: mm(trim.height) };
    trimRect = { x: trim.x, y: trim.y, w: trim.width, h: trim.height };

    const bleedIsReal =
      Math.abs(bleedBox.width  - trim.width)  > tol ||
      Math.abs(bleedBox.height - trim.height) > tol;

    if (bleedIsReal) {
      // BleedBox explícito no arquivo → usa como referência real
      detectedBleed = {
        left:   Math.max(0, mm(trim.x - bleedBox.x)),
        bottom: Math.max(0, mm(trim.y - bleedBox.y)),
        right:  Math.max(0, mm((bleedBox.x + bleedBox.width)  - (trim.x + trim.width))),
        top:    Math.max(0, mm((bleedBox.y + bleedBox.height) - (trim.y + trim.height))),
      };
      const sides = Object.values(detectedBleed);
      bleed = Math.round((sides.reduce((a, b) => a + b, 0) / 4) * 2) / 2;
    } else {
      // Sem BleedBox separado: a margem até o MediaBox não é sangria de impressão.
      // Sangria fica 0 — o usuário pode ajustar manualmente depois se necessário.
      detectedBleed = { left: 0, bottom: 0, right: 0, top: 0 };
      bleed = 0;
    }

    log('[PDFall analyzer] Nível 1 (boxes): corte', trimDims.w.toFixed(1), '×', trimDims.h.toFixed(1), 'mm, sangria', bleed, 'mm');

  } else {
    // ── Nível 2: marcas de corte vetoriais ──────────────────────────────────
    await findMarks();

    if (marks && marks.multiCell > 1) {
      // Folha JÁ MONTADA (livreto/imposição com várias células e marcas): o
      // corte é o conjunto e o arquivo NÃO é recortado nem limpo — as
      // ferramentas trabalham por cima dele, como ele veio.
      method = 'imposed';
      marksInfo = marks;
      trimRect = marks.rect;
      trimDims = { w: mm(marks.rect.w), h: mm(marks.rect.h) };
      bleed = marks.bleedMm;
      log('[PDFall analyzer] Folha montada:', marks.multiCell, 'células, conjunto', trimDims.w.toFixed(1), '×', trimDims.h.toFixed(1), 'mm');

    } else if (marks) {
      method = 'marks';
      marksInfo = marks;
      trimRect = marks.rect;
      trimDims = { w: mm(marks.rect.w), h: mm(marks.rect.h) };
      bleed = marks.bleedMm;
      log('[PDFall analyzer] Nível 2 (marcas): corte', trimDims.w.toFixed(1), '×', trimDims.h.toFixed(1), 'mm, sangria', bleed, 'mm, suporte', marks.support);

    } else {
      // ── Nível 3: personalizado — usa as dimensões do MediaBox ─────────────
      method   = 'custom';
      trimDims = { w: mediaW, h: mediaH };
      bleed    = 0;
      trimRect = centerTrimRect(mediaW, mediaH, mediaRect);
      log('[PDFall analyzer] Nível 3 (personalizado):', mediaW.toFixed(1), '×', mediaH.toFixed(1), 'mm');
    }
  }

  // Caixas REAIS de CADA página (MediaBox/TrimBox/BleedBox) — para o preview
  // desenhar as guias corretas por página em documentos de tamanhos MISTOS
  // (combinados / saída do encaixe), onde as caixas variam de página a página.
  let pageBoxes = computePageBoxes(libDoc, media);

  const baseState = {
    media: { w: mediaW, h: mediaH },
    mediaRect,
    trim: trimDims,
    trimRect,
    bleed,
    detectedBleed,
    method,
    marksInfo,
    formatSug: null,
    pages,
    rotation,
    pageBoxes,
    pdfjsDoc,
  };

  const boxes = initBoxesFromDetection(baseState);
  // Corte veio das marcas mas o arquivo tem TrimBox gravado (o "de enfeite"):
  // as caixas por página — que as ferramentas usam — passam a seguir as marcas
  // nas páginas do mesmo tamanho, senão o TrimBox errado voltaria a valer.
  if (fakeTrim && boxes) {
    const same = p => p?.media && Math.abs(p.media.w - mediaW) < 0.5 && Math.abs(p.media.h - mediaH) < 0.5;
    pageBoxes = pageBoxes.map(p => same(p) ? { ...p, boxes: { trim: { ...boxes.trim }, bleed: { ...boxes.bleed } } } : p);
    baseState.pageBoxes = pageBoxes;
  }
  return { ...baseState, boxes, activeBox: 'trim', pdfBytes: bytes };
}
