/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Modelos salvos ("Meus modelos") — persistência local, sem login, sem
// sincronização. Guardado no localStorage do navegador como um objeto único
// versionado. Só configurações (números/textos) — nunca PDFs ou estado derivado.
//
// Formato em disco (chave 'pdfall-presets:v1'):
//   { version: 1, tools: { [kind]: { [nome]: {config} } } }

const KEY = 'pdfall-presets:v1';
const VERSION = 1;

function readAll() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { version: VERSION, tools: {} };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !parsed.tools) return { version: VERSION, tools: {} };
    return { version: parsed.version ?? VERSION, tools: parsed.tools };
  } catch (e) {
    console.warn('[PDFall presets] leitura falhou:', e?.message ?? e);
    return { version: VERSION, tools: {} };
  }
}

function writeAll(data) {
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
    return true;
  } catch (e) {
    // QuotaExceededError ou armazenamento indisponível (privado/bloqueado)
    console.warn('[PDFall presets] gravação falhou:', e?.message ?? e);
    return false;
  }
}

/** Nomes de modelos salvos de uma ferramenta, em ordem alfabética. */
export function listPresets(kind) {
  const all = readAll();
  return Object.keys(all.tools[kind] ?? {}).sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

/** Configuração salva sob um nome (ou null). */
export function getPreset(kind, name) {
  const all = readAll();
  return all.tools[kind]?.[name] ?? null;
}

/** Salva/atualiza um modelo. Retorna false se o armazenamento recusar. */
export function savePreset(kind, name, config) {
  const clean = (name ?? '').trim();
  if (!clean) return false;
  const all = readAll();
  all.tools[kind] = all.tools[kind] ?? {};
  all.tools[kind][clean] = config;
  return writeAll(all);
}

/** Remove um modelo. */
export function deletePreset(kind, name) {
  const all = readAll();
  if (all.tools[kind]) {
    delete all.tools[kind][name];
    if (Object.keys(all.tools[kind]).length === 0) delete all.tools[kind];
  }
  return writeAll(all);
}

/**
 * Exporta modelos como objeto serializável.
 * @param {string} [kind] se informado, exporta só essa ferramenta; senão, tudo.
 */
export function exportPresets(kind) {
  const all = readAll();
  const tools = kind ? { [kind]: all.tools[kind] ?? {} } : all.tools;
  return { format: 'pdfall-presets', version: VERSION, exportedAt: new Date().toISOString(), tools };
}

/** Conta modelos por ferramenta num payload exportado/importado. */
export function summarize(payload) {
  const tools = payload?.tools ?? {};
  const out = [];
  let total = 0;
  for (const kind of Object.keys(tools)) {
    const n = Object.keys(tools[kind] ?? {}).length;
    if (n > 0) { out.push({ kind, count: n }); total += n; }
  }
  return { perTool: out, total };
}

/** Valida a estrutura de um payload importado. */
export function validateImport(payload) {
  return !!payload && payload.format === 'pdfall-presets' && payload.tools && typeof payload.tools === 'object';
}

/**
 * Mescla um payload importado no armazenamento local.
 * @param {object} payload
 * @param {'rename'|'overwrite'|'skip'} onConflict  o que fazer com nomes já existentes
 * @returns {{ added:number, overwritten:number, renamed:number, skipped:number }}
 */
export function importPresets(payload, onConflict = 'rename') {
  const all = readAll();
  const stat = { added: 0, overwritten: 0, renamed: 0, skipped: 0 };
  const tools = payload.tools ?? {};

  for (const kind of Object.keys(tools)) {
    all.tools[kind] = all.tools[kind] ?? {};
    for (const name of Object.keys(tools[kind] ?? {})) {
      const config = tools[kind][name];
      if (all.tools[kind][name] === undefined) {
        all.tools[kind][name] = config; stat.added++;
      } else if (onConflict === 'overwrite') {
        all.tools[kind][name] = config; stat.overwritten++;
      } else if (onConflict === 'skip') {
        stat.skipped++;
      } else {
        let n = 2, candidate;
        do { candidate = `${name} (${n++})`; } while (all.tools[kind][candidate] !== undefined);
        all.tools[kind][candidate] = config; stat.renamed++;
      }
    }
  }
  writeAll(all);
  return stat;
}
