/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Remove marcas de corte em cor spot "Registration" do PDF.
//
// A cor /Registration é um Separation spot color definido exclusivamente para
// marcas de impressão (não deve aparecer em arte). Esta função localiza todas
// as definições /Registration nos recursos de página e substitui a função de
// tinte por uma constante branca — os elementos ficam invisíveis sem alterar
// nenhum outro conteúdo do arquivo.
//
// Compatível com ObjStm (PDF 1.5+) via ctx.enumerateIndirectObjects().

/**
 * Verifica se o PDF contém cor spot "Registration" em seus recursos.
 * @param {Uint8Array} pdfBytes
 * @returns {Promise<boolean>}
 */
export async function hasRegistrationSpotColor(pdfBytes) {
  const { PDFDocument, PDFName } = window.PDFLib;
  try {
    const doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
    const ctx = doc.context;

    const getDict = obj => {
      if (!obj) return null;
      if (typeof obj.lookup === 'function') return obj;
      if (obj.dict && typeof obj.dict.lookup === 'function') return obj.dict;
      return null;
    };
    const res = val => {
      if (!val || !ctx) return val ?? null;
      try { return ctx.lookup(val) ?? val; } catch { return val; }
    };

    const checkArray = arr => {
      if (!arr || typeof arr.get !== 'function') return false;
      const type = arr.get(0)?.toString?.() ?? '';
      const name = res(arr.get(1))?.toString?.() ?? '';
      return type === '/Separation' && name === '/Registration';
    };

    // Scan todos os objetos indiretos (cobre ObjStm)
    for (const [, obj] of ctx.enumerateIndirectObjects()) {
      try {
        if (typeof obj.get === 'function') {
          // Poderia ser um array de colorspace
          if (checkArray(obj)) return true;
        }
        const dict = getDict(obj);
        if (!dict) continue;
        const csRef = dict.lookup(PDFName.of('ColorSpace'));
        if (!csRef) continue;
        const csDict = getDict(res(csRef));
        if (!csDict || typeof csDict.entries !== 'function') continue;
        for (const [, v] of csDict.entries()) {
          const arr = res(v);
          if (typeof arr?.get === 'function' && checkArray(arr)) return true;
        }
      } catch {}
    }

    // Fallback: bytes brutos (rápido, para detectar sem parsear)
    try {
      const raw = new TextDecoder('latin-1').decode(pdfBytes.slice(0, Math.min(pdfBytes.length, 10 * 1024 * 1024)));
      if (/\/Registration\b/.test(raw)) return true;
    } catch {}

    return false;
  } catch { return false; }
}

/**
 * Remove marcas de corte em cor spot Registration substituindo sua função de
 * tinte por uma que sempre retorna branco (torna a cor invisível).
 *
 * @param {Uint8Array} pdfBytes
 * @returns {Promise<Uint8Array>} PDF limpo, sem marcas Registration
 */
export async function stripRegistrationMarks(pdfBytes) {
  const { PDFDocument, PDFName, PDFNumber } = window.PDFLib;

  const doc  = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const ctx  = doc.context;
  let found  = 0;

  const res = val => {
    if (!val || !ctx) return val ?? null;
    try { return ctx.lookup(val) ?? val; } catch { return val; }
  };
  const getDict = obj => {
    if (!obj) return null;
    if (typeof obj.lookup === 'function') return obj;
    if (obj.dict && typeof obj.dict.lookup === 'function') return obj.dict;
    return null;
  };

  // Função de tinte "sempre branco": Type 2 / exponencial constante.
  // DeviceCMYK alternativo com C0=C1=[0,0,0,0] → tinta zero em qualquer tinte.
  const makeWhiteFunc = () => ctx.obj({
    FunctionType: 2,
    Domain: [PDFNumber.of(0), PDFNumber.of(1)],
    C0: [PDFNumber.of(0), PDFNumber.of(0), PDFNumber.of(0), PDFNumber.of(0)],
    C1: [PDFNumber.of(0), PDFNumber.of(0), PDFNumber.of(0), PDFNumber.of(0)],
    N: PDFNumber.of(1),
  });

  const neutralizeArray = arr => {
    if (!arr || typeof arr.get !== 'function') return;
    try {
      const type = arr.get(0)?.toString?.() ?? '';
      const name = res(arr.get(1))?.toString?.() ?? '';
      if (type !== '/Separation' || name !== '/Registration') return;
      // Garantir colorspace alternativo = DeviceCMYK e função zero
      arr.set(2, PDFName.of('DeviceCMYK'));
      arr.set(3, ctx.register(makeWhiteFunc()));
      found++;
    } catch {}
  };

  // Varrer todos os objetos indiretos para encontrar arrays de colorspace Registration
  for (const [, obj] of ctx.enumerateIndirectObjects()) {
    try {
      if (typeof obj.get === 'function') neutralizeArray(obj);

      const dict = getDict(obj);
      if (!dict) continue;

      const csRef = dict.lookup(PDFName.of('ColorSpace'));
      if (!csRef) continue;
      const csDict = getDict(res(csRef));
      if (!csDict || typeof csDict.entries !== 'function') continue;

      for (const [, v] of csDict.entries()) {
        neutralizeArray(res(v) ?? v);
      }
    } catch {}
  }

  console.log(`[PDFall stripMarks] ${found} colorspace(s) Registration neutralizado(s)`);
  return doc.save();
}
