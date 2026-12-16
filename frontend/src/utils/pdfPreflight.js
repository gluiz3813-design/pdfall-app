/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Preflight somente leitura: detecta espaço de cor e status das fontes.
// Não modifica nada — apenas inspeciona o PDF e retorna observações.

export async function pdfPreflight(pdfBytes) {
  const { PDFDocument, PDFName } = window.PDFLib;

  let hasRGB = false, hasCMYK = false, hasGray = false, hasICC = false;
  let embeddedFonts = 0, notEmbeddedFonts = 0;
  let hasRegistration = false;
  let rgbImages = 0;   // imagens raster RGB (o CMYK vetorial NÃO as converte)

  // ctx declarado aqui para as closures capturarem por referência
  let ctx = null;

  // Resolve PDFRef ou retorna objeto como está
  const res = (val) => {
    if (!val || !ctx) return val ?? null;
    try { return ctx.lookup(val) ?? val; } catch { return val; }
  };

  // Extrai PDFDict de PDFDict ou PDFRawStream
  const getDict = (obj) => {
    if (!obj) return null;
    if (typeof obj.lookup === 'function') return obj;            // PDFDict
    if (obj.dict && typeof obj.dict.lookup === 'function') return obj.dict; // PDFRawStream
    return null;
  };

  // Analisa um espaço de cor (PDFName ou PDFArray)
  const checkCS = (cs) => {
    if (!cs) return;
    const s = cs.toString?.() ?? '';
    if (s === '/DeviceRGB'  || s === '/CalRGB')  { hasRGB  = true; return; }
    if (s === '/DeviceCMYK')                     { hasCMYK = true; return; }
    if (s === '/DeviceGray' || s === '/CalGray') { hasGray = true; return; }
    // PDFArray: [/ICCBased streamRef] | [/CalRGB dict] | ...
    if (typeof cs.get === 'function') {
      const f = cs.get(0)?.toString?.() ?? '';
      if      (f === '/ICCBased')                        hasICC  = true;
      else if (f === '/DeviceRGB' || f === '/CalRGB')    hasRGB  = true;
      else if (f === '/DeviceCMYK')                      hasCMYK = true;
      else if (f === '/DeviceGray' || f === '/CalGray')  hasGray = true;
    }
  };

  // Espaço de cor é RGB? (nome, CalRGB, ICCBased N=3, ou Indexed com base RGB)
  const csIsRGB = (cs) => {
    try {
      const s = cs?.toString?.();
      if (s === '/DeviceRGB' || s === '/CalRGB') return true;
      if (cs && typeof cs.get === 'function') {
        const head = cs.get(0)?.toString?.();
        if (head === '/CalRGB') return true;
        if (head === '/ICCBased') {
          const n = getDict(res(cs.get(1)))?.lookup?.(PDFName.of('N'))?.asNumber?.();
          return n === 3;
        }
        if (head === '/Indexed') return csIsRGB(res(cs.get(1)));
      }
    } catch { /* */ }
    return false;
  };

  // Analisa FontDescriptor para saber se a fonte está embutida
  const seenFonts = new Set();

  const checkDescriptor = (fontDict) => {
    try {
      const fd = getDict(res(fontDict.lookup(PDFName.of('FontDescriptor'))));
      if (!fd) { notEmbeddedFonts++; return; }
      const hasFile =
        fd.lookup(PDFName.of('FontFile'))  != null ||
        fd.lookup(PDFName.of('FontFile2')) != null ||
        fd.lookup(PDFName.of('FontFile3')) != null;
      if (hasFile) embeddedFonts++; else notEmbeddedFonts++;
    } catch { notEmbeddedFonts++; }
  };

  const checkFont = (ref) => {
    const key = ref?.toString?.() ?? String(ref);
    if (seenFonts.has(key)) return;
    seenFonts.add(key);
    try {
      const font = getDict(res(ref));
      if (!font) return;
      const sub = font.lookup(PDFName.of('Subtype'))?.toString?.();
      if (sub === '/Type3') return; // já é path nativo
      if (sub === '/Type0') {
        // Fonte composta (Unicode/CJK): verificar a CIDFont filha
        const descArr = res(font.lookup(PDFName.of('DescendantFonts')));
        // duck-typing: não usar instanceof para evitar TypeError se não exportado
        if (descArr && typeof descArr.get === 'function') {
          const cid = getDict(res(descArr.get(0)));
          if (cid) checkDescriptor(cid);
        }
        return;
      }
      checkDescriptor(font);
    } catch {}
  };

  // ── Scan principal via pdf-lib ────────────────────────────────────────────
  try {
    const doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
    ctx = doc.context;

    // 1. Varrer TODOS os objetos indiretos — funciona mesmo com ObjStm (PDF 1.5+)
    //    onde os dicts ficam comprimidos e a busca em bytes brutos falha.
    for (const [, obj] of ctx.enumerateIndirectObjects()) {
      try {
        const dict = getDict(obj);
        if (!dict) continue;
        const sub = dict.lookup(PDFName.of('Subtype'))?.toString?.();
        // Imagem: lê o ColorSpace direto do dict do XObject
        if (sub === '/Image') {
          const cs = dict.lookup(PDFName.of('ColorSpace'));
          if (cs) {
            const rcs = res(cs) ?? cs;
            checkCS(rcs);
            if (csIsRGB(rcs)) rgbImages++;
          }
        }
        // Colorspace Registration (marca de corte spot)
        const csRef = dict.lookup(PDFName.of('ColorSpace'));
        if (csRef) {
          const csDict = getDict(res(csRef));
          if (csDict && typeof csDict.entries === 'function') {
            for (const [, v] of csDict.entries()) {
              const arr = res(v);
              if (arr && typeof arr.get === 'function') {
                const t = arr.get(0)?.toString?.() ?? '';
                const n = res(arr.get(1))?.toString?.() ?? '';
                if (t === '/Separation' && n === '/Registration') hasRegistration = true;
              }
            }
          }
        }
      } catch {}
    }

    // 2. Por página: espaços de cor nomeados + fontes. RECURSIVO: entra nos Form
    // XObjects — imposição/step&repeat/booklet aninham o conteúdo (e as fontes)
    // lá dentro; sem recursar, o preflight dizia "sem texto" após impor.
    const visitedXo = new Set();
    const scanResources = (resources) => {
      const rd = getDict(res(resources));
      if (!rd || typeof rd.lookup !== 'function') return;
      try {
        const csDict = getDict(res(rd.lookup(PDFName.of('ColorSpace'))));
        if (csDict && typeof csDict.entries === 'function')
          for (const [, v] of csDict.entries()) checkCS(res(v) ?? v);

        const fontDict = getDict(res(rd.lookup(PDFName.of('Font'))));
        if (fontDict && typeof fontDict.entries === 'function')
          for (const [, ref] of fontDict.entries()) checkFont(ref);

        const xoDict = getDict(res(rd.lookup(PDFName.of('XObject'))));
        if (xoDict && typeof xoDict.entries === 'function') {
          for (const [, ref] of xoDict.entries()) {
            const key = ref?.toString?.() ?? String(ref);
            if (visitedXo.has(key)) continue;
            visitedXo.add(key);
            const xo = res(ref);
            const dct = xo?.dict ?? xo;
            if (dct?.lookup?.(PDFName.of('Subtype'))?.toString?.() === '/Form')
              scanResources(dct.lookup(PDFName.of('Resources')));
          }
        }
      } catch {}
    };
    for (let i = 0; i < doc.getPageCount(); i++) {
      try { scanResources(doc.getPage(i).node.Resources()); } catch {}
    }
  } catch (e) {
    console.warn('[PDFall preflight] pdf-lib:', e?.message ?? e);
  }

  // 3. Fallback: bytes brutos — funciona para PDFs sem ObjStm (mais antigos)
  //    e para dicts que ficam fora de streams comprimidos.
  try {
    const scanLen = Math.min(pdfBytes.length, 10 * 1024 * 1024);
    const raw = new TextDecoder('latin-1').decode(pdfBytes.slice(0, scanLen));
    if (/\/DeviceRGB\b|\/CalRGB\b/.test(raw))  hasRGB  = true;
    if (/\/DeviceCMYK\b/.test(raw))             hasCMYK = true;
    if (/\/DeviceGray\b|\/CalGray\b/.test(raw)) hasGray = true;
    if (/\/ICCBased\b/.test(raw))               hasICC  = true;
    if (/\/Registration\b/.test(raw))            hasRegistration = true;
  } catch {}

  // ── Sumários ──────────────────────────────────────────────────────────────
  let colorLabel, colorWarn;
  if      (hasCMYK && !hasRGB && !hasICC)   { colorLabel = 'CMYK';              colorWarn = false; }
  else if (hasRGB  && !hasCMYK && !hasICC)  { colorLabel = 'RGB';               colorWarn = true;  }
  else if (hasICC  && !hasRGB  && !hasCMYK) { colorLabel = 'RGB (perfil ICC)';  colorWarn = true;  }
  else if (hasCMYK && (hasRGB || hasICC))   { colorLabel = 'Misto (RGB + CMYK)';colorWarn = true;  }
  else if (hasGray && !hasRGB && !hasCMYK)  { colorLabel = 'Escala de cinza';   colorWarn = false; }
  else                                       { colorLabel = null;                colorWarn = false; }

  const total = embeddedFonts + notEmbeddedFonts;
  let fontLabel, fontWarn;
  if (total === 0) {
    fontLabel = 'sem texto detectado'; fontWarn = false;
  } else if (notEmbeddedFonts === 0) {
    const n = embeddedFonts;
    fontLabel = `${n} fonte${n !== 1 ? 's' : ''} embutida${n !== 1 ? 's' : ''}`;
    fontWarn = false;
  } else if (embeddedFonts === 0) {
    const n = notEmbeddedFonts;
    fontLabel = `${n} fonte${n !== 1 ? 's' : ''} não embutida${n !== 1 ? 's' : ''} ⚠`;
    fontWarn = true;
  } else {
    fontLabel = `${embeddedFonts} embutida${embeddedFonts !== 1 ? 's' : ''} · ${notEmbeddedFonts} não embutida${notEmbeddedFonts !== 1 ? 's' : ''} ⚠`;
    fontWarn = true;
  }

  return { colorLabel, colorWarn, fontLabel, fontWarn, hasRegistration, rgbImages };
}
