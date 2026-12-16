/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
/**
 * Remove marcas de corte embutidas de content streams de páginas PDF.
 *
 * Problema: PDFs vindos de gráfica às vezes já trazem marcas no arquivo.
 * Durante a imposição, adicionamos nossas próprias marcas, resultando em
 * duplicação. Esta função limpa as marcas originais ANTES de impor.
 *
 * Estratégia:
 *   1. Descomprime cada content stream da página (FlateDecode via browser
 *      Compression Streams API).
 *   2. Faz parse dos operadores PDF e identifica sequências de construção
 *      de caminho (m/l/re) seguidas de stroke (S/s) que formam segmentos:
 *      - curtos  (< MARK_MAX_LEN pt)
 *      - finos   (linewidth < MARK_MAX_W pt)
 *      - fora do TrimBox (por pelo menos TRIM_INSET pt)
 *   3. Remove esses operadores, deixando o resto intacto.
 *   4. Recomprime e atualiza o stream no documento.
 *
 * Em caso de erro (stream não-FlateDecode, falha de descompressão, etc.)
 * a página é ignorada com segurança — o PDF original é retornado.
 *
 * Limitação conhecida: só processa content streams diretos da página.
 * Marcas embutidas em Form XObjects (Do) não são atingidas (raro em
 * arquivos gerados por InDesign / Illustrator / Corel).
 */

const MARK_MAX_LEN = 60;  // pt — comprimento máximo de um segmento de marca
const MARK_MAX_W   = 1.0; // pt — espessura máxima de stroke a remover
const TRIM_INSET   = 1;   // pt — segmento deve estar fora do TrimBox por ≥ isso

// ── Inflate / deflate (browser Compression Streams API) ──────────────────────

async function inflate(bytes) {
  for (const fmt of ['deflate-raw', 'deflate']) {
    try {
      const ds = new DecompressionStream(fmt);
      const wr = ds.writable.getWriter();
      wr.write(bytes); wr.close();
      const parts = [];
      for await (const c of ds.readable) parts.push(c);
      return mergeU8(parts);
    } catch { /* tenta próximo formato */ }
  }
  throw new Error('inflate: formato desconhecido');
}

async function deflateFn(bytes) {
  const cs = new CompressionStream('deflate-raw');
  const wr = cs.writable.getWriter();
  wr.write(bytes); wr.close();
  const parts = [];
  for await (const c of cs.readable) parts.push(c);
  return mergeU8(parts);
}

function mergeU8(chunks) {
  const len = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(len);
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.length; }
  return out;
}

// Preserva bytes como latin-1 (evita corrupção de strings PDF com bytes > 127)
function encodeAsLatin1(str) {
  const b = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) b[i] = str.charCodeAt(i) & 0xff;
  return b;
}

// ── Tokenizador de content stream PDF ────────────────────────────────────────
// Yields: { raw: string, num?: number }
// Todos os tokens não-numéricos têm apenas `raw`.

function* streamTokens(text) {
  let i = 0;
  const n = text.length;
  while (i < n) {
    const ch = text[i];
    // whitespace
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === '\f') { i++; continue; }
    // comentário
    if (ch === '%') { while (i < n && text[i] !== '\n' && text[i] !== '\r') i++; continue; }
    // string literal (...)
    if (ch === '(') {
      let d = 1, s = i++;
      while (i < n && d > 0) {
        if (text[i] === '\\') { i += 2; continue; }
        if (text[i] === '(') d++;
        else if (text[i] === ')') d--;
        i++;
      }
      yield { raw: text.slice(s, i) }; continue;
    }
    // hex string <...>
    if (ch === '<' && text[i + 1] !== '<') {
      let s = i++;
      while (i < n && text[i] !== '>') i++;
      yield { raw: text.slice(s, ++i) }; continue;
    }
    // dicionário <<...>>
    if (ch === '<') {
      let d = 1, s = i; i += 2;
      while (i < n - 1 && d > 0) {
        if (text[i] === '<' && text[i + 1] === '<')      { d++; i += 2; }
        else if (text[i] === '>' && text[i + 1] === '>') { d--; i += 2; }
        else i++;
      }
      yield { raw: text.slice(s, i) }; continue;
    }
    // array [...]
    if (ch === '[') {
      let d = 1, s = i++;
      while (i < n && d > 0) {
        if (text[i] === '[') d++;
        else if (text[i] === ']') d--;
        i++;
      }
      yield { raw: text.slice(s, i) }; continue;
    }
    // nome /...
    if (ch === '/') {
      let s = i++;
      while (i < n && !/[\s\[\]<>()\{\}\/]/.test(text[i])) i++;
      yield { raw: text.slice(s, i) }; continue;
    }
    // número ou operador
    let s = i;
    while (i < n && text[i] !== ' ' && text[i] !== '\t' && text[i] !== '\r' &&
           text[i] !== '\n' && text[i] !== '\f' && text[i] !== '(' && text[i] !== ')' &&
           text[i] !== '[' && text[i] !== ']' && text[i] !== '<' && text[i] !== '>' &&
           text[i] !== '/' && text[i] !== '{' && text[i] !== '}') i++;
    if (i === s) { i++; continue; }
    const raw = text.slice(s, i);
    const v = parseFloat(raw);
    const isNum = !isNaN(v) && (raw[0] === '-' || raw[0] === '+' || raw[0] === '.' ||
                                (raw[0] >= '0' && raw[0] <= '9'));
    yield isNum ? { raw, num: v } : { raw };
  }
}

// ── Parse content stream em lista de (args, op) ───────────────────────────────
// Segue o modelo postfix do PDF: todos os tokens não-operadores antes de um
// operador são seus argumentos.

function parseOps(text) {
  const ops = [];
  let argBuf = [];
  for (const tok of streamTokens(text)) {
    const isArg = tok.num !== undefined ||
                  tok.raw[0] === '/' ||
                  tok.raw[0] === '(' ||
                  tok.raw[0] === '<' ||
                  tok.raw[0] === '[';
    if (isArg) { argBuf.push(tok); }
    else { ops.push({ op: tok.raw, args: argBuf }); argBuf = []; }
  }
  return ops;
}

// ── Verifica se todos os segmentos são marcas de corte ───────────────────────
// Critério: curtos, fora do TrimBox (não há sobreposição com a área de arte).

function allMarkSegs(segs, tx, ty, txR, tyT) {
  if (!segs.length) return false;
  for (const { x1, y1, x2, y2 } of segs) {
    const len = Math.hypot(x2 - x1, y2 - y1);
    if (len <= 0 || len > MARK_MAX_LEN) return false;
    const minX = Math.min(x1, x2), maxX = Math.max(x1, x2);
    const minY = Math.min(y1, y2), maxY = Math.max(y1, y2);
    // Sobreposição com TrimBox = não é uma marca
    const inX = maxX >= tx - TRIM_INSET && minX <= txR + TRIM_INSET;
    const inY = maxY >= ty - TRIM_INSET && minY <= tyT + TRIM_INSET;
    if (inX && inY) return false;
  }
  return true;
}

// ── Filtra operadores de marca de corte ──────────────────────────────────────

const PATH_OPS  = new Set(['m', 'l', 'c', 'v', 'y', 'h', 're']);
const PAINT_OPS = new Set(['S', 's', 'f', 'F', 'f*', 'B', 'B*', 'b', 'b*', 'n']);

function filterMarkOps(ops, trimBoxPt) {
  const { x: tx, y: ty, w: tw, h: th } = trimBoxPt;
  const txR = tx + tw, tyT = ty + th;

  const remove = new Set(); // índices em ops a remover
  let lw = 1.0;
  const lwStack = [];
  let pathStart = null;
  let hasCurve = false;
  let cx = 0, cy = 0;
  let segs = [];

  const resetPath = () => { pathStart = null; segs = []; hasCurve = false; cx = 0; cy = 0; };

  for (let i = 0; i < ops.length; i++) {
    const { op, args } = ops[i];
    const nums = args.filter(a => a.num !== undefined).map(a => a.num);

    if (op === 'q') { lwStack.push(lw); resetPath(); continue; }
    if (op === 'Q') { if (lwStack.length) lw = lwStack.pop(); resetPath(); continue; }
    if (op === 'w' && nums.length >= 1) { lw = nums[nums.length - 1]; continue; }

    if (op === 'm' && nums.length >= 2) {
      cx = nums[nums.length - 2]; cy = nums[nums.length - 1];
      if (pathStart === null) pathStart = i;
      continue;
    }
    if (op === 'l' && nums.length >= 2) {
      const nx = nums[nums.length - 2], ny = nums[nums.length - 1];
      segs.push({ x1: cx, y1: cy, x2: nx, y2: ny });
      cx = nx; cy = ny;
      continue;
    }
    if (op === 're' && nums.length >= 4) {
      const [rx, ry, rw, rh] = nums;
      const aw = Math.abs(rw), ah = Math.abs(rh);
      if (aw < 2 && ah >= 2)      segs.push({ x1: rx + rw / 2, y1: ry,        x2: rx + rw / 2, y2: ry + rh   });
      else if (ah < 2 && aw >= 2) segs.push({ x1: rx,          y1: ry + rh / 2, x2: rx + rw,   y2: ry + rh / 2 });
      else hasCurve = true; // retângulo largo → não é marca
      if (pathStart === null) pathStart = i;
      continue;
    }
    if (op === 'c' || op === 'v' || op === 'y') { hasCurve = true; continue; }
    if (op === 'h') { continue; } // closepath, não reseta

    if (PAINT_OPS.has(op)) {
      // Só remove stroke puro (S/s); fill não é marca de corte
      if ((op === 'S' || op === 's') &&
          pathStart !== null && segs.length > 0 && !hasCurve &&
          lw < MARK_MAX_W &&
          allMarkSegs(segs, tx, ty, txR, tyT)) {
        for (let j = pathStart; j < i; j++) {
          if (PATH_OPS.has(ops[j].op)) remove.add(j);
        }
        remove.add(i);
      }
      resetPath();
    }
    // ops de cor, estado gráfico, XObjects, etc. não resetam o caminho em curso
  }

  if (remove.size === 0) return null; // nada a remover

  const out = [];
  for (let i = 0; i < ops.length; i++) {
    if (remove.has(i)) continue;
    for (const a of ops[i].args) out.push(a.raw);
    out.push(ops[i].op);
  }
  return out.join(' ');
}

// ── Processa um PDFRawStream ──────────────────────────────────────────────────

async function processStream(stream, trimBoxPt, context, PDFName) {
  const filterObj = stream.dict.get(PDFName.of('Filter'));
  const filterStr = filterObj ? filterObj.toString() : '';

  // Só processamos FlateDecode (mais comum) ou streams sem compressão
  const isFlate = filterStr.includes('FlateDecode');
  const isRaw   = !filterStr || filterStr === 'null';
  if (!isFlate && !isRaw) return;

  let rawBytes;
  try {
    rawBytes = isFlate ? await inflate(stream.contents) : stream.contents;
  } catch { return; }

  const text = new TextDecoder('latin1').decode(rawBytes);
  const ops  = parseOps(text);
  const filtered = filterMarkOps(ops, trimBoxPt);
  if (filtered === null) return; // nada mudou

  const filteredBytes = encodeAsLatin1(filtered);
  const newBytes = isFlate ? await deflateFn(filteredBytes) : filteredBytes;

  stream.contents = newBytes;
  // Atualiza /Length para o pdf-lib serializar corretamente
  try {
    stream.dict.set(PDFName.of('Length'), context.obj(newBytes.length));
  } catch {
    // context.obj pode não existir em todas as versões — tenta alternativa
    try {
      const { PDFNumber } = window.PDFLib;
      stream.dict.set(PDFName.of('Length'), PDFNumber.of(newBytes.length));
    } catch { /* ignora — pdf-lib recalcula no save() em alguns casos */ }
  }
}

// ── Clip streams para isolar o conteúdo no BleedBox ─────────────────────────
// Abordagem complementar: injeta um clip path no BleedBox ANTES do conteúdo
// da página e restaura o estado gráfico DEPOIS. Com isso todo o conteúdo —
// inclusive marcas em Form XObjects (Do) — fica clipado ao BleedBox.
// Ao contrário da cobertura branca, o clip funciona mesmo quando o embedPages
// subsequente também clipa ao mesmo BleedBox.

function buildBleedClipStreams(trimBoxPt, bleedPt) {
  const { x: tx, y: ty, w: tw, h: th } = trimBoxPt;
  const bL = bleedPt?.left  ?? 0;
  const bR = bleedPt?.right ?? 0;
  const bB = bleedPt?.bot   ?? 0;
  const bT = bleedPt?.top   ?? 0;

  const cx = tx - bL;
  const cy = ty - bB;
  const cw = tw + bL + bR;
  const ch = th + bB + bT;
  const fmt = v => v.toFixed(3);

  // q + rect + W n = salva estado e estabelece clip path no BleedBox
  const startBytes   = new TextEncoder().encode(
    `q\n${fmt(cx)} ${fmt(cy)} ${fmt(cw)} ${fmt(ch)} re\nW\nn\n`
  );
  // Q = restaura o estado gráfico (clip) anterior
  const restoreBytes = new TextEncoder().encode(`Q\n`);
  return { startBytes, restoreBytes };
}

// ── API pública ───────────────────────────────────────────────────────────────

/**
 * Retorna bytes PDF com marcas de corte embutidas removidas/cobertas.
 *
 * Combina duas abordagens:
 *  1. Parse de content streams e remoção cirúrgica de operadores de marca.
 *  2. Clip path no BleedBox envolvendo todo o conteúdo da página (robusto —
 *     elimina marcas em content streams diretos e Form XObjects).
 *
 * @param {Uint8Array} srcBytes   Bytes do PDF original
 * @param {{ x,y,w,h }} trimBoxPt TrimBox em pontos PDF (y-up)
 * @param {{ left,right,top,bot }} bleedPt  Sangria em pontos por lado (opcional)
 * @returns {Promise<Uint8Array>} Bytes limpos (ou originais em caso de falha total)
 */
export async function removeCropMarksFromPDF(srcBytes, trimBoxPt, bleedPt = null) {
  const { PDFDocument, PDFName } = window.PDFLib;

  let doc;
  try {
    doc = await PDFDocument.load(srcBytes, {
      ignoreEncryption:    true,
      throwOnInvalidObject: false, // tolera ObjStm com compressão incomum
    });
  } catch { return srcBytes; }

  const context = doc.context;
  let changed  = false;
  let hadError = false;

  let pageCount;
  try { pageCount = doc.getPageCount(); } catch { return srcBytes; }

  for (let pi = 0; pi < pageCount; pi++) {
    try {
      const page = doc.getPage(pi);

      // ── Abordagem 1: parse + remoção dos operadores no content stream ─────
      const contentsVal = page.node.get(PDFName.of('Contents'));
      if (contentsVal) {
        const refs = typeof contentsVal.size === 'function'
          ? Array.from({ length: contentsVal.size() }, (_, k) => contentsVal.get(k))
          : [contentsVal];

        for (const ref of refs) {
          let streamObj;
          try { streamObj = context.lookup(ref); } catch { continue; }
          if (!streamObj || !streamObj.contents) continue;
          try {
            const before = streamObj.contents.length;
            await processStream(streamObj, trimBoxPt, context, PDFName);
            if (streamObj.contents.length !== before) changed = true;
          } catch { /* stream inacessível — a cobertura branca abaixo vai cobrir */ }
        }
      }

      // ── Abordagem 2: clip path no BleedBox envolvendo todo o conteúdo ────
      // Injeta q+clip ANTES e Q DEPOIS do conteúdo existente.
      // Assim marcas em Form XObjects (Do) e content streams diretos ficam
      // clipadas ao BleedBox, e não aparecem fora dele na imposição.
      {
        const { startBytes, restoreBytes } = buildBleedClipStreams(trimBoxPt, bleedPt);
        const startStream   = context.stream(startBytes,   { Length: startBytes.length   });
        const restoreStream = context.stream(restoreBytes, { Length: restoreBytes.length });
        const startRef   = context.register(startStream);
        const restoreRef = context.register(restoreStream);

        const existing = page.node.get(PDFName.of('Contents'));
        const arr = context.obj([]);
        arr.push(startRef);
        if (existing) {
          if (typeof existing.size === 'function') {
            for (let k = 0; k < existing.size(); k++) arr.push(existing.get(k));
          } else {
            arr.push(existing);
          }
        }
        arr.push(restoreRef);
        page.node.set(PDFName.of('Contents'), arr);
        changed = true;
      }
    } catch (e) {
      console.warn('[PDFall removeCropMarks] Página', pi + 1, ':', e?.message ?? e);
      hadError = true; // não salvar se página não processou — doc pode estar parcial
    }
  }

  if (!changed || hadError) return srcBytes;

  try {
    return await doc.save();
  } catch { return srcBytes; }
}
