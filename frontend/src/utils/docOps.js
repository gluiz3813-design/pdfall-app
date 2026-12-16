/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Operações de DOCUMENTO sobre páginas: reordenar, girar, excluir, extrair e
// mover/copiar páginas entre abas. Tudo vira um PDF NOVO de verdade — as
// ferramentas (imposição, repetir, booklet…) leem state.pdfBytes, então a
// organização só é respeitada se estiver gravada nos bytes, não só na tela.
//
// Rotação é FÍSICA (redesenha a página girada, /Rotate 0): o embedPages do
// pdf-lib — usado por todas as ferramentas de montagem — IGNORA o /Rotate, então
// uma página "girada" só pelo /Rotate sairia sem girar na imposição.
// Usa só window.PDFLib (leve; fica fora do motor de imposição).
import { mm, syncLegacyFromBoxes, sangriaFromBoxes } from './geometry.js';

/**
 * Caixas REAIS (Media/Trim/Bleed) de cada página, em mm de margem a partir do
 * MediaBox — mesmo formato do analyzer (state.pageBoxes).
 */
export function computePageBoxes(libDoc, fallbackMedia = null) {
  const out = [];
  const n = libDoc.getPageCount();
  for (let i = 0; i < n; i++) {
    const pg = libDoc.getPage(i);
    let m;
    try { m = pg.getMediaBox(); } catch { m = fallbackMedia ?? { x: 0, y: 0, width: 595.28, height: 841.89 }; }
    let t, b;
    try { t = pg.getTrimBox(); } catch { t = null; }
    try { b = pg.getBleedBox(); } catch { b = null; }
    const trimBox  = t ?? m;
    const bleedBox = b ?? trimBox;
    const marg = box => ({
      left:  Math.max(0, mm(box.x - m.x)),
      right: Math.max(0, mm((m.x + m.width)  - (box.x + box.width))),
      bot:   Math.max(0, mm(box.y - m.y)),
      top:   Math.max(0, mm((m.y + m.height) - (box.y + box.height))),
    });
    out.push({
      media:     { w: mm(m.width), h: mm(m.height) },
      mediaRect: { x: m.x, y: m.y, w: m.width, h: m.height },
      boxes:     { trim: marg(trimBox), bleed: marg(bleedBox) },
    });
  }
  return out;
}

// Cache de documentos já interpretados: ler um PDF grande no pdf-lib custa
// caro e trava a tela. O documento recém-montado vira a fonte da próxima
// operação (girar, reordenar, excluir em sequência) sem reler os bytes, e suas
// caixas por página ficam guardadas para o refreshDocState não reler também.
const parsedCache  = new WeakMap();   // bytes → Promise<PDFDocument>
const composedInfo = new WeakMap();   // bytes → { pageBoxes, rotation0 }
function loadCached(bytes) {
  const { PDFDocument } = window.PDFLib;
  if (!bytes || typeof bytes !== 'object') return PDFDocument.load(bytes, { ignoreEncryption: true, throwOnInvalidObject: false });
  let p = parsedCache.get(bytes);
  if (!p) {
    p = PDFDocument.load(bytes, { ignoreEncryption: true, throwOnInvalidObject: false });
    parsedCache.set(bytes, p);
    p.catch(() => parsedCache.delete(bytes));
  }
  return p;
}

const norm = a => ((Math.round(a / 90) * 90) % 360 + 360) % 360;

// Mapeia um ponto (u,v) relativo à origem do MediaBox para a página girada
// `deg` graus no sentido HORÁRIO (convenção do /Rotate), página w×h.
function mapPoint(u, v, w, h, deg) {
  switch (deg) {
    case 90:  return [v, w - u];
    case 180: return [w - u, h - v];
    case 270: return [h - v, u];
    default:  return [u, v];
  }
}

function mapRect(r, w, h, deg) {
  const p1 = mapPoint(r.x, r.y, w, h, deg);
  const p2 = mapPoint(r.x + r.width, r.y + r.height, w, h, deg);
  const x = Math.min(p1[0], p2[0]), y = Math.min(p1[1], p2[1]);
  return [x, y, Math.max(p1[0], p2[0]), Math.max(p1[1], p2[1])];
}

// Desenha `srcPage` girada `deg` (horário) numa página nova de `outDoc`.
async function drawRotatedPage(outDoc, srcPage, deg) {
  const { degrees, PDFName } = window.PDFLib;
  const mb = srcPage.getMediaBox();
  const w = mb.width, h = mb.height;
  // Página em BRANCO (sem /Contents) não pode ser embutida — só gira o formato.
  // (o pdf-lib só acusa isso no save(), então checamos antes.)
  let hasContents;
  try { hasContents = !!srcPage.node.Contents(); } catch { hasContents = false; }
  const emb = hasContents
    ? await outDoc.embedPage(srcPage, { left: mb.x, bottom: mb.y, right: mb.x + w, top: mb.y + h })
    : null;
  const swap = deg === 90 || deg === 270;
  const page = outDoc.addPage(swap ? [h, w] : [w, h]);
  // pdf-lib gira no sentido ANTI-horário em torno de (x,y).
  const place = {
    90:  { x: 0, y: w, rotate: degrees(-90) },
    180: { x: w, y: h, rotate: degrees(180) },
    270: { x: h, y: 0, rotate: degrees(90) },
  }[deg];
  if (emb) page.drawPage(emb, { ...place, width: w, height: h });

  // Trim/Bleed acompanham o giro (relativos à origem do MediaBox).
  const rel = box => ({ x: box.x - mb.x, y: box.y - mb.y, width: box.width, height: box.height });
  let tb = null, bb = null;
  try { tb = srcPage.getTrimBox(); } catch { /* */ }
  try { bb = srcPage.getBleedBox(); } catch { /* */ }
  const ctx = outDoc.context;
  if (tb) page.node.set(PDFName.of('TrimBox'),  ctx.obj(mapRect(rel(tb), w, h, deg)));
  if (bb) page.node.set(PDFName.of('BleedBox'), ctx.obj(mapRect(rel(bb), w, h, deg)));
  return page;
}

/**
 * Monta um PDF novo a partir de "partes" (páginas de um ou mais PDFs).
 * @param {Array<{src:string, page:number, rot?:number}|{blank:true, w:number, h:number}>} parts
 *        page 1-based; rot = giro EXTRA (horário) pedido pelo usuário; blank = página em branco w×h pt
 * @param {Object<string, ArrayBuffer|Uint8Array>} sources       bytes por chave `src`
 * @returns {Promise<Uint8Array>}
 */
export async function composePdf(parts, sources) {
  const { PDFDocument, degrees } = window.PDFLib;
  const out = await PDFDocument.create();

  // Carrega cada fonte UMA vez e copia as páginas não giradas numa ÚNICA
  // chamada de copyPages por fonte — chamadas separadas duplicariam fontes e
  // imagens compartilhadas (arquivo inchado).
  const docs = new Map();
  for (const key of new Set(parts.filter(p => !p.blank).map(p => p.src))) {
    docs.set(key, await loadCached(sources[key]));
  }
  const copied = new Map();   // `${src}:${page}` → página copiada
  for (const [key, doc] of docs) {
    const idx = [...new Set(parts.filter(p => p.src === key && !needsPhysical(p, doc)).map(p => p.page - 1))];
    if (!idx.length) continue;
    const pages = await out.copyPages(doc, idx);
    idx.forEach((i, k) => copied.set(`${key}:${i + 1}`, pages[k]));
  }

  for (const p of parts) {
    if (p.blank) { out.addPage([p.w, p.h]); continue; }
    const doc = docs.get(p.src);
    if (needsPhysical(p, doc)) {
      const sp = doc.getPage(p.page - 1);
      await drawRotatedPage(out, sp, totalRot(p, sp));
    } else {
      const pg = copied.get(`${p.src}:${p.page}`);
      if (norm(p.rot ?? 0)) pg.setRotation(degrees(0));   // giro do usuário anulou o /Rotate
      out.addPage(pg);
    }
  }
  const saved = await out.save();
  parsedCache.set(saved, Promise.resolve(out));
  let rotation0;
  try { rotation0 = norm(out.getPage(0).getRotation().angle ?? 0); } catch { rotation0 = 0; }
  composedInfo.set(saved, { pageBoxes: computePageBoxes(out), rotation0 });
  return saved;
}

/**
 * "Assa" o /Rotate de cada página: página girada vira página redesenhada em pé
 * (/Rotate 0), com Trim/Bleed acompanhando. Páginas sem giro são copiadas como
 * estão. Sem nenhuma página girada, devolve os MESMOS bytes.
 * Usado pela sangria, cujo espelho trabalha no espaço da página sem giro.
 */
export async function bakeRotation(bytes) {
  const { PDFDocument } = window.PDFLib;
  const src = await PDFDocument.load(bytes, { ignoreEncryption: true, throwOnInvalidObject: false });
  const rots = src.getPages().map(p => { try { return norm(p.getRotation()?.angle ?? 0); } catch { return 0; } });
  if (rots.every(r => r === 0)) return bytes;
  const out = await PDFDocument.create();
  const plain = rots.map((r, i) => (r === 0 ? i : -1)).filter(i => i >= 0);
  const copied = plain.length ? await out.copyPages(src, plain) : [];
  let k = 0;
  for (let i = 0; i < rots.length; i++) {
    if (rots[i] === 0) out.addPage(copied[k++]);
    else await drawRotatedPage(out, src.getPage(i), rots[i]);
  }
  return out.save();
}

function totalRot(p, srcPage) {
  let cur;
  try { cur = srcPage.getRotation()?.angle ?? 0; } catch { cur = 0; }
  return norm(cur + (p.rot ?? 0));
}
function needsPhysical(p, doc) {
  if (!norm(p.rot ?? 0)) return false;
  return totalRot(p, doc.getPage(p.page - 1)) !== 0;
}

/**
 * Caixas EFETIVAS de cada página. Quando o usuário define o corte na aba Caixas
 * (state.boxesEdited), as MARGENS que ele digitou valem para TODAS as páginas,
 * cada uma sobre o PRÓPRIO tamanho — antes as páginas de outro tamanho eram
 * cortadas no retângulo da página 1. Sem edição, cada página usa as caixas
 * que vieram no arquivo. Página pequena demais para as margens fica como está.
 */
export function effectivePageBoxes(state) {
  const pb = state?.pageBoxes ?? [];
  if (!state?.boxesEdited || !state.boxes) return pb;
  const t = state.boxes.trim, b = state.boxes.bleed;
  return pb.map(p => {
    if (!p?.media) return p;
    if (p.media.w - t.left - t.right < 1 || p.media.h - t.top - t.bot < 1) return p;
    return { ...p, boxes: { trim: { ...t }, bleed: { ...b } } };
  });
}

/** Partes que representam o documento como o usuário o vê (ordem + giros). */
export function partsFromState(state, src = 'self') {
  const n = state.pages ?? 0;
  const order = state.pageOrder?.length === n ? state.pageOrder : Array.from({ length: n }, (_, i) => i + 1);
  const rots = state.pageRotations ?? {};
  return order.map(page => ({ src, page, rot: rots[page] ?? 0 }));
}

/** O documento tem organização pendente (ordem/giro só na tela)? */
export function hasPendingPageOps(state) {
  const order = state?.pageOrder ?? [];
  if (order.some((p, i) => p !== i + 1)) return true;
  return Object.values(state?.pageRotations ?? {}).some(r => norm(r ?? 0) !== 0);
}

/**
 * Recalcula o estado do documento para bytes NOVOS (após organizar páginas),
 * PRESERVANDO os ajustes do usuário (caixas editadas, sangria, nome…). Se a
 * nova página 1 tiver outro tamanho, as caixas de referência passam a ser as
 * dela.
 */
export async function refreshDocState(prev, newBytes) {
  // Bytes que acabaram de sair do composePdf já trazem as caixas — sem reler.
  let info = composedInfo.get(newBytes);
  if (!info) {
    const libDoc = await loadCached(newBytes);
    let r0;
    try { r0 = norm(libDoc.getPage(0).getRotation().angle ?? 0); } catch { r0 = 0; }
    info = { pageBoxes: computePageBoxes(libDoc), rotation0: r0 };
  }
  const pageBoxes = info.pageBoxes;
  const pages = pageBoxes.length;
  const pdfjsDoc = await window.pdfjsLib.getDocument({ data: newBytes.slice(0) }).promise;
  const rotation = info.rotation0;

  const updates = {
    pdfBytes: newBytes,
    pdfjsDoc,
    pages,
    pageBoxes,
    rotation,
    pageOrder: Array.from({ length: pages }, (_, i) => i + 1),
    pageRotations: {},
    curPage: Math.min(Math.max(1, prev.curPage ?? 1), pages),
  };

  const first = pageBoxes[0];
  const sameSize = first && prev.media &&
    Math.abs(first.media.w - prev.media.w) < 0.5 && Math.abs(first.media.h - prev.media.h) < 0.5;
  if (first && !sameSize) {
    // Margens definidas pelo usuário continuam valendo; senão, as da nova pág 1.
    const boxes = prev.boxesEdited && prev.boxes ? prev.boxes : first.boxes;
    Object.assign(updates, {
      media: first.media,
      mediaRect: first.mediaRect,
      boxes,
      sangria: sangriaFromBoxes(boxes),
      ...syncLegacyFromBoxes(boxes, first.media, first.mediaRect),
    });
  } else if (first) {
    updates.mediaRect = first.mediaRect;
  }
  return updates;
}

/** Libera o pdfjsDoc antigo depois de um tempo (renders em curso terminam). */
export function disposeLater(pdfjsDoc, ms = 20000) {
  if (!pdfjsDoc?.destroy) return;
  setTimeout(() => { try { pdfjsDoc.destroy(); } catch { /* */ } }, ms);
}

/** Caixas/rotação já calculadas para bytes que saíram do composePdf. */
export function composedInfoFor(bytes) { return composedInfo.get(bytes); }
/** Registra caixas calculadas fora (ex.: no worker) para o refreshDocState não reler. */
export function rememberComposed(bytes, info) { if (bytes && info) composedInfo.set(bytes, info); }

// Worker dedicado: montar/salvar PDF grande fora da thread da tela (sem travar).
let _worker = null, _seq = 0;
const _pending = new Map();
function getWorker() {
  if (_worker !== null) return _worker;
  try {
    _worker = new Worker(new URL('../workers/docOps.worker.js', import.meta.url), { type: 'module' });
    _worker.onmessage = ({ data }) => {
      const job = _pending.get(data.id); if (!job) return;
      _pending.delete(data.id);
      data.error ? job.reject(new Error(data.error)) : job.resolve(data);
    };
    _worker.onerror = () => { for (const j of _pending.values()) j.reject(new Error('worker')); _pending.clear(); _worker = false; };
  } catch { _worker = false; }
  return _worker;
}

/**
 * composePdf em segundo plano (worker). Mesmo resultado; se o worker não
 * estiver disponível ou falhar, cai no composePdf normal (thread principal).
 */
export async function composePdfAsync(parts, sources) {
  const w = typeof Worker !== 'undefined' ? getWorker() : false;
  if (w) {
    try {
      const id = ++_seq;
      // Cópias: o worker recebe os bytes transferidos sem destacar os do app.
      const copies = {}; const transfer = [];
      for (const [k, v] of Object.entries(sources)) {
        const u8 = v instanceof Uint8Array ? v.slice() : new Uint8Array(v.slice(0));
        copies[k] = u8; transfer.push(u8.buffer);
      }
      const res = await new Promise((resolve, reject) => {
        _pending.set(id, { resolve, reject });
        w.postMessage({ id, parts, sources: copies }, transfer);
      });
      rememberComposed(res.bytes, res.info);
      return res.bytes;
    } catch (e) {
      console.warn('[PDFall] worker de páginas falhou, usando a thread principal:', e?.message ?? e);
    }
  }
  return composePdf(parts, sources);
}


// Preflight (cores, fontes, imagens RGB) em segundo plano, com cache por
// arquivo: a aba Arquivo e a janela de download não releem o PDF a cada vez.
const preflightCache = new WeakMap();
export function preflightAsync(bytes) {
  if (!bytes || typeof bytes !== 'object') return Promise.reject(new Error('sem bytes'));
  let p = preflightCache.get(bytes);
  if (p) return p;
  const w = typeof Worker !== 'undefined' ? getWorker() : false;
  p = (async () => {
    if (w) {
      try {
        const id = ++_seq;
        const copy = bytes instanceof Uint8Array ? bytes.slice() : new Uint8Array(bytes.slice(0));
        const res = await new Promise((resolve, reject) => {
          _pending.set(id, { resolve, reject });
          w.postMessage({ id, type: 'preflight', bytes: copy }, [copy.buffer]);
        });
        return res.result;
      } catch { /* cai na thread principal */ }
    }
    const { pdfPreflight } = await import('./pdfPreflight.js');
    return pdfPreflight(bytes);
  })();
  preflightCache.set(bytes, p);
  p.catch(() => preflightCache.delete(bytes));
  return p;
}


// ── Inspeção do PDF (caixas de cada página) fora da thread da tela ──────────
// Ler o PDF no pdf-lib para achar MediaBox/TrimBox/BleedBox/rotação de cada
// página é a parte pesada de ABRIR um arquivo (e de abrir o resultado de uma
// geração). Feito no worker, devolve só os dados; o analyzer recebe um objeto
// que responde como o documento do pdf-lib (mesmas regras de detecção).
export async function inspectPdf(bytes) {
  const { PDFDocument } = window.PDFLib;
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const box = fn => { try { const b = fn(); return { x: b.x, y: b.y, width: b.width, height: b.height }; } catch { return null; } };
  const pages = [];
  for (let i = 0; i < doc.getPageCount(); i++) {
    const p = doc.getPage(i);
    let rot = 0; try { rot = p.getRotation()?.angle ?? 0; } catch { rot = 0; }
    pages.push({ media: box(() => p.getMediaBox()), trim: box(() => p.getTrimBox()), bleed: box(() => p.getBleedBox()), rot });
  }
  return { isEncrypted: !!doc.isEncrypted, pages };
}

function facadeFrom(info) {
  const fail = () => { throw new Error('caixa ilegível'); };
  return {
    isEncrypted: info.isEncrypted,
    getPageCount: () => info.pages.length,
    getPage: i => {
      const p = info.pages[i];
      return {
        getMediaBox: () => p.media ?? fail(),
        getTrimBox:  () => p.trim  ?? fail(),
        getBleedBox: () => p.bleed ?? fail(),
        getRotation: () => ({ angle: p.rot }),
      };
    },
  };
}

/** Inspeciona no worker; devolve um "documento" só-leitura compatível com o analyzer. */
export async function inspectAsync(bytes) {
  const w = typeof Worker !== 'undefined' ? getWorker() : false;
  if (!w) throw new Error('sem worker');
  const id = ++_seq;
  const copy = bytes instanceof Uint8Array ? bytes.slice() : new Uint8Array(bytes.slice(0));
  const res = await new Promise((resolve, reject) => {
    _pending.set(id, { resolve, reject });
    w.postMessage({ id, type: 'inspect', bytes: copy }, [copy.buffer]);
  });
  return facadeFrom(res.result);
}

// ── Conserto de PDF "mal fechado" ────────────────────────────────────────────
// Arquivo salvo ou baixado pela metade costuma perder a tabela do fim (xref e
// trailer): o pdf.js recusa ("Invalid PDF structure"), mas o pdf-lib lê os
// objetos um a um e consegue regravar um PDF íntegro. Se faltar conteúdo de
// verdade (arquivo cortado no meio), o pdf-lib também falha e o erro sobe.
export async function repairPdf(bytes) {
  const { PDFDocument } = window.PDFLib;
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, throwOnInvalidObject: false, updateMetadata: false });
  if (doc.getPageCount() === 0) throw new Error('nenhuma página recuperável');
  return doc.save({ useObjectStreams: false });
}

/** repairPdf no worker (não congela a tela); sem worker, na thread principal. */
export async function repairAsync(bytes) {
  const w = typeof Worker !== 'undefined' ? getWorker() : false;
  if (!w) return repairPdf(bytes);
  const id = ++_seq;
  const copy = bytes instanceof Uint8Array ? bytes.slice() : new Uint8Array(bytes.slice(0));
  const res = await new Promise((resolve, reject) => {
    _pending.set(id, { resolve, reject });
    w.postMessage({ id, type: 'repair', bytes: copy }, [copy.buffer]);
  });
  return res.result;
}

