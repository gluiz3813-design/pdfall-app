/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Conversão de FONTES → CURVAS vetoriais — 100% código próprio PDFall.
//
// Substitui o -dNoOutputFonts do Ghostscript (AGPL, removido do produto).
// Estratégia: para cada operador de texto (Tj/TJ/'/") dos content streams,
// decodifica os glifos da FONTE EMBUTIDA no PDF, extrai seus contornos
// vetoriais e os reescreve como caminhos (m/l/c/f) no mesmo lugar — o texto
// deixa de existir como texto e vira desenho, com posicionamento idêntico.
//
// Parsers implementados do zero (sem bibliotecas externas):
//   • TrueType (FontFile2): tabelas head/maxp/loca/glyf/cmap — contornos
//     quadráticos convertidos para cúbicas exatas (regra dos 2/3).
//   • CFF / Type1C / CIDFontType0C (FontFile3): INDEX/DICT/charset/encoding/
//     FDArray/FDSelect + interpretador completo de charstrings Type2
//     (incl. subrs com bias, hintmask, flex).
//
// COBERTURA (v1):
//   ✔ Fontes compostas Type0/Identity-H (CIDFontType2 e CIDFontType0C) —
//     o formato gerado por InDesign/Illustrator/Corel/Office modernos.
//   ✔ Fontes simples TrueType e Type1C com WinAnsi/MacRoman/Differences.
//   ✔ Modos de render 0/1/2/3 (fill/stroke/ambos/invisível).
//   ✔ Form XObjects aninhados; cache de glifos p/ arquivos pesados.
//   ✘ Type1 legado (FontFile PostScript), Type3, fontes NÃO embutidas e
//     modos de clip por texto (Tr 4–7): o texto é PRESERVADO intacto e
//     reportado — nunca degradamos silenciosamente.
//
// Após converter, as entradas /Font ficam órfãs e são removidas dos
// /Resources das páginas totalmente convertidas (preflight → "sem texto").

// ═══════════════════════════════ util binário ═══════════════════════════════

class Reader {
  constructor(bytes, offset = 0) { this.b = bytes; this.p = offset; }
  u8()  { return this.b[this.p++]; }
  i8()  { const v = this.b[this.p++]; return v > 127 ? v - 256 : v; }
  u16() { const v = (this.b[this.p] << 8) | this.b[this.p + 1]; this.p += 2; return v; }
  i16() { const v = this.u16(); return v > 32767 ? v - 65536 : v; }
  u24() { const v = (this.b[this.p] << 16) | (this.b[this.p+1] << 8) | this.b[this.p+2]; this.p += 3; return v; }
  u32() { const v = ((this.b[this.p] << 24) | (this.b[this.p+1] << 16) | (this.b[this.p+2] << 8) | this.b[this.p+3]) >>> 0; this.p += 4; return v; }
  f2dot14() { return this.i16() / 16384; }
  tag() { const s = String.fromCharCode(this.b[this.p], this.b[this.p+1], this.b[this.p+2], this.b[this.p+3]); this.p += 4; return s; }
  skip(n) { this.p += n; }
}

// ═════════════════════ Parser TrueType (glyf) próprio ═══════════════════════

export function parseTrueType(bytes) {
  const r = new Reader(bytes);
  const ver = r.u32();
  if (ver !== 0x00010000 && ver !== 0x74727565 /* 'true' */ && ver !== 0x4F54544F /* 'OTTO' */)
    throw new Error('sfnt: assinatura desconhecida');
  const numTables = r.u16();
  r.skip(6);
  const tables = {};
  for (let i = 0; i < numTables; i++) {
    const tag = r.tag(); r.u32(); const off = r.u32(); const len = r.u32();
    tables[tag] = { off, len };
  }

  // OTTO = OpenType com CFF embutido em sfnt → delega ao parser CFF
  if (ver === 0x4F54544F) {
    if (!tables['CFF ']) throw new Error('OTTO sem tabela CFF');
    const t = tables['CFF '];
    const cff = parseCFF(bytes.subarray(t.off, t.off + t.len));
    cff.cmap = tables.cmap ? parseCmap(bytes, tables.cmap.off) : null;
    cff.unitsPerEm = cff.unitsPerEm ?? 1000;
    return cff;
  }

  if (!tables.head || !tables.maxp || !tables.loca || !tables.glyf)
    throw new Error('TrueType sem head/maxp/loca/glyf');

  const rh = new Reader(bytes, tables.head.off);
  rh.skip(18); const unitsPerEm = rh.u16();
  rh.skip(30); const indexToLocFormat = rh.i16();

  const rm = new Reader(bytes, tables.maxp.off);
  rm.skip(4); const numGlyphs = rm.u16();

  const loca = new Array(numGlyphs + 1);
  const rl = new Reader(bytes, tables.loca.off);
  for (let i = 0; i <= numGlyphs; i++)
    loca[i] = indexToLocFormat === 0 ? rl.u16() * 2 : rl.u32();

  const glyfOff = tables.glyf.off;
  const cmap = tables.cmap ? parseCmap(bytes, tables.cmap.off) : null;

  // pathFor(gid) → { ops: [[op, ...coords]...] } em unidades da fonte
  function glyphContours(gid, depth = 0) {
    if (gid < 0 || gid >= numGlyphs || depth > 6) return [];
    const start = loca[gid], end = loca[gid + 1];
    if (end <= start) return []; // glifo vazio (espaço)
    const g = new Reader(bytes, glyfOff + start);
    const nc = g.i16();
    g.skip(8); // bbox

    if (nc >= 0) {
      // ── glifo simples ──
      const endPts = new Array(nc);
      for (let i = 0; i < nc; i++) endPts[i] = g.u16();
      const nPts = nc ? endPts[nc - 1] + 1 : 0;
      const insLen = g.u16(); g.skip(insLen);
      const flags = new Array(nPts);
      for (let i = 0; i < nPts;) {
        const f = g.u8(); flags[i++] = f;
        if (f & 8) { let rep = g.u8(); while (rep-- > 0 && i < nPts) flags[i++] = f; }
      }
      const xs = new Array(nPts); let x = 0;
      for (let i = 0; i < nPts; i++) {
        const f = flags[i];
        if (f & 2) { const d = g.u8(); x += (f & 16) ? d : -d; }
        else if (!(f & 16)) x += g.i16();
        xs[i] = x;
      }
      const ys = new Array(nPts); let y = 0;
      for (let i = 0; i < nPts; i++) {
        const f = flags[i];
        if (f & 4) { const d = g.u8(); y += (f & 32) ? d : -d; }
        else if (!(f & 32)) y += g.i16();
        ys[i] = y;
      }
      const contours = [];
      let s = 0;
      for (let c = 0; c < nc; c++) {
        const e = endPts[c];
        const pts = [];
        for (let i = s; i <= e; i++) pts.push({ x: xs[i], y: ys[i], on: !!(flags[i] & 1) });
        if (pts.length) contours.push(pts);
        s = e + 1;
      }
      return contours;
    }

    // ── glifo composto ──
    const out = [];
    let more = true;
    while (more) {
      const flags = g.u16();
      const glyphIndex = g.u16();
      let a1, a2;
      if (flags & 1) { a1 = g.i16(); a2 = g.i16(); } else { a1 = g.i8(); a2 = g.i8(); }
      let m = [1, 0, 0, 1, 0, 0];
      if (flags & 2) { m[4] = a1; m[5] = a2; } // ARGS_ARE_XY_VALUES
      if (flags & 8)        { const s2 = g.f2dot14(); m[0] = m[3] = s2; }
      else if (flags & 64)  { m[0] = g.f2dot14(); m[3] = g.f2dot14(); }
      else if (flags & 128) { m[0] = g.f2dot14(); m[1] = g.f2dot14(); m[2] = g.f2dot14(); m[3] = g.f2dot14(); }
      const sub = glyphContours(glyphIndex, depth + 1);
      for (const c of sub) {
        out.push(c.map(p => ({
          x: m[0] * p.x + m[2] * p.y + m[4],
          y: m[1] * p.x + m[3] * p.y + m[5],
          on: p.on,
        })));
      }
      more = !!(flags & 32);
    }
    return out;
  }

  // contornos (quadráticos) → ops de caminho PDF (cúbicas)
  function pathFor(gid) {
    const contours = glyphContours(gid);
    const ops = [];
    for (const pts of contours) {
      if (!pts.length) continue;
      // ponto inicial on-curve (sintetiza se necessário)
      let startIdx = pts.findIndex(p => p.on);
      let cur;
      if (startIdx < 0) { // só off-curve: começa no ponto médio
        cur = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
        startIdx = 0;
      } else {
        cur = { x: pts[startIdx].x, y: pts[startIdx].y };
      }
      ops.push(['m', cur.x, cur.y]);
      const n = pts.length;
      let prevOff = null;
      for (let k = 1; k <= n; k++) {
        const p = pts[(startIdx + k) % n];
        if (p.on) {
          if (prevOff) { ops.push(quadToCubic(cur, prevOff, p)); cur = p; prevOff = null; }
          else { ops.push(['l', p.x, p.y]); cur = p; }
        } else {
          if (prevOff) {
            const mid = { x: (prevOff.x + p.x) / 2, y: (prevOff.y + p.y) / 2 };
            ops.push(quadToCubic(cur, prevOff, mid)); cur = mid;
          }
          prevOff = p;
        }
      }
      if (prevOff) { // fecha com a última quadrática até o início
        const first = pts[startIdx].on ? pts[startIdx] : ops[0].slice(1) && { x: ops[0][1], y: ops[0][2] };
        ops.push(quadToCubic(cur, prevOff, first));
      }
      ops.push(['h']);
    }
    return ops;
  }

  return { kind: 'truetype', unitsPerEm, numGlyphs, cmap, pathFor };
}

function quadToCubic(p0, q, p1) {
  return ['c',
    p0.x + (2 / 3) * (q.x - p0.x), p0.y + (2 / 3) * (q.y - p0.y),
    p1.x + (2 / 3) * (q.x - p1.x), p1.y + (2 / 3) * (q.y - p1.y),
    p1.x, p1.y];
}

// cmap: formatos 4, 12, 6 e 0 — plataformas (3,1), (0,x), (3,0), (1,0)
function parseCmap(bytes, off) {
  const r = new Reader(bytes, off);
  r.u16(); const n = r.u16();
  const subs = [];
  for (let i = 0; i < n; i++) {
    const plat = r.u16(), enc = r.u16(), so = r.u32();
    subs.push({ plat, enc, off: off + so });
  }
  const pick = (p, e) => subs.find(s => s.plat === p && s.enc === e);
  const chosen = pick(3, 10) || pick(3, 1) || pick(0, 4) || pick(0, 3) || pick(0, 6) || pick(0, 2) || pick(0, 1) || pick(0, 0) || pick(3, 0) || pick(1, 0) || subs[0];
  if (!chosen) return null;
  const symbolic = chosen.plat === 3 && chosen.enc === 0;
  const map = new Map();
  const rr = new Reader(bytes, chosen.off);
  const fmt = rr.u16();
  if (fmt === 4) {
    rr.skip(4); const segX2 = rr.u16(); const seg = segX2 / 2;
    rr.skip(6);
    const endC = [], startC = [], idD = [], idROff = [];
    for (let i = 0; i < seg; i++) endC.push(rr.u16());
    rr.u16();
    for (let i = 0; i < seg; i++) startC.push(rr.u16());
    for (let i = 0; i < seg; i++) idD.push(rr.i16());
    const idRBase = rr.p;
    for (let i = 0; i < seg; i++) idROff.push(rr.u16());
    for (let i = 0; i < seg; i++) {
      for (let c = startC[i]; c <= endC[i] && c !== 0xFFFF; c++) {
        let gid;
        if (idROff[i] === 0) gid = (c + idD[i]) & 0xFFFF;
        else {
          const gp = idRBase + i * 2 + idROff[i] + (c - startC[i]) * 2;
          gid = (bytes[gp] << 8) | bytes[gp + 1];
          if (gid !== 0) gid = (gid + idD[i]) & 0xFFFF;
        }
        if (gid) map.set(c, gid);
      }
    }
  } else if (fmt === 12) {
    rr.skip(10); const nG = rr.u32();
    for (let i = 0; i < nG; i++) {
      const sc = rr.u32(), ec = rr.u32(), sg = rr.u32();
      for (let c = sc; c <= ec; c++) map.set(c, sg + (c - sc));
    }
  } else if (fmt === 6) {
    rr.skip(2); rr.u16(); const first = rr.u16(), cnt = rr.u16();
    for (let i = 0; i < cnt; i++) { const g = rr.u16(); if (g) map.set(first + i, g); }
  } else if (fmt === 0) {
    rr.skip(4);
    for (let c = 0; c < 256; c++) { const g = rr.u8(); if (g) map.set(c, g); }
  } else return null;
  return { map, symbolic };
}

// ═══════════════════ Parser CFF / Type2 charstrings próprio ══════════════════

const CFF_STD_STRINGS_COUNT = 391;

export function parseCFF(bytes) {
  const r = new Reader(bytes);
  r.u8(); r.u8(); const hdrSize = r.u8(); r.u8();
  r.p = hdrSize;

  const readIndex = () => {
    const count = r.u16();
    if (count === 0) return { items: [], end: r.p };
    const offSize = r.u8();
    const offs = new Array(count + 1);
    for (let i = 0; i <= count; i++) {
      let v = 0;
      for (let k = 0; k < offSize; k++) v = (v << 8) | r.u8();
      offs[i] = v;
    }
    const base = r.p - 1;
    const items = new Array(count);
    for (let i = 0; i < count; i++) items[i] = bytes.subarray(base + offs[i], base + offs[i + 1]);
    r.p = base + offs[count];
    return { items, end: r.p };
  };

  readIndex(); // Name INDEX
  const topDicts = readIndex();
  const strings  = readIndex();
  const gsubrs   = readIndex().items;

  const parseDict = (data) => {
    const d = new Map();
    const st = [];
    let i = 0;
    while (i < data.length) {
      const b = data[i];
      if (b <= 21) { // operador
        let op = b; i++;
        if (b === 12) { op = 1200 + data[i]; i++; }
        d.set(op, st.slice()); st.length = 0;
      } else if (b >= 32 && b <= 246) { st.push(b - 139); i++; }
      else if (b >= 247 && b <= 250) { st.push((b - 247) * 256 + data[i + 1] + 108); i += 2; }
      else if (b >= 251 && b <= 254) { st.push(-(b - 251) * 256 - data[i + 1] - 108); i += 2; }
      else if (b === 28) { let v = (data[i + 1] << 8) | data[i + 2]; if (v > 32767) v -= 65536; st.push(v); i += 3; }
      else if (b === 29) { st.push(((data[i+1]<<24)|(data[i+2]<<16)|(data[i+3]<<8)|data[i+4])|0); i += 5; }
      else if (b === 30) { // real
        let s = ''; i++;
        loop: while (i < data.length) {
          const by = data[i++];
          for (const nib of [by >> 4, by & 15]) {
            if (nib <= 9) s += nib;
            else if (nib === 10) s += '.';
            else if (nib === 11) s += 'E';
            else if (nib === 12) s += 'E-';
            else if (nib === 14) s += '-';
            else if (nib === 15) break loop;
          }
        }
        st.push(parseFloat(s) || 0);
      } else i++;
    }
    return d;
  };

  const top = parseDict(topDicts.items[0]);
  const sidName = sid => {
    if (sid < CFF_STD_STRINGS_COUNT) return 'std' + sid; // nomes padrão: só o SID nos importa
    const s = strings.items[sid - CFF_STD_STRINGS_COUNT];
    return s ? String.fromCharCode(...s) : 'sid' + sid;
  };

  const csOff = top.get(17)?.[0];
  if (csOff == null) throw new Error('CFF sem CharStrings');
  r.p = csOff;
  const charStrings = readIndex().items;
  const nGlyphs = charStrings.length;

  const isCID = top.has(1230); // ROS
  const fontMatrix = top.get(1207) ?? [0.001, 0, 0, 0.001, 0, 0];

  // ── Private DICT + subrs locais (fonte simples) ──
  const readPrivate = (arr) => {
    if (!arr) return { subrs: [], defaultWidthX: 0, nominalWidthX: 0 };
    const [size, off] = arr;
    const pd = parseDict(bytes.subarray(off, off + size));
    let subrs = [];
    const so = pd.get(19)?.[0];
    if (so != null) { r.p = off + so; subrs = readIndex().items; }
    return { subrs, defaultWidthX: pd.get(20)?.[0] ?? 0, nominalWidthX: pd.get(21)?.[0] ?? 0 };
  };
  const privSimple = isCID ? null : readPrivate(top.get(18));

  // ── charset: GID → SID/CID ──
  const charsetOff = top.get(15)?.[0] ?? 0;
  const charset = new Array(nGlyphs).fill(0);
  if (charsetOff > 2) {
    const cr = new Reader(bytes, charsetOff);
    const fmt = cr.u8();
    charset[0] = 0;
    if (fmt === 0) {
      for (let g = 1; g < nGlyphs; g++) charset[g] = cr.u16();
    } else if (fmt === 1 || fmt === 2) {
      let g = 1;
      while (g < nGlyphs) {
        const first = cr.u16();
        const nLeft = fmt === 1 ? cr.u8() : cr.u16();
        for (let k = 0; k <= nLeft && g < nGlyphs; k++) charset[g++] = first + k;
      }
    }
  } else {
    for (let g = 0; g < nGlyphs; g++) charset[g] = g; // ISOAdobe ≈ identidade
  }
  const cidToGid = new Map();
  for (let g = 0; g < nGlyphs; g++) cidToGid.set(charset[g], g);

  // ── encoding: code → GID (apenas fontes simples) ──
  let encMap = null;
  const encOff = top.get(16)?.[0] ?? 0;
  if (!isCID && encOff > 1) {
    encMap = new Map();
    const er = new Reader(bytes, encOff);
    const fmt = er.u8();
    const base = fmt & 0x7f;
    if (base === 0) {
      const nCodes = er.u8();
      for (let i = 1; i <= nCodes; i++) encMap.set(er.u8(), i);
    } else if (base === 1) {
      const nRanges = er.u8();
      let gid = 1;
      for (let i = 0; i < nRanges; i++) {
        const first = er.u8(), nLeft = er.u8();
        for (let k = 0; k <= nLeft; k++) encMap.set(first + k, gid++);
      }
    }
    if (fmt & 0x80) {
      const nSups = er.u8();
      for (let i = 0; i < nSups; i++) {
        const code = er.u8(), sid = er.u16();
        const g = cidToGid.get(sid);
        if (g != null) encMap.set(code, g);
      }
    }
  }

  // ── CID: FDArray + FDSelect ──
  let fdSelect = null, fdPrivs = null;
  if (isCID) {
    const fdaOff = top.get(1236)?.[0];
    r.p = fdaOff;
    const fdDicts = readIndex().items.map(parseDict);
    fdPrivs = fdDicts.map(fd => readPrivate(fd.get(18)));
    const fdsOff = top.get(1237)?.[0];
    fdSelect = new Uint8Array(nGlyphs);
    if (fdsOff != null) {
      const fr = new Reader(bytes, fdsOff);
      const fmt = fr.u8();
      if (fmt === 0) { for (let g = 0; g < nGlyphs; g++) fdSelect[g] = fr.u8(); }
      else if (fmt === 3) {
        const nR = fr.u16(); let first = fr.u16();
        for (let i = 0; i < nR; i++) {
          const fd = fr.u8(); const next = fr.u16();
          for (let g = first; g < next && g < nGlyphs; g++) fdSelect[g] = fd;
          first = next;
        }
      }
    }
  }

  const bias = arr => arr.length < 1240 ? 107 : arr.length < 33900 ? 1131 : 32768;
  const gBias = bias(gsubrs);

  // ── interpretador de charstrings Type2 → ops de caminho ──
  function pathFor(gid) {
    if (gid < 0 || gid >= nGlyphs) return [];
    const priv = isCID ? (fdPrivs[fdSelect[gid]] ?? { subrs: [] }) : privSimple;
    const lsubrs = priv.subrs;
    const lBias = bias(lsubrs);

    const ops = [];
    let x = 0, y = 0, nStems = 0, widthDone = false, open = false;
    const st = [];

    const moveTo = (nx, ny) => { if (open) ops.push(['h']); ops.push(['m', nx, ny]); open = true; };
    const lineTo = (nx, ny) => ops.push(['l', nx, ny]);
    const curveTo = (x1, y1, x2, y2, nx, ny) => ops.push(['c', x1, y1, x2, y2, nx, ny]);
    const takeWidth = (even) => {
      if (!widthDone && st.length % 2 !== (even ? 0 : 1)) st.shift();
      widthDone = true;
    };

    function run(code, depth) {
      if (depth > 10) return;
      let i = 0;
      while (i < code.length) {
        const b = code[i];
        if (b >= 32 || b === 28) {
          if (b === 28) { let v = (code[i+1]<<8)|code[i+2]; if (v > 32767) v -= 65536; st.push(v); i += 3; }
          else if (b <= 246) { st.push(b - 139); i++; }
          else if (b <= 250) { st.push((b - 247) * 256 + code[i+1] + 108); i += 2; }
          else if (b <= 254) { st.push(-(b - 251) * 256 - code[i+1] - 108); i += 2; }
          else { st.push((((code[i+1]<<24)|(code[i+2]<<16)|(code[i+3]<<8)|code[i+4])|0) / 65536); i += 5; }
          continue;
        }
        i++;
        switch (b) {
          case 1: case 3: case 18: case 23: // stems
            takeWidth(true); nStems += st.length >> 1; st.length = 0; break;
          case 19: case 20: // hintmask/cntrmask
            takeWidth(true); nStems += st.length >> 1; st.length = 0;
            i += (nStems + 7) >> 3; break;
          case 21: takeWidth(true); x += st[st.length-2]; y += st[st.length-1]; moveTo(x, y); st.length = 0; break;
          case 22: takeWidth(false); x += st[st.length-1]; moveTo(x, y); st.length = 0; break;
          case 4:  takeWidth(false); y += st[st.length-1]; moveTo(x, y); st.length = 0; break;
          case 5: for (let k = 0; k + 1 < st.length; k += 2) { x += st[k]; y += st[k+1]; lineTo(x, y); } st.length = 0; break;
          case 6: case 7: { // hlineto / vlineto alternado
            let horiz = b === 6;
            for (let k = 0; k < st.length; k++) {
              if (horiz) x += st[k]; else y += st[k];
              lineTo(x, y); horiz = !horiz;
            }
            st.length = 0; break;
          }
          case 8: for (let k = 0; k + 5 < st.length; k += 6) {
              const x1 = x + st[k], y1 = y + st[k+1], x2 = x1 + st[k+2], y2 = y1 + st[k+3];
              x = x2 + st[k+4]; y = y2 + st[k+5]; curveTo(x1, y1, x2, y2, x, y);
            } st.length = 0; break;
          case 24: { // rcurveline
            let k = 0;
            for (; k + 7 < st.length; k += 6) {
              const x1 = x + st[k], y1 = y + st[k+1], x2 = x1 + st[k+2], y2 = y1 + st[k+3];
              x = x2 + st[k+4]; y = y2 + st[k+5]; curveTo(x1, y1, x2, y2, x, y);
            }
            x += st[k]; y += st[k+1]; lineTo(x, y); st.length = 0; break;
          }
          case 25: { // rlinecurve
            let k = 0;
            for (; k + 7 < st.length; k += 2) { x += st[k]; y += st[k+1]; lineTo(x, y); }
            const x1 = x + st[k], y1 = y + st[k+1], x2 = x1 + st[k+2], y2 = y1 + st[k+3];
            x = x2 + st[k+4]; y = y2 + st[k+5]; curveTo(x1, y1, x2, y2, x, y);
            st.length = 0; break;
          }
          case 26: { // vvcurveto
            let k = 0, dx = 0;
            if (st.length & 1) { dx = st[0]; k = 1; }
            for (; k + 3 < st.length; k += 4) {
              const x1 = x + dx, y1 = y + st[k], x2 = x1 + st[k+1], y2 = y1 + st[k+2];
              x = x2; y = y2 + st[k+3]; curveTo(x1, y1, x2, y2, x, y); dx = 0;
            }
            st.length = 0; break;
          }
          case 27: { // hhcurveto
            let k = 0, dy = 0;
            if (st.length & 1) { dy = st[0]; k = 1; }
            for (; k + 3 < st.length; k += 4) {
              const x1 = x + st[k], y1 = y + dy, x2 = x1 + st[k+1], y2 = y1 + st[k+2];
              x = x2 + st[k+3]; y = y2; curveTo(x1, y1, x2, y2, x, y); dy = 0;
            }
            st.length = 0; break;
          }
          case 30: case 31: { // vhcurveto / hvcurveto
            let horiz = b === 31;
            let k = 0;
            while (k + 3 < st.length) {
              const last = k + 8 > st.length; // este é o último grupo de 4?
              const extra = last && (st.length - k === 5) ? st[st.length - 1] : 0;
              let x1, y1, x2, y2;
              if (horiz) {
                x1 = x + st[k]; y1 = y;
                x2 = x1 + st[k+1]; y2 = y1 + st[k+2];
                y = y2 + st[k+3]; x = x2 + extra;
              } else {
                x1 = x; y1 = y + st[k];
                x2 = x1 + st[k+1]; y2 = y1 + st[k+2];
                x = x2 + st[k+3]; y = y2 + extra;
              }
              curveTo(x1, y1, x2, y2, x, y);
              horiz = !horiz; k += 4;
            }
            st.length = 0; break;
          }
          case 10: { const idx = st.pop() + lBias; const s = lsubrs[idx]; if (s) run(s, depth + 1); break; }
          case 29: { const idx = st.pop() + gBias; const s = gsubrs[idx]; if (s) run(s, depth + 1); break; }
          case 11: return;
          case 14: // endchar (seac de 4 args: raro — ignora acento, mantém base)
            takeWidth(true); st.length = 0;
            if (open) { ops.push(['h']); open = false; }
            return;
          case 12: {
            const b2 = code[i]; i++;
            switch (b2) {
              case 35: { // flex
                const a = st;
                let x1 = x + a[0], y1 = y + a[1], x2 = x1 + a[2], y2 = y1 + a[3];
                x = x2 + a[4]; y = y2 + a[5]; curveTo(x1, y1, x2, y2, x, y);
                x1 = x + a[6]; y1 = y + a[7]; x2 = x1 + a[8]; y2 = y1 + a[9];
                x = x2 + a[10]; y = y2 + a[11]; curveTo(x1, y1, x2, y2, x, y);
                st.length = 0; break;
              }
              case 34: { // hflex
                const a = st; const y0 = y;
                let x1 = x + a[0], y1 = y, x2 = x1 + a[1], y2 = y + a[2];
                x = x2 + a[3]; y = y2; curveTo(x1, y1, x2, y2, x, y);
                x1 = x + a[4]; y1 = y2; x2 = x1 + a[5]; y2 = y0;
                x = x2 + a[6]; y = y0; curveTo(x1, y1, x2, y2, x, y);
                st.length = 0; break;
              }
              case 36: { // hflex1
                const a = st; const y0 = y;
                let x1 = x + a[0], y1 = y + a[1], x2 = x1 + a[2], y2 = y1 + a[3];
                x = x2 + a[4]; y = y2; curveTo(x1, y1, x2, y2, x, y);
                x1 = x + a[5]; y1 = y; x2 = x1 + a[6]; y2 = y1 + a[7];
                x = x2 + a[8]; y = y0; curveTo(x1, y1, x2, y2, x, y);
                st.length = 0; break;
              }
              case 37: { // flex1
                const a = st; const sx = x, sy = y;
                const dx = a[0]+a[2]+a[4]+a[6]+a[8], dy = a[1]+a[3]+a[5]+a[7]+a[9];
                let x1 = x + a[0], y1 = y + a[1], x2 = x1 + a[2], y2 = y1 + a[3];
                x = x2 + a[4]; y = y2 + a[5]; curveTo(x1, y1, x2, y2, x, y);
                x1 = x + a[6]; y1 = y + a[7]; x2 = x1 + a[8]; y2 = y1 + a[9];
                if (Math.abs(dx) > Math.abs(dy)) { x = x2 + a[10]; y = sy; }
                else { x = sx; y = y2 + a[10]; }
                curveTo(x1, y1, x2, y2, x, y);
                st.length = 0; break;
              }
              default: st.length = 0; break;
            }
            break;
          }
          default: st.length = 0; break;
        }
      }
    }

    run(charStrings[gid], 0);
    if (open) ops.push(['h']);
    return ops;
  }

  return {
    kind: 'cff', isCID, fontMatrix, nGlyphs,
    unitsPerEm: Math.round(1 / (fontMatrix[0] || 0.001)),
    charset, cidToGid, encMap, sidName, pathFor, cmap: null,
  };
}

// ══════════════════ Constantes de encoding (dados públicos das specs) ════════

// CFF standard strings 0–228 (Adobe CFF spec, Apêndice A) — a cauda 229–390 é
// do conjunto Expert (raríssima em Differences) e é resolvida por placeholder.
const CFF_STD_NAMES = ('.notdef space exclam quotedbl numbersign dollar percent ampersand quoteright parenleft parenright asterisk plus comma hyphen period slash zero one two three four five six seven eight nine colon semicolon less equal greater question at A B C D E F G H I J K L M N O P Q R S T U V W X Y Z bracketleft backslash bracketright asciicircum underscore quoteleft a b c d e f g h i j k l m n o p q r s t u v w x y z braceleft bar braceright asciitilde exclamdown cent sterling fraction yen florin section currency quotesingle quotedblleft guillemotleft guilsinglleft guilsinglright fi fl endash dagger daggerdbl periodcentered paragraph bullet quotesinglbase quotedblbase quotedblright guillemotright ellipsis perthousand questiondown grave acute circumflex tilde macron breve dotaccent dieresis ring cedilla hungarumlaut ogonek caron emdash AE ordfeminine Lslash Oslash OE ordmasculine ae dotlessi lslash oslash oe germandbls onesuperior logicalnot mu trademark Eth onehalf plusminus Thorn onequarter divide brokenbar degree thorn threequarters twosuperior registered minus eth multiply threesuperior copyright Aacute Acircumflex Adieresis Agrave Aring Atilde Ccedilla Eacute Ecircumflex Edieresis Egrave Iacute Icircumflex Idieresis Igrave Ntilde Oacute Ocircumflex Odieresis Ograve Otilde Scaron Uacute Ucircumflex Udieresis Ugrave Yacute Ydieresis Zcaron aacute acircumflex adieresis agrave aring atilde ccedilla eacute ecircumflex edieresis egrave iacute icircumflex idieresis igrave ntilde oacute ocircumflex odieresis ograve otilde scaron uacute ucircumflex udieresis ugrave yacute ydieresis zcaron').split(' ');

const NAME_TO_SID = new Map(CFF_STD_NAMES.map((n, i) => [n, i]));

// StandardEncoding: código → SID (derivado da tabela acima)
const STD_ENC_SID = (() => {
  const a = new Uint16Array(256);
  for (let c = 32; c <= 126; c++) a[c] = c - 31;
  const hi = { 161:96,162:97,163:98,164:99,165:100,166:101,167:102,168:103,169:104,
    170:105,171:106,172:107,173:108,174:109,175:110,177:111,178:112,179:113,180:114,
    182:115,183:116,184:117,185:118,186:119,187:120,188:121,189:122,191:123,193:124,
    194:125,195:126,196:127,197:128,198:129,199:130,200:131,202:132,203:133,205:134,
    206:135,207:136,208:137,225:138,227:139,232:140,233:141,234:142,235:143,241:144,
    245:145,248:146,249:147,250:148,251:149 };
  for (const [c, s] of Object.entries(hi)) a[c] = s;
  return a;
})();

// WinAnsi (cp1252): código → unicode (só difere do latin-1 em 0x80–0x9F)
const CP1252_HI = { 0x80:0x20AC,0x82:0x201A,0x83:0x0192,0x84:0x201E,0x85:0x2026,
  0x86:0x2020,0x87:0x2021,0x88:0x02C6,0x89:0x2030,0x8A:0x0160,0x8B:0x2039,0x8C:0x0152,
  0x8E:0x017D,0x91:0x2018,0x92:0x2019,0x93:0x201C,0x94:0x201D,0x95:0x2022,0x96:0x2013,
  0x97:0x2014,0x98:0x02DC,0x99:0x2122,0x9A:0x0161,0x9B:0x203A,0x9C:0x0153,0x9E:0x017E,0x9F:0x0178 };
const winAnsiToUni = c => (c >= 0x80 && c <= 0x9F) ? (CP1252_HI[c] ?? 0) : c;

// nome de glifo → unicode (nomes-padrão + uniXXXX/uXXXX + letras diretas)
const NAME_UNI_EXTRA = { 'quoteright':0x2019,'quoteleft':0x2018,'quotedblleft':0x201C,
  'quotedblright':0x201D,'quotesinglbase':0x201A,'quotedblbase':0x201E,'endash':0x2013,
  'emdash':0x2014,'bullet':0x2022,'dagger':0x2020,'daggerdbl':0x2021,'ellipsis':0x2026,
  'perthousand':0x2030,'trademark':0x2122,'fi':0xFB01,'fl':0xFB02,'fraction':0x2044,
  'florin':0x0192,'Scaron':0x0160,'scaron':0x0161,'Zcaron':0x017D,'zcaron':0x017E,
  'OE':0x0152,'oe':0x0153,'Ydieresis':0x0178,'dotlessi':0x0131,'Lslash':0x0141,
  'lslash':0x0142,'minus':0x2212,'mu':0x00B5,'guilsinglleft':0x2039,'guilsinglright':0x203A,
  'circumflex':0x02C6,'tilde':0x02DC,'euro':0x20AC,'Euro':0x20AC,'space':0x20,'nbspace':0xA0 };

function glyphNameToUnicode(name) {
  if (NAME_UNI_EXTRA[name] != null) return NAME_UNI_EXTRA[name];
  if (/^uni[0-9A-Fa-f]{4}/.test(name)) return parseInt(name.slice(3, 7), 16);
  if (/^u[0-9A-Fa-f]{4,6}$/.test(name)) return parseInt(name.slice(1), 16);
  if (name.length === 1) return name.codePointAt(0);
  // nomes padrão latinos (Aacute etc.): acha via posição no WinAnsi
  const sid = NAME_TO_SID.get(name);
  if (sid != null) {
    for (let c = 32; c < 256; c++) {
      if (STD_ENC_SID[c] === sid) return winAnsiToUni(c) || c;
    }
    // não está no Standard — tenta latin-1 pelos nomes acentuados comuns
  }
  return 0;
}

// ═══════════════════════ Camada de fontes do PDF ════════════════════════════

async function inflateStream(streamObj, PDFName) {
  const filterObj = streamObj.dict?.get?.(PDFName.of('Filter'));
  const f = filterObj ? filterObj.toString() : '';
  if (f.includes('FlateDecode')) {
    for (const fmt of ['deflate', 'deflate-raw']) {
      try {
        const ds = new DecompressionStream(fmt);
        const wr = ds.writable.getWriter();
        wr.write(streamObj.contents); wr.close();
        const parts = [];
        for await (const c of ds.readable) parts.push(c);
        return mergeU8(parts);
      } catch { /* tenta próximo */ }
    }
    throw new Error('FontFile Flate inválido');
  }
  if (!f || f === 'null') return streamObj.contents;
  throw new Error('FontFile com filtro não suportado: ' + f);
}

/**
 * Carrega uma fonte do PDF e devolve um decodificador de glifos, ou
 * { unsupported: motivo } quando fora da cobertura v1.
 */
async function loadPdfFont(fontRef, ctx, PDFName) {
  const res = v => { try { return ctx.lookup(v) ?? v; } catch { return v; } };
  // PDFDict tem .lookup; PDFRawStream guarda o dicionário em .dict
  const dict = (o) => {
    const x = res(o);
    if (typeof x?.lookup === 'function') return x;
    if (typeof x?.dict?.lookup === 'function') return x.dict;
    return null;
  };
  const font = dict(fontRef);
  if (!font?.lookup) return { unsupported: 'dicionário de fonte ilegível' };

  const sub = font.lookup(PDFName.of('Subtype'))?.toString?.();
  const baseName = font.lookup(PDFName.of('BaseFont'))?.toString?.() ?? '?';

  const getFontProgram = async (descRef) => {
    const desc = dict(descRef);
    if (!desc?.lookup) return null;
    for (const key of ['FontFile2', 'FontFile3', 'FontFile']) {
      const ff = res(desc.lookup(PDFName.of(key)));
      if (ff?.contents) {
        if (key === 'FontFile') return { legacy: true };
        const raw = await inflateStream(ff, PDFName);
        return { program: parseTrueType.length && key === 'FontFile3' && raw[0] === 1
          ? parseCFF(raw) : parseTrueType(raw) };
      }
    }
    return null;
  };

  // ── Type0 (composta) ──
  if (sub === '/Type0') {
    const enc = font.lookup(PDFName.of('Encoding'))?.toString?.();
    if (enc !== '/Identity-H')
      return { unsupported: `CMap ${enc ?? '?'} (só Identity-H na v1)`, baseName };
    const descFonts = res(font.lookup(PDFName.of('DescendantFonts')));
    const cidFont = dict(descFonts?.get?.(0));
    if (!cidFont?.lookup) return { unsupported: 'DescendantFonts ilegível', baseName };
    const cidSub = cidFont.lookup(PDFName.of('Subtype'))?.toString?.();
    const ffInfo = await getFontProgram(cidFont.lookup(PDFName.of('FontDescriptor')));
    if (!ffInfo) return { unsupported: 'fonte não embutida', baseName };
    if (ffInfo.legacy) return { unsupported: 'Type1 legado (FontFile)', baseName };
    const prog = ffInfo.program;

    // CIDToGIDMap
    let cid2gid = null;
    const c2g = res(cidFont.lookup(PDFName.of('CIDToGIDMap')));
    if (c2g?.contents) {
      const data = await inflateStream(c2g, PDFName);
      cid2gid = cid => (data[cid * 2] << 8) | data[cid * 2 + 1];
    } else if (cidSub === '/CIDFontType0' && prog.kind === 'cff' && prog.isCID) {
      cid2gid = cid => prog.cidToGid.get(cid) ?? 0;
    } else {
      cid2gid = cid => cid; // Identity
    }

    // /W + /DW
    const dw = res(cidFont.lookup(PDFName.of('DW')))?.asNumber?.() ?? 1000;
    const wMap = new Map();
    const wArr = res(cidFont.lookup(PDFName.of('W')));
    if (wArr?.size) {
      let i = 0;
      while (i < wArr.size()) {
        const a = res(wArr.get(i))?.asNumber?.();
        const nxt = res(wArr.get(i + 1));
        if (typeof nxt?.size === 'function') { // c [w w w...]
          for (let k = 0; k < nxt.size(); k++)
            wMap.set(a + k, res(nxt.get(k))?.asNumber?.() ?? dw);
          i += 2;
        } else { // c1 c2 w
          const c2 = nxt?.asNumber?.() ?? a;
          const w = res(wArr.get(i + 2))?.asNumber?.() ?? dw;
          for (let c = a; c <= c2; c++) wMap.set(c, w);
          i += 3;
        }
      }
    }

    return {
      baseName, composite: true, program: prog,
      decode(strBytes) {
        const out = [];
        for (let i = 0; i + 1 < strBytes.length; i += 2) {
          const cid = (strBytes[i] << 8) | strBytes[i + 1];
          out.push({ gid: cid2gid(cid), width: wMap.get(cid) ?? dw, isSpace: false });
        }
        return out;
      },
    };
  }

  // ── Fontes simples (TrueType / Type1C) ──
  if (sub === '/TrueType' || sub === '/Type1' || sub === '/MMType1') {
    const ffInfo = await getFontProgram(font.lookup(PDFName.of('FontDescriptor')));
    if (!ffInfo) return { unsupported: 'fonte não embutida', baseName };
    if (ffInfo.legacy) return { unsupported: 'Type1 legado (FontFile)', baseName };
    const prog = ffInfo.program;

    // Encoding: base + Differences
    let baseEnc = 'WinAnsi'; // padrão de fato nos PDFs de escritório
    const diffs = new Map();
    const encVal = res(font.lookup(PDFName.of('Encoding')));
    if (encVal) {
      const s = encVal.toString?.() ?? '';
      if (s === '/WinAnsiEncoding') baseEnc = 'WinAnsi';
      else if (s === '/MacRomanEncoding') baseEnc = 'MacRoman';
      else if (s === '/StandardEncoding') baseEnc = 'Standard';
      else if (encVal.lookup) {
        const be = encVal.lookup(PDFName.of('BaseEncoding'))?.toString?.();
        if (be === '/MacRomanEncoding') baseEnc = 'MacRoman';
        else if (be === '/StandardEncoding') baseEnc = 'Standard';
        const dArr = res(encVal.lookup(PDFName.of('Differences')));
        if (dArr?.size) {
          let code = 0;
          for (let i = 0; i < dArr.size(); i++) {
            const it = res(dArr.get(i));
            const n = it?.asNumber?.();
            if (n != null && it?.constructor?.name !== 'PDFName') code = n;
            else {
              const nm = it?.toString?.().slice(1);
              if (nm) diffs.set(code++, nm);
            }
          }
        }
      }
    }

    // code → GID
    const codeToGid = (code) => {
      const name = diffs.get(code);
      if (prog.kind === 'cff' && !prog.cmap) {
        if (name) {
          const sid = NAME_TO_SID.get(name);
          if (sid != null) { const g = prog.cidToGid.get(sid); if (g != null) return g; }
          // nome custom: procura no string INDEX via charset
          for (const [sid2, g] of prog.cidToGid) {
            if (sid2 >= CFF_STD_STRINGS_COUNT && prog.sidName(sid2) === name) return g;
          }
          const uni = glyphNameToUnicode(name);
          if (uni && prog.encMap) { /* sem cmap não há rota unicode */ }
          return 0;
        }
        if (prog.encMap) return prog.encMap.get(code) ?? 0;
        const sid = STD_ENC_SID[code];
        return sid ? (prog.cidToGid.get(sid) ?? 0) : 0;
      }
      // TrueType (ou OTF com cmap)
      const cmap = prog.cmap;
      if (!cmap) return 0;
      if (name) {
        const uni = glyphNameToUnicode(name);
        if (uni && cmap.map.has(uni)) return cmap.map.get(uni);
        return 0;
      }
      if (cmap.symbolic) return cmap.map.get(0xF000 + code) ?? cmap.map.get(code) ?? 0;
      const uni = baseEnc === 'WinAnsi' ? winAnsiToUni(code) : code; // MacRoman≈latin p/ ASCII
      return cmap.map.get(uni) ?? cmap.map.get(code) ?? 0;
    };

    // /Widths
    const firstChar = res(font.lookup(PDFName.of('FirstChar')))?.asNumber?.() ?? 0;
    const widths = [];
    const wArr = res(font.lookup(PDFName.of('Widths')));
    if (wArr?.size) for (let i = 0; i < wArr.size(); i++)
      widths.push(res(wArr.get(i))?.asNumber?.() ?? 0);
    const missingWidth = (() => {
      const d = dict(font.lookup(PDFName.of('FontDescriptor')));
      return d?.lookup ? (res(d.lookup(PDFName.of('MissingWidth')))?.asNumber?.() ?? 500) : 500;
    })();

    return {
      baseName, composite: false, program: prog,
      decode(strBytes) {
        const out = [];
        for (const code of strBytes) {
          const w = widths[code - firstChar];
          out.push({
            gid: codeToGid(code),
            width: (w == null || w === 0) && code !== 32 ? (w ?? missingWidth) : (w ?? missingWidth),
            isSpace: code === 32,
          });
        }
        return out;
      },
    };
  }

  if (sub === '/Type3') return { unsupported: 'fonte Type3', baseName };
  return { unsupported: `Subtype ${sub ?? '?'}`, baseName };
}

// ═══════════════ Máquina de texto + reescrita de content streams ═════════════

function mergeU8(chunks) {
  const len = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(len);
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.length; }
  return out;
}

async function inflateBytes(bytes) {
  for (const fmt of ['deflate', 'deflate-raw']) {
    try {
      const ds = new DecompressionStream(fmt);
      const wr = ds.writable.getWriter();
      wr.write(bytes); wr.close();
      const parts = [];
      for await (const c of ds.readable) parts.push(c);
      return mergeU8(parts);
    } catch { /* próximo formato */ }
  }
  throw new Error('inflate falhou');
}

async function deflateBytes(bytes) {
  const cs = new CompressionStream('deflate');
  const wr = cs.writable.getWriter();
  wr.write(bytes); wr.close();
  const parts = [];
  for await (const c of cs.readable) parts.push(c);
  return mergeU8(parts);
}

const latin1Encode = (str) => {
  const b = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) b[i] = str.charCodeAt(i) & 0xff;
  return b;
};

// string PDF (literal ou hex) → bytes
function pdfStringToBytes(raw) {
  if (raw[0] === '<') {
    const hex = raw.slice(1, -1).replace(/[^0-9A-Fa-f]/g, '');
    const padded = hex.length % 2 ? hex + '0' : hex;
    const out = new Uint8Array(padded.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(padded.substr(i * 2, 2), 16);
    return out;
  }
  // literal (...)
  const out = [];
  for (let i = 1; i < raw.length - 1; i++) {
    const ch = raw[i];
    if (ch !== '\\') { out.push(raw.charCodeAt(i) & 0xff); continue; }
    const n = raw[++i];
    if (n === 'n') out.push(10);
    else if (n === 'r') out.push(13);
    else if (n === 't') out.push(9);
    else if (n === 'b') out.push(8);
    else if (n === 'f') out.push(12);
    else if (n === '(' || n === ')' || n === '\\') out.push(n.charCodeAt(0));
    else if (n >= '0' && n <= '7') {
      let oct = n;
      for (let k = 0; k < 2 && raw[i + 1] >= '0' && raw[i + 1] <= '7'; k++) oct += raw[++i];
      out.push(parseInt(oct, 8) & 0xff);
    } else if (n === '\n') { /* continuação de linha */ }
    else out.push(n.charCodeAt(0) & 0xff);
  }
  return new Uint8Array(out);
}

// matrizes afins [a b c d e f]: aplica m1 DEPOIS m2 (p × m1 × m2)
const matMul = (m1, m2) => [
  m1[0] * m2[0] + m1[1] * m2[2],
  m1[0] * m2[1] + m1[1] * m2[3],
  m1[2] * m2[0] + m1[3] * m2[2],
  m1[2] * m2[1] + m1[3] * m2[3],
  m1[4] * m2[0] + m1[5] * m2[2] + m2[4],
  m1[4] * m2[1] + m1[5] * m2[3] + m2[5],
];

const fm6 = v => {
  const s = v.toFixed(6);
  return s.replace(/\.?0+$/, '') || '0';
};
const fmG = v => Math.round(v * 100) / 100; // coords de glifo

// tokenizador enxuto (mesma família do vectorCMYK, com BI/ID/EI verbatim)
function* tcTokens(text) {
  const WS2 = new Set([' ', '\t', '\r', '\n', '\f', '\0']);
  const DL2 = new Set(['(', ')', '<', '>', '[', ']', '{', '}', '/', '%']);
  let i = 0;
  const n = text.length;
  while (i < n) {
    const ch = text[i];
    if (WS2.has(ch)) { i++; continue; }
    if (ch === '%') { while (i < n && text[i] !== '\n' && text[i] !== '\r') i++; continue; }
    if (ch === '(') {
      let d = 1, s = i++;
      while (i < n && d > 0) {
        if (text[i] === '\\') { i += 2; continue; }
        if (text[i] === '(') d++; else if (text[i] === ')') d--;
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
        if (text[i] === '<' && text[i + 1] === '<') { d++; i += 2; }
        else if (text[i] === '>' && text[i + 1] === '>') { d--; i += 2; }
        else i++;
      }
      yield { raw: text.slice(s, i), kind: 'dict' }; continue;
    }
    if (ch === '[') {
      // array com strings — preserva conteúdo, tokens internos são reprocessados no TJ
      let d = 1, s = i++;
      while (i < n && d > 0) {
        if (text[i] === '(') {
          let sd = 1; i++;
          while (i < n && sd > 0) {
            if (text[i] === '\\') { i += 2; continue; }
            if (text[i] === '(') sd++; else if (text[i] === ')') sd--;
            i++;
          }
          continue;
        }
        if (text[i] === '[') d++; else if (text[i] === ']') d--;
        i++;
      }
      yield { raw: text.slice(s, i), kind: 'arr' }; continue;
    }
    if (ch === '/') {
      let s = i++;
      while (i < n && !WS2.has(text[i]) && !DL2.has(text[i])) i++;
      yield { raw: text.slice(s, i), kind: 'name' }; continue;
    }
    let s = i;
    while (i < n && !WS2.has(text[i]) && !DL2.has(text[i])) i++;
    if (i === s) { i++; continue; }
    const raw = text.slice(s, i);
    if (raw === 'BI') {
      const idIdx = text.indexOf('ID', i);
      if (idIdx > 0) {
        let e = idIdx + 3;
        while (e < n - 1 && !(text[e] === 'E' && text[e + 1] === 'I' && WS2.has(text[e - 1]))) e++;
        yield { raw: text.slice(s, e + 2), kind: 'inline-image' };
        i = e + 2; continue;
      }
    }
    const v = parseFloat(raw);
    const isNum = !isNaN(v) && /^[-+]?(\d+\.?\d*|\.\d+)$/.test(raw);
    yield isNum ? { raw, num: v, kind: 'num' } : { raw, kind: 'op' };
  }
}

// glifo → { str, bbox } de caminho PDF (cacheado), em unidades de glifo
function glyphPathString(font, gid, cache) {
  let entry = cache.get(gid);
  if (entry !== undefined) return entry;
  const ops = font.program.pathFor(gid);
  if (!ops.length) { cache.set(gid, null); return null; }
  const parts = [];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const op of ops) {
    if (op[0] === 'h') { parts.push('h'); continue; }
    const nums = op.slice(1).map(fmG);
    for (let i = 0; i < nums.length; i += 2) {
      if (nums[i] < x0) x0 = nums[i];
      if (nums[i] > x1) x1 = nums[i];
      if (nums[i+1] < y0) y0 = nums[i+1];
      if (nums[i+1] > y1) y1 = nums[i+1];
    }
    parts.push(nums.join(' ') + ' ' + op[0]);
  }
  entry = { str: parts.join(' '), bbox: [x0, y0, x1, y1] };
  cache.set(gid, entry);
  return entry;
}

const PAINT_BY_TR = { 0: 'f', 1: 'S', 2: 'B', 3: null };

// Reescreve UM content stream. Retorna null se nada mudou.
// getGlyphXObj(font, gid, paint) → nome do Form XObject (definido 1×, /Nome Do)
function rewriteTextStream(text, fonts, report, getGlyphXObj) {
  const out = [];
  let args = [];
  let changed = false;
  let leftText = false; // sobrou texto não convertido neste stream?

  // estado de texto + linewidth (p/ modos de contorno)
  let Tf = null, Tfs = 0, Tc = 0, Tw = 0, Th = 1, Ts = 0, TL = 0, Tr = 0;
  let lw = 1.0;
  let Tm = [1, 0, 0, 1, 0, 0], Tlm = Tm;
  const gsStack = [];

  const flush = () => { for (const a of args) out.push(a.raw); args = []; };
  const keepOp = (op) => { flush(); out.push(op); };

  const emitGlyphRun = (strBytes) => {
    const font = fonts.get(Tf);
    const glyphs = font.decode(strBytes);
    const upm = font.program.unitsPerEm || 1000;
    const fmx = font.program.kind === 'cff' ? font.program.fontMatrix : [1 / upm, 0, 0, 1 / upm, 0, 0];
    const paint = PAINT_BY_TR[Tr];

    for (const g of glyphs) {
      if (paint !== null && g.gid > 0) {
        const name = getGlyphXObj(font, g.gid, paint);
        if (name) {
          // glyph → texto: fontMatrix × [Tfs*Th 0 0 Tfs 0 Ts] × Tm
          const P = matMul(fmx, [Tfs * Th, 0, 0, Tfs, 0, Ts]);
          const M = matMul(P, Tm);
          out.push('q', M.map(fm6).join(' '), 'cm');
          if (paint !== 'f') {
            // contorno: compensa a escala do cm p/ manter a espessura atual
            const scale = Math.sqrt(Math.abs(M[0] * M[3] - M[1] * M[2])) || 1;
            out.push(fm6(lw / scale), 'w');
          }
          out.push('/' + name, 'Do', 'Q');
          report.glyphsConverted++;
        }
      }
      const adv = ((g.width ?? 0) / 1000 * Tfs + Tc + (g.isSpace ? Tw : 0)) * Th;
      Tm = matMul([1, 0, 0, 1, adv, 0], Tm);
    }
    changed = true;
  };

  const showString = (raw) => emitGlyphRun(pdfStringToBytes(raw));

  const canConvert = () => Tf !== null && fonts.get(Tf) && !fonts.get(Tf).unsupported &&
    PAINT_BY_TR[Tr] !== undefined;

  // Um run só é conversível se a fonte RESOLVE todos os glifos desenháveis
  // (gid > 0). Se algum não resolver, NÃO convertemos esse trecho — mantemos o
  // texto original (senão o texto sumiria). Espaços (gid 0 legítimo) não contam;
  // texto invisível (Tr 3) não desenha, então é sempre "ok".
  const runResolvable = (raw) => {
    const font = fonts.get(Tf);
    if (!font || font.unsupported) return false;
    if (PAINT_BY_TR[Tr] === null) return true;
    try {
      const glyphs = font.decode(pdfStringToBytes(raw));
      if (!glyphs.length) return false;
      for (const g of glyphs) if (!g.isSpace && g.gid <= 0) return false;
      return true;
    } catch { return false; }   // fonte malformada → mantém o texto original (nunca apaga)
  };
  // Avança o Tm SEM desenhar (mantém a sincronia quando um run não é convertido).
  const advanceTm = (raw) => {
    const font = fonts.get(Tf);
    try {
      for (const g of (font?.decode?.(pdfStringToBytes(raw)) ?? [])) {
        const adv = ((g.width ?? 0) / 1000 * Tfs + Tc + (g.isSpace ? Tw : 0)) * Th;
        Tm = matMul([1, 0, 0, 1, adv, 0], Tm);
      }
    } catch { /* posicionamento aproximado; o viewer usa o operador original */ }
  };

  for (const tok of tcTokens(text)) {
    if (tok.kind === 'inline-image') { flush(); out.push(tok.raw); continue; }
    if (tok.kind !== 'op') { args.push(tok); continue; }
    const op = tok.raw;
    const nums = args.filter(a => a.num !== undefined).map(a => a.num);

    switch (op) {
      case 'q': gsStack.push({ Tf, Tfs, Tc, Tw, Th, Ts, TL, Tr, lw }); keepOp(op); continue;
      case 'Q': if (gsStack.length) ({ Tf, Tfs, Tc, Tw, Th, Ts, TL, Tr, lw } = gsStack.pop()); keepOp(op); continue;
      case 'w': lw = nums[nums.length - 1] ?? lw; keepOp(op); continue;
      case 'BT': Tm = [1, 0, 0, 1, 0, 0]; Tlm = Tm; keepOp(op); continue;
      case 'ET': keepOp(op); continue;
      case 'Tf': {
        const nameTok = args.find(a => a.kind === 'name');
        Tf = nameTok ? nameTok.raw.slice(1) : null;
        Tfs = nums[nums.length - 1] ?? 0;
        keepOp(op); continue;
      }
      case 'Tc': Tc = nums[0] ?? 0; keepOp(op); continue;
      case 'Tw': Tw = nums[0] ?? 0; keepOp(op); continue;
      case 'Tz': Th = (nums[0] ?? 100) / 100; keepOp(op); continue;
      case 'TL': TL = nums[0] ?? 0; keepOp(op); continue;
      case 'Ts': Ts = nums[0] ?? 0; keepOp(op); continue;
      case 'Tr': Tr = nums[0] ?? 0; keepOp(op); continue;
      case 'Td': Tlm = matMul([1, 0, 0, 1, nums[0] ?? 0, nums[1] ?? 0], Tlm); Tm = Tlm; keepOp(op); continue;
      case 'TD': TL = -(nums[1] ?? 0); Tlm = matMul([1, 0, 0, 1, nums[0] ?? 0, nums[1] ?? 0], Tlm); Tm = Tlm; keepOp(op); continue;
      case 'Tm': Tlm = [nums[0], nums[1], nums[2], nums[3], nums[4], nums[5]]; Tm = Tlm; keepOp(op); continue;
      case 'T*': Tlm = matMul([1, 0, 0, 1, 0, -TL], Tlm); Tm = Tlm; keepOp(op); continue;

      case 'Tj': case "'": case '"': {
        if (op === "'" || op === '"') { Tlm = matMul([1, 0, 0, 1, 0, -TL], Tlm); Tm = Tlm; }
        if (op === '"' && nums.length >= 2) { Tw = nums[0]; Tc = nums[1]; }
        const strTok = args.find(a => a.kind === 'str');
        if (strTok && canConvert() && runResolvable(strTok.raw)) {
          // preserva ops de posicionamento implícitos já aplicados acima
          if (op === "'") out.push('T*');
          if (op === '"') out.push(fm6(Tw), fm6(Tc), 'Tw', 'Tc', 'T*'); // decomposto
          showString(strTok.raw);
          args = [];
          continue;
        }
        // Não convertido → MANTÉM o texto original (avança o Tm interno p/ sincronia).
        if (strTok) advanceTm(strTok.raw);
        leftText = true; keepOp(op); continue;
      }
      case 'TJ': {
        const arrTok = args.find(a => a.kind === 'arr');
        const inner = arrTok ? arrTok.raw.slice(1, -1) : '';
        let allOk = !!arrTok && canConvert();
        if (allOk) {
          for (const t of tcTokens(inner)) {
            if (t.kind === 'str' && !runResolvable(t.raw)) { allOk = false; break; }
          }
        }
        if (allOk) {
          for (const t of tcTokens(inner)) {
            if (t.kind === 'str') showString(t.raw);
            else if (t.num !== undefined) {
              const adv = (-t.num / 1000) * Tfs * Th;
              Tm = matMul([1, 0, 0, 1, adv, 0], Tm);
            }
          }
          args = [];
          changed = true;
          continue;
        }
        // Não convertido → MANTÉM o TJ original (avança o Tm interno p/ sincronia).
        if (arrTok) for (const t of tcTokens(inner)) {
          if (t.kind === 'str') advanceTm(t.raw);
          else if (t.num !== undefined) { const adv = (-t.num / 1000) * Tfs * Th; Tm = matMul([1, 0, 0, 1, adv, 0], Tm); }
        }
        leftText = true; keepOp(op); continue;
      }
      default: keepOp(op); continue;
    }
  }
  flush();

  return { text: changed ? out.join(' ') : null, leftText };
}

// ═══════════════════════════════ API pública ════════════════════════════════

/**
 * Converte texto → curvas vetoriais em todo o documento.
 * @param {Uint8Array} pdfBytes
 * @param {(msg:string)=>void} [onStatus]
 * @returns {Promise<{ bytes: Uint8Array, report: object }>}
 */
export async function convertTextToCurves(pdfBytes, onStatus) {
  const { PDFDocument, PDFName } = window.PDFLib;
  const status = msg => { try { onStatus?.(msg); } catch { /* opcional */ } };
  status('Analisando fontes do PDF…');

  const report = {
    glyphsConverted: 0, pagesTouched: 0,
    fontsConverted: [], fontsUnsupported: [],
    textLeft: false, streamsSkipped: 0,
  };

  const doc = await PDFDocument.load(pdfBytes, {
    ignoreEncryption: true, throwOnInvalidObject: false,
  });
  const ctx = doc.context;
  const res = v => { try { return ctx.lookup(v) ?? v; } catch { return v; } };
  const fontCache = new Map(); // ref str → font obj (compartilha glifos entre páginas)

  const loadFontsFor = async (resourcesDict) => {
    const fonts = new Map(); // nome local → font
    const fDict = res(resourcesDict?.lookup?.(PDFName.of('Font')));
    if (fDict && typeof fDict.entries === 'function') {
      for (const [k, ref] of fDict.entries()) {
        const key = ref?.toString?.() ?? String(ref);
        let font = fontCache.get(key);
        if (!font) {
          try { font = await loadPdfFont(ref, ctx, PDFName); }
          catch (e) { font = { unsupported: e?.message ?? 'erro ao ler fonte' }; }
          if (!font.unsupported) { font._cache = new Map(); font._xo = new Map(); }
          fontCache.set(key, font);
          const label = `${font.baseName ?? '?'}`;
          if (font.unsupported) report.fontsUnsupported.push(`${label} — ${font.unsupported}`);
          else report.fontsConverted.push(label);
        }
        fonts.set(k.toString().slice(1), font);
      }
    }
    return fonts;
  };

  const decodeContent = async (streamObj) => {
    const f = streamObj.dict?.get?.(PDFName.of('Filter'))?.toString?.() ?? '';
    if (f.includes('FlateDecode'))
      return new TextDecoder('latin1').decode(await inflateBytes(streamObj.contents));
    if (!f || f === 'null') return new TextDecoder('latin1').decode(streamObj.contents);
    return null;
  };

  const writeContent = async (streamObj, text) => {
    const data = await deflateBytes(latin1Encode(text));
    streamObj.contents = data;
    streamObj.dict.set(PDFName.of('Filter'), PDFName.of('FlateDecode'));
    try { streamObj.dict.set(PDFName.of('Length'), ctx.obj(data.length)); } catch { /* recalcula */ }
  };

  const visitedForms = new Set();

  // NÃO removemos /Font após converter (nem de páginas nem de forms). O ganho era
  // só cosmético (preflight mostrar "sem texto"), mas remover entradas de fonte
  // deixava referências PENDURADAS — sobretudo por fontes Type3, cujos CharProcs
  // referenciam outras fontes (/F7 etc.) que não varremos — e isso quebrava o
  // arquivo no Acrobat/PitStop ("fonte não encontrada"). Manter o /Font intacto é
  // inofensivo (fonte não usada é válida) e o texto convertido vira path do mesmo
  // jeito. Fontes não suportadas seguem preservadas como texto, com sua fonte.

  // ── Form XObjects de glifo: cada desenho é definido UMA vez no documento
  // e referenciado por /PFcN Do — essencial p/ arquivos pesados (texto denso).
  let xoCounter = 0;
  const makeGlyphXObj = (font, gid, paint) => {
    const key = gid + ':' + paint;
    let entry = font._xo.get(key);
    if (entry !== undefined) return entry; // {name, ref} ou null
    const pe = glyphPathString(font, gid, font._cache);
    if (!pe) { font._xo.set(key, null); return null; }
    const content = latin1Encode(pe.str + ' ' + paint);
    // BBox só CLIPA (não escala): folga de 25% do em protege antialiasing
    // e contornos grossos sem nenhum efeito visual.
    const pad = Math.max(64, (font.program.unitsPerEm || 1000) * 0.25);
    const stream = ctx.stream(content, {
      Type: 'XObject', Subtype: 'Form',
      BBox: [pe.bbox[0] - pad, pe.bbox[1] - pad, pe.bbox[2] + pad, pe.bbox[3] + pad],
      Length: content.length,
    });
    entry = { name: 'PFc' + (xoCounter++), ref: ctx.register(stream) };
    font._xo.set(key, entry);
    return entry;
  };

  const processNode = async (contentRefs, resourcesDict) => {
    const startGlyphs = report.glyphsConverted;
    const fonts = await loadFontsFor(resourcesDict);
    let leftAny = false;
    const usedXObjs = new Map(); // name → ref (a injetar nos resources deste nó)

    const getGlyphXObj = (font, gid, paint) => {
      const e = makeGlyphXObj(font, gid, paint);
      if (!e) return null;
      usedXObjs.set(e.name, e.ref);
      return e.name;
    };

    // concatena streams (operadores podem cruzar fronteiras)
    const decoded = [];
    for (const ref of contentRefs) {
      const s = res(ref);
      if (!s?.contents) { report.streamsSkipped++; return { leftAny: true }; }
      const t = await decodeContent(s);
      if (t === null) { report.streamsSkipped++; return { leftAny: true }; }
      decoded.push({ s, t });
    }
    if (decoded.length) {
      const full = decoded.map(d => d.t).join('\n');
      const { text: rewritten, leftText } = rewriteTextStream(full, fonts, report, getGlyphXObj);
      leftAny = leftAny || leftText;
      if (rewritten !== null) {
        await writeContent(decoded[0].s, rewritten);
        for (let k = 1; k < decoded.length; k++) await writeContent(decoded[k].s, ' ');
      }
    }

    // injeta os XObjects de glifo usados nos /Resources deste nó
    if (usedXObjs.size && resourcesDict?.set) {
      let xoDict = res(resourcesDict.lookup?.(PDFName.of('XObject')));
      if (!xoDict || typeof xoDict.set !== 'function') {
        xoDict = ctx.obj({});
        resourcesDict.set(PDFName.of('XObject'), xoDict);
      }
      for (const [name, ref] of usedXObjs) xoDict.set(PDFName.of(name), ref);
    }

    // Form XObjects (texto dentro de formulários)
    const xDict = res(resourcesDict?.lookup?.(PDFName.of('XObject')));
    if (xDict && typeof xDict.entries === 'function') {
      for (const [, ref] of xDict.entries()) {
        const key = ref?.toString?.() ?? String(ref);
        if (visitedForms.has(key)) continue;
        visitedForms.add(key);
        const xo = res(ref);
        const dct = xo?.dict ?? xo;
        if (dct?.lookup?.(PDFName.of('Subtype'))?.toString?.() !== '/Form' || !xo?.contents) continue;
        const fRes = res(dct.lookup(PDFName.of('Resources'))) ?? resourcesDict;
        const sub = await processNode([ref], fRes);
        leftAny = leftAny || sub.leftAny;
      }
    }
    return { leftAny, convertedHere: report.glyphsConverted - startGlyphs };
  };

  const pageCount = doc.getPageCount();
  for (let pi = 0; pi < pageCount; pi++) {
    status(`Convertendo texto em curvas — página ${pi + 1}/${pageCount}…`);
    const page = doc.getPage(pi);
    const resources = page.node.Resources?.() ?? null;
    const cVal = page.node.get(PDFName.of('Contents'));
    if (!cVal) continue;
    const refs = typeof cVal.size === 'function'
      ? Array.from({ length: cVal.size() }, (_, k) => cVal.get(k)) : [cVal];
    const { leftAny, convertedHere } = await processNode(refs, resources);
    report.pagesTouched++;
    // report.textLeft sinaliza que sobrou texto (fonte não suportada, ou 0 glifos
    // convertidos porque o mapeamento falhou) → o texto renderiza com a fonte
    // original, nunca some. NÃO removemos /Font em nenhum caso (ver nota acima):
    // o texto convertido já virou path e remover fontes deixava refs penduradas.
    if (leftAny || convertedHere === 0) report.textLeft = true;
    // respiro p/ UI em arquivos pesados
    await new Promise(r => setTimeout(r, 0));
  }

  status('Salvando PDF em curvas…');
  const bytes = await doc.save({ useObjectStreams: false });
  status('');
  return { bytes, report };
}

/** Resumo humano do relatório de curvas. */
export function curvesReportSummary(report) {
  const parts = [`${report.glyphsConverted} glifo(s) convertidos em curvas`];
  if (report.fontsConverted.length)
    parts.push(`fontes: ${[...new Set(report.fontsConverted)].join(', ')}`);
  if (report.fontsUnsupported.length)
    parts.push(`NÃO convertidas (texto preservado): ${[...new Set(report.fontsUnsupported)].join('; ')}`);
  if (report.streamsSkipped) parts.push(`${report.streamsSkipped} stream(s) pulados`);
  return parts.join(' · ');
}
