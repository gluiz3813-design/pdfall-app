/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Conversão vetorial RGB/Cinza → CMYK — 100% código próprio PDFall.
//
// Substitui a conversão CMYK que antes era feita pelo Ghostscript (AGPL).
// Estratégia: reescrever os OPERADORES DE COR dos content streams
// (páginas e Form XObjects), preservando todo o resto intacto:
//
//   r g b rg  →  c m y k k     (cor de preenchimento RGB → CMYK)
//   r g b RG  →  c m y k K     (cor de traço RGB → CMYK)
//   v g       →  0 0 0 (1-v) k (cinza → canal K puro)
//   v G       →  0 0 0 (1-v) K
//   sc/scn/SC/SCN sob /DeviceRGB, /CalRGB, /DeviceGray, /CalGray ou
//   ICCBased N=3/N=1 → k/K equivalente (aproximação device; o perfil ICC
//   não é interpretado)
//
// Fórmula (UCR total, determinística):
//   K = 1 − max(R,G,B);  C = (1−R−K)/(1−K);  M = (1−G−K)/(1−K);  Y = (1−B−K)/(1−K)
//
// O QUE NÃO É CONVERTIDO (informado no relatório retornado):
//   • Imagens raster RGB (XObjects /Image e inline images) — são preservadas;
//     para convertê-las use "Achatar/Rasterizar" no download.
//   • Shadings/gradientes (sh, /Pattern) e cores Separation/DeviceN — preservados.
//   • Perfis ICC não são interpretados (conversão device, igual para todo RGB).
//
// Texto é coberto: a cor de texto usa os mesmos operadores de cor de
// preenchimento/traço, então textos passam a pintar em CMYK (as fontes em si
// permanecem como fontes — não são convertidas em curvas).

// ── Inflate / deflate (Compression Streams API — browser e Node 18+) ─────────

async function inflate(bytes) {
  for (const fmt of ['deflate', 'deflate-raw']) {
    try {
      const ds = new DecompressionStream(fmt);
      const wr = ds.writable.getWriter();
      wr.write(bytes); wr.close();
      const parts = [];
      for await (const c of ds.readable) parts.push(c);
      return mergeU8(parts);
    } catch { /* tenta próximo formato */ }
  }
  throw new Error('vectorCMYK inflate: formato de compressão desconhecido');
}

async function deflate(bytes) {
  // 'deflate' = zlib (RFC 1950) — formato canônico do FlateDecode no PDF
  const cs = new CompressionStream('deflate');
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

function encodeAsLatin1(str) {
  const b = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) b[i] = str.charCodeAt(i) & 0xff;
  return b;
}

// ── Conversão de cor (determinística, sem ICC) ───────────────────────────────

export function rgbToCMYK(r, g, b) {
  const clamp = v => Math.min(1, Math.max(0, v));
  r = clamp(r); g = clamp(g); b = clamp(b);
  const k = 1 - Math.max(r, g, b);
  if (k >= 1 - 1e-9) return [0, 0, 0, 1];
  const d = 1 - k;
  return [(1 - r - k) / d, (1 - g - k) / d, (1 - b - k) / d, k];
}

export function grayToCMYK(v) {
  const clamp = x => Math.min(1, Math.max(0, x));
  return [0, 0, 0, clamp(1 - clamp(v))];
}

const fmtNum = v => {
  const s = v.toFixed(4);
  return s.replace(/\.?0+$/, '') || '0';
};

// ── Tokenizador de content stream (com suporte a inline images BI/ID/EI) ─────

const WS = new Set([' ', '\t', '\r', '\n', '\f', '\0']);
const DELIM = new Set(['(', ')', '<', '>', '[', ']', '{', '}', '/', '%']);

function* streamTokens(text) {
  let i = 0;
  const n = text.length;
  while (i < n) {
    const ch = text[i];
    if (WS.has(ch)) { i++; continue; }
    if (ch === '%') { while (i < n && text[i] !== '\n' && text[i] !== '\r') i++; continue; }
    if (ch === '(') {
      let d = 1, s = i++;
      while (i < n && d > 0) {
        if (text[i] === '\\') { i += 2; continue; }
        if (text[i] === '(') d++;
        else if (text[i] === ')') d--;
        i++;
      }
      yield { raw: text.slice(s, i), kind: 'str' }; continue;
    }
    if (ch === '<' && text[i + 1] !== '<') {
      let s = i++;
      while (i < n && text[i] !== '>') i++;
      yield { raw: text.slice(s, ++i), kind: 'str' }; continue;
    }
    if (ch === '<') {
      let d = 1, s = i; i += 2;
      while (i < n - 1 && d > 0) {
        if (text[i] === '<' && text[i + 1] === '<')      { d++; i += 2; }
        else if (text[i] === '>' && text[i + 1] === '>') { d--; i += 2; }
        else i++;
      }
      yield { raw: text.slice(s, i), kind: 'dict' }; continue;
    }
    if (ch === '[') {
      let d = 1, s = i++;
      while (i < n && d > 0) {
        // strings dentro de arrays podem conter [ ] — pular corretamente
        if (text[i] === '(') {
          let sd = 1; i++;
          while (i < n && sd > 0) {
            if (text[i] === '\\') { i += 2; continue; }
            if (text[i] === '(') sd++;
            else if (text[i] === ')') sd--;
            i++;
          }
          continue;
        }
        if (text[i] === '[') d++;
        else if (text[i] === ']') d--;
        i++;
      }
      yield { raw: text.slice(s, i), kind: 'arr' }; continue;
    }
    if (ch === '/') {
      let s = i++;
      while (i < n && !WS.has(text[i]) && !DELIM.has(text[i])) i++;
      yield { raw: text.slice(s, i), kind: 'name' }; continue;
    }
    let s = i;
    while (i < n && !WS.has(text[i]) && !DELIM.has(text[i])) i++;
    if (i === s) { i++; continue; }
    const raw = text.slice(s, i);

    // Inline image: BI <dict entries> ID <binário> EI — copiado VERBATIM.
    if (raw === 'BI') {
      const idPos = findInlineID(text, i);
      if (idPos >= 0) {
        const eiPos = findInlineEI(text, idPos);
        if (eiPos >= 0) {
          yield { raw: text.slice(s, eiPos), kind: 'inline-image' };
          i = eiPos;
          continue;
        }
      }
      // ID/EI não encontrados — trata como operador comum (stream malformado)
    }

    const v = parseFloat(raw);
    const isNum = !isNaN(v) && /^[-+.0-9]/.test(raw) && /^[-+]?(\d+\.?\d*|\.\d+)$/.test(raw);
    yield isNum ? { raw, num: v, kind: 'num' } : { raw, kind: 'op' };
  }
}

// Localiza o operador ID (fim do dicionário da inline image), fora de strings.
function findInlineID(text, from) {
  const n = text.length;
  let i = from;
  while (i < n - 1) {
    if (text[i] === 'I' && text[i + 1] === 'D' &&
        (i === 0 || WS.has(text[i - 1])) &&
        (i + 2 >= n || WS.has(text[i + 2]))) {
      return i + 2; // aponta para o byte após "ID"
    }
    i++;
  }
  return -1;
}

// Localiza o fim do "EI" que encerra os dados binários da inline image.
function findInlineEI(text, from) {
  const n = text.length;
  let i = from + 1; // pula o único byte de whitespace após ID
  while (i < n - 1) {
    if (text[i] === 'E' && text[i + 1] === 'I' &&
        WS.has(text[i - 1] ?? ' ') &&
        (i + 2 >= n || WS.has(text[i + 2]) || DELIM.has(text[i + 2]))) {
      return i + 2;
    }
    i++;
  }
  return -1;
}

// ── Classificação de color spaces nomeados (/Resources /ColorSpace) ──────────
// Retorna: 'rgb' | 'gray' | 'cmyk' | 'other'

function classifyColorSpace(csObj, ctx) {
  const res = v => { try { return ctx.lookup(v) ?? v; } catch { return v; } };
  const obj = res(csObj);
  if (!obj) return 'other';

  const s = obj.toString?.() ?? '';
  if (s === '/DeviceRGB'  || s === '/CalRGB')  return 'rgb';
  if (s === '/DeviceGray' || s === '/CalGray') return 'gray';
  if (s === '/DeviceCMYK')                     return 'cmyk';

  if (typeof obj.get === 'function' && typeof obj.size === 'function') {
    const head = obj.get(0)?.toString?.() ?? '';
    if (head === '/CalRGB')     return 'rgb';
    if (head === '/CalGray')    return 'gray';
    if (head === '/ICCBased') {
      const streamObj = res(obj.get(1));
      const dict = streamObj?.dict ?? streamObj;
      try {
        const nVal = dict?.lookup?.(ctxPDFName('N'));
        const n = nVal?.asNumber?.() ?? nVal?.numberValue ?? Number(nVal?.toString?.() ?? NaN);
        if (n === 3) return 'rgb';
        if (n === 1) return 'gray';
        if (n === 4) return 'cmyk';
      } catch { /* segue */ }
      return 'other';
    }
  }
  return 'other'; // Separation, DeviceN, Indexed, Lab, Pattern…
}

let _PDFNameRef = null;
function ctxPDFName(n) { return _PDFNameRef.of(n); }

// ── Reescrita de um content stream ───────────────────────────────────────────
// nsMap: mapa nomeDoCS → 'rgb'|'gray'|'cmyk'|'other' (dos /Resources da página)

function rewriteOps(text, nsMap, report) {
  const out = [];
  let args = [];          // tokens acumulados como argumentos
  let changed = false;

  // Estado do espaço de cor corrente (para sc/scn) com pilha q/Q
  let fillCS = 'other', strokeCS = 'other';
  const csStack = [];

  const flushArgs = () => { for (const a of args) out.push(a.raw); args = []; };

  const emitCMYK = (cmyk, op) => {
    out.push(cmyk.map(fmtNum).join(' '), op);
    args = [];
    changed = true;
  };

  for (const tok of streamTokens(text)) {
    if (tok.kind === 'inline-image') {
      flushArgs();
      out.push(tok.raw);
      report.inlineImages++;
      continue;
    }
    if (tok.kind !== 'op') { args.push(tok); continue; }

    const op = tok.raw;
    const nums = args.filter(a => a.num !== undefined).map(a => a.num);

    switch (op) {
      case 'q':
        csStack.push([fillCS, strokeCS]);
        flushArgs(); out.push(op);
        continue;
      case 'Q':
        if (csStack.length) [fillCS, strokeCS] = csStack.pop();
        flushArgs(); out.push(op);
        continue;

      case 'rg':
        if (nums.length >= 3) {
          emitCMYK(rgbToCMYK(...nums.slice(-3)), 'k');
          fillCS = 'cmyk'; report.rgbFill++;
          continue;
        }
        break;
      case 'RG':
        if (nums.length >= 3) {
          emitCMYK(rgbToCMYK(...nums.slice(-3)), 'K');
          strokeCS = 'cmyk'; report.rgbStroke++;
          continue;
        }
        break;
      case 'g':
        if (nums.length >= 1) {
          emitCMYK(grayToCMYK(nums[nums.length - 1]), 'k');
          fillCS = 'cmyk'; report.gray++;
          continue;
        }
        break;
      case 'G':
        if (nums.length >= 1) {
          emitCMYK(grayToCMYK(nums[nums.length - 1]), 'K');
          strokeCS = 'cmyk'; report.gray++;
          continue;
        }
        break;
      case 'k':  fillCS   = 'cmyk'; break;
      case 'K':  strokeCS = 'cmyk'; break;

      case 'cs': {
        const nameTok = args[args.length - 1];
        fillCS = nameTok?.kind === 'name'
          ? (nsMap.get(nameTok.raw.slice(1)) ?? builtinCS(nameTok.raw))
          : 'other';
        break; // mantém o operador — sc seguinte é convertido se preciso
      }
      case 'CS': {
        const nameTok = args[args.length - 1];
        strokeCS = nameTok?.kind === 'name'
          ? (nsMap.get(nameTok.raw.slice(1)) ?? builtinCS(nameTok.raw))
          : 'other';
        break;
      }

      case 'sc': case 'scn': {
        const hasName = args.some(a => a.kind === 'name'); // pattern → não mexe
        if (!hasName && fillCS === 'rgb'  && nums.length === 3) {
          emitCMYK(rgbToCMYK(...nums), 'k'); fillCS = 'cmyk'; report.rgbFill++; continue;
        }
        if (!hasName && fillCS === 'gray' && nums.length === 1) {
          emitCMYK(grayToCMYK(nums[0]), 'k'); fillCS = 'cmyk'; report.gray++; continue;
        }
        if (hasName || fillCS === 'other') report.skippedColorOps++;
        break;
      }
      case 'SC': case 'SCN': {
        const hasName = args.some(a => a.kind === 'name');
        if (!hasName && strokeCS === 'rgb'  && nums.length === 3) {
          emitCMYK(rgbToCMYK(...nums), 'K'); strokeCS = 'cmyk'; report.rgbStroke++; continue;
        }
        if (!hasName && strokeCS === 'gray' && nums.length === 1) {
          emitCMYK(grayToCMYK(nums[0]), 'K'); strokeCS = 'cmyk'; report.gray++; continue;
        }
        if (hasName || strokeCS === 'other') report.skippedColorOps++;
        break;
      }

      case 'sh': report.shadings++; break;
      default: break;
    }

    flushArgs();
    out.push(op);
  }
  flushArgs();

  return changed ? out.join(' ') : null;
}

function builtinCS(name) {
  if (name === '/DeviceRGB'  || name === '/CalRGB')  return 'rgb';
  if (name === '/DeviceGray' || name === '/CalGray') return 'gray';
  if (name === '/DeviceCMYK')                        return 'cmyk';
  return 'other';
}

// ── Suporte a documentos: streams, resources, XObjects ───────────────────────

function buildNsMap(resourcesDict, ctx, PDFName) {
  const nsMap = new Map();
  try {
    const res = v => { try { return ctx.lookup(v) ?? v; } catch { return v; } };
    const csDictRaw = resourcesDict?.lookup?.(PDFName.of('ColorSpace'));
    const csDict = res(csDictRaw);
    if (csDict && typeof csDict.entries === 'function') {
      for (const [k, v] of csDict.entries()) {
        nsMap.set(k.toString().slice(1), classifyColorSpace(v, ctx));
      }
    }
  } catch { /* sem ColorSpace nomeado */ }
  return nsMap;
}

async function decodeStream(streamObj, PDFName) {
  const filterObj = streamObj.dict?.get?.(PDFName.of('Filter'));
  const filterStr = filterObj ? filterObj.toString() : '';
  const isFlate = filterStr.includes('FlateDecode');
  const isRaw   = !filterStr || filterStr === 'null';
  if (!isFlate && !isRaw) return null; // LZW etc. — normalizar antes
  try {
    const raw = isFlate ? await inflate(streamObj.contents) : streamObj.contents;
    return { text: new TextDecoder('latin1').decode(raw), isFlate };
  } catch { return null; }
}

async function processContentStreams(node, resourcesDict, ctx, PDFName, report, visited) {
  const nsMap = buildNsMap(resourcesDict, ctx, PDFName);
  const res = v => { try { return ctx.lookup(v) ?? v; } catch { return v; } };

  // 1. Content stream(s) do node (página: /Contents; Form XObject: o próprio stream)
  const contentsVal = node.get?.(PDFName.of('Contents')) ?? null;
  let streamRefs = [];
  if (contentsVal) {
    streamRefs = typeof contentsVal.size === 'function'
      ? Array.from({ length: contentsVal.size() }, (_, k) => contentsVal.get(k))
      : [contentsVal];
  }

  // Múltiplos streams podem dividir um operador na fronteira (válido no PDF).
  // Por segurança: decodifica todos, concatena com \n, reescreve o primeiro
  // com o resultado completo e esvazia os demais.
  if (streamRefs.length > 0) {
    const decoded = [];
    let allOk = true;
    for (const ref of streamRefs) {
      const s = res(ref);
      if (!s || !s.contents) { allOk = false; break; }
      const d = await decodeStream(s, PDFName);
      if (d === null) { allOk = false; break; }
      decoded.push({ streamObj: s, ...d });
    }
    if (allOk && decoded.length > 0) {
      const fullText = decoded.map(d => d.text).join('\n');
      const rewritten = rewriteOps(fullText, nsMap, report);
      if (rewritten !== null) {
        await replaceStreamContents(decoded[0].streamObj, rewritten, true, ctx, PDFName);
        for (let k = 1; k < decoded.length; k++) {
          await replaceStreamContents(decoded[k].streamObj, ' ', decoded[k].isFlate, ctx, PDFName);
        }
        report.streamsChanged++;
      }
    } else if (!allOk) {
      report.streamsSkipped++;
    }
  }

  // 2. Recursão em Form XObjects + contagem de imagens RGB
  try {
    const xobjDict = res(resourcesDict?.lookup?.(PDFName.of('XObject')));
    if (xobjDict && typeof xobjDict.entries === 'function') {
      for (const [, ref] of xobjDict.entries()) {
        const key = ref?.toString?.() ?? String(ref);
        if (visited.has(key)) continue;
        visited.add(key);

        const xo = res(ref);
        const dict = xo?.dict ?? xo;
        const sub = dict?.lookup?.(PDFName.of('Subtype'))?.toString?.();

        if (sub === '/Image') {
          const cs = res(dict.lookup(PDFName.of('ColorSpace')));
          const cls = cs ? classifyColorSpace(cs, ctx) : 'other';
          if (cls === 'rgb') report.rgbImages++;
          continue;
        }
        if (sub === '/Form' && xo?.contents) {
          const formRes = res(dict.lookup(PDFName.of('Resources'))) ?? resourcesDict;
          const d = await decodeStream(xo, PDFName);
          if (d === null) { report.streamsSkipped++; continue; }
          const formNs = buildNsMap(formRes, ctx, PDFName);
          const rewritten = rewriteOps(d.text, formNs, report);
          if (rewritten !== null) {
            await replaceStreamContents(xo, rewritten, d.isFlate, ctx, PDFName);
            report.streamsChanged++;
          }
          // Recursão para XObjects aninhados dentro do Form
          await processContentStreams(
            { get: () => null, lookup: () => null }, formRes, ctx, PDFName, report, visited
          );
        }
      }
    }
  } catch { /* resources sem XObject */ }
}

async function replaceStreamContents(streamObj, text, compress, ctx, PDFName) {
  const plain = encodeAsLatin1(text);
  const bytes = compress ? await deflate(plain) : plain;
  streamObj.contents = bytes;
  if (compress) streamObj.dict.set(PDFName.of('Filter'), PDFName.of('FlateDecode'));
  else          { try { streamObj.dict.delete(PDFName.of('Filter')); } catch { /* sem Filter */ } }
  try { streamObj.dict.set(PDFName.of('Length'), ctx.obj(bytes.length)); } catch { /* pdf-lib recalcula */ }
}

// ── API pública ───────────────────────────────────────────────────────────────

/**
 * Converte cores vetoriais RGB/Cinza → CMYK reescrevendo operadores de cor.
 *
 * @param {Uint8Array} pdfBytes
 * @param {(msg:string)=>void} [onStatus]
 * @returns {Promise<{ bytes: Uint8Array, report: object }>}
 *   report: { rgbFill, rgbStroke, gray, rgbImages, inlineImages, shadings,
 *             skippedColorOps, streamsChanged, streamsSkipped }
 */
export async function convertVectorColorsToCMYK(pdfBytes, onStatus) {
  const { PDFDocument, PDFName } = window.PDFLib;
  _PDFNameRef = PDFName;

  const status = msg => { try { onStatus?.(msg); } catch { /* callback opcional */ } };
  status('Analisando cores do PDF…');

  const report = {
    rgbFill: 0, rgbStroke: 0, gray: 0,
    rgbImages: 0, inlineImages: 0, shadings: 0,
    skippedColorOps: 0, streamsChanged: 0, streamsSkipped: 0,
  };

  const doc = await PDFDocument.load(pdfBytes, {
    ignoreEncryption: true,
    throwOnInvalidObject: false,
  });
  const ctx = doc.context;
  const visited = new Set();

  const pageCount = doc.getPageCount();
  for (let pi = 0; pi < pageCount; pi++) {
    status(`Convertendo cores — página ${pi + 1}/${pageCount}…`);
    const page = doc.getPage(pi);
    const resources = page.node.Resources?.() ?? null;
    await processContentStreams(page.node, resources, ctx, PDFName, report, visited);
  }

  status('Salvando PDF convertido…');
  // useObjectStreams:false → mantém o PDF "clássico" (compatível com o pdf-lib
  // em reprocessamentos e com RIPs antigos), coerente com a normalização qpdf.
  const bytes = await doc.save({ useObjectStreams: false });
  status('');
  return { bytes, report };
}

/** Resumo humano do relatório (para UI/console). */
export function cmykReportSummary(report) {
  const conv = report.rgbFill + report.rgbStroke + report.gray;
  const parts = [`${conv} operador(es) de cor convertidos para CMYK`];
  if (report.rgbImages)    parts.push(`${report.rgbImages} imagem(ns) RGB preservada(s) — use Achatar para convertê-las`);
  if (report.inlineImages) parts.push(`${report.inlineImages} imagem(ns) inline preservada(s)`);
  if (report.shadings)     parts.push(`${report.shadings} gradiente(s) preservado(s)`);
  if (report.skippedColorOps) parts.push(`${report.skippedColorOps} operador(es) em espaços especiais (Separation/Pattern/ICC≠RGB) preservados`);
  if (report.streamsSkipped)  parts.push(`${report.streamsSkipped} stream(s) não processado(s) — normalize o PDF antes se necessário`);
  return parts.join(' · ');
}
