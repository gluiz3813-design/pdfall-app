/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Armazenamento de automações com PASTAS ANINHADAS (pastas e subpastas).
// Modelo v2:
//   { folders: [{ id, name, parentId }], automations: { name: { steps, folderId, description, origin, updatedAt } } }
// parentId null = pasta raiz. Migração automática do modelo v1 (folderOrder =
// lista de nomes; automation.folder = nome) — vira pastas raiz com id = nome.
const KEY = 'pdfall-automations:v1';

const newId = () => 'f' + Math.random().toString(36).slice(2, 9);

function migrate(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { folders: [], automations: {} };
  }
  const automations = (parsed.automations && typeof parsed.automations === 'object')
    ? { ...parsed.automations } : {};

  // Já é v2 (tem folders[])
  if (Array.isArray(parsed.folders)) {
    const folders = parsed.folders
      .filter(f => f && f.id)
      .map(f => ({ id: f.id, name: f.name ?? f.id, parentId: f.parentId ?? null }));
    const ids = new Set(folders.map(f => f.id));
    for (const k of Object.keys(automations)) {
      const a = automations[k];
      const fid = a.folderId ?? null;
      automations[k] = { ...a, folderId: fid && ids.has(fid) ? fid : null };
    }
    return { folders, automations };
  }

  // v1 → v2: folderOrder (nomes) vira pastas raiz; automation.folder (nome) → folderId
  const names = Array.isArray(parsed.folderOrder) ? parsed.folderOrder : [];
  const folders = names.map(name => ({ id: name, name, parentId: null }));
  const ids = new Set(folders.map(f => f.id));
  for (const k of Object.keys(automations)) {
    const a = { ...automations[k] };
    const folderName = a.folder ?? null;
    a.folderId = folderName && ids.has(folderName) ? folderName : null;
    delete a.folder;
    automations[k] = a;
  }
  return { folders, automations };
}

function readAll() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { folders: [], automations: {} };
    return migrate(JSON.parse(raw));
  } catch { return { folders: [], automations: {} }; }
}

function writeAll(data) {
  try { localStorage.setItem(KEY, JSON.stringify(data)); return true; }
  catch (e) { console.warn('[PDFall automations] gravação falhou:', e?.message); return false; }
}

// ── Automações ────────────────────────────────────────────────────────────────

export function listAutomations() {
  return Object.keys(readAll().automations).sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

export function getAutomation(name) {
  return readAll().automations[name] ?? null;
}

/**
 * @param {string} name
 * @param {Array} steps
 * @param {string|null} [folderId]  pasta (id) — undefined mantém a atual
 * @param {object} [meta]  { description?, origin? } — origin 'private'|'global'
 */
export function saveAutomation(name, steps, folderId, meta = {}) {
  const clean = (name ?? '').trim();
  if (!clean || !Array.isArray(steps)) return false;
  const all = readAll();
  const existing = all.automations[clean] ?? {};
  all.automations[clean] = {
    ...existing,
    steps,
    updatedAt: new Date().toISOString(),
    ...(folderId !== undefined ? { folderId: folderId ?? null } : {}),
    ...(meta.description !== undefined ? { description: meta.description } : {}),
    origin: existing.origin ?? meta.origin ?? 'private',
  };
  return writeAll(all);
}

export function deleteAutomation(name) {
  const all = readAll();
  delete all.automations[name];
  return writeAll(all);
}

export function setAutomationFolder(autoName, folderId) {
  const all = readAll();
  if (!all.automations[autoName]) return false;
  all.automations[autoName] = { ...all.automations[autoName], folderId: folderId ?? null };
  return writeAll(all);
}

// ── Pastas (aninhadas) ──────────────────────────────────────────────────────────

export function listFolders() {
  return readAll().folders;   // lista plana ordenada; a UI deriva a árvore por parentId
}

/** Cria pasta (ou subpasta se parentId != null). Retorna o id criado, ou null. */
export function createFolder(name, parentId = null) {
  const clean = (name ?? '').trim();
  if (!clean) return null;
  const all = readAll();
  const validParent = parentId && all.folders.some(f => f.id === parentId) ? parentId : null;
  const id = newId();
  all.folders.push({ id, name: clean, parentId: validParent });
  return writeAll(all) ? id : null;
}

export function renameFolder(id, newName) {
  const clean = (newName ?? '').trim();
  if (!clean) return false;
  const all = readAll();
  const f = all.folders.find(x => x.id === id);
  if (!f) return false;
  f.name = clean;
  return writeAll(all);
}

/**
 * Exclui uma pasta. Filhas (subpastas) e automações dentro dela SOBEM para a
 * pasta-pai da excluída (não some conteúdo).
 */
export function deleteFolder(id) {
  const all = readAll();
  const f = all.folders.find(x => x.id === id);
  if (!f) return false;
  const parent = f.parentId ?? null;
  all.folders = all.folders
    .filter(x => x.id !== id)
    .map(x => (x.parentId === id ? { ...x, parentId: parent } : x));
  for (const k of Object.keys(all.automations)) {
    if (all.automations[k]?.folderId === id) {
      all.automations[k] = { ...all.automations[k], folderId: parent };
    }
  }
  return writeAll(all);
}

/** true se `nodeId` é descendente de `ancestorId` (evita ciclos ao mover). */
export function isDescendant(folders, nodeId, ancestorId) {
  const byId = new Map(folders.map(f => [f.id, f]));
  let cur = byId.get(nodeId);
  const seen = new Set();
  while (cur && cur.parentId != null && !seen.has(cur.id)) {
    if (cur.parentId === ancestorId) return true;
    seen.add(cur.id);
    cur = byId.get(cur.parentId);
  }
  return false;
}

/** Move uma pasta para dentro de outra (ou raiz). Impede ciclos. */
export function moveFolder(id, newParentId) {
  if (id === newParentId) return false;
  const all = readAll();
  const f = all.folders.find(x => x.id === id);
  if (!f) return false;
  const parent = newParentId ?? null;
  if (parent && !all.folders.some(x => x.id === parent)) return false;
  if (parent && isDescendant(all.folders, parent, id)) return false; // não mover para dentro de si
  f.parentId = parent;
  return writeAll(all);
}

/** Reordena entre IRMÃS (mesmo parentId). dir: -1 sobe, +1 desce. */
export function reorderFolder(id, dir) {
  const all = readAll();
  const f = all.folders.find(x => x.id === id);
  if (!f) return false;
  const key = f.parentId ?? null;
  const sibs = all.folders.filter(x => (x.parentId ?? null) === key);
  const pos = sibs.indexOf(f);
  const target = sibs[pos + dir];
  if (!target) return false;
  const i1 = all.folders.indexOf(f), i2 = all.folders.indexOf(target);
  [all.folders[i1], all.folders[i2]] = [all.folders[i2], all.folders[i1]];
  return writeAll(all);
}

// ── Import / export ────────────────────────────────────────────────────────────

export function exportAutomations() {
  return readAll();   // já em v2 { folders, automations }
}

/**
 * Substitui TODA a árvore local pela recebida. Usado pela SINCRONIZAÇÃO com a
 * nuvem: diferente de importAutomations (que é merge de arquivo e re-gera ids
 * colididos, duplicando pastas), aqui a árvore vinda da conta é a fonte da
 * verdade e os ids são preservados como estão.
 */
export function replaceAllAutomations(data) {
  return writeAll(migrate(data));
}

/**
 * Remove pastas VAZIAS que tenham nome duplicado no mesmo nível (lixo deixado
 * pelo bug de duplicação da sincronização). Mantém sempre a primeira ocorrência
 * e qualquer pasta que tenha automações ou subpastas. Retorna quantas removeu.
 */
export function dedupeEmptyFolders() {
  const all = readAll();
  const usedIds  = new Set(Object.values(all.automations).map(a => a?.folderId).filter(Boolean));
  const hasChild = id => all.folders.some(f => (f.parentId ?? null) === id);
  const isEmpty  = f => !usedIds.has(f.id) && !hasChild(f.id);

  // Agrupa por (pasta-pai + nome): mesmas irmãs com o mesmo nome.
  const groups = new Map();
  for (const f of all.folders) {
    const key = `${f.parentId ?? 'root'}::${(f.name ?? '').trim().toLowerCase()}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(f);
  }

  const remove = new Set();
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const temConteudo = list.some(f => !isEmpty(f));
    if (temConteudo) {
      // Existe a "de verdade" → todas as vazias do grupo são lixo do bug.
      for (const f of list) if (isEmpty(f)) remove.add(f.id);
    } else {
      // Todas vazias → mantém só a primeira.
      for (const f of list.slice(1)) remove.add(f.id);
    }
  }

  all.folders = all.folders.filter(f => !remove.has(f.id));
  writeAll(all);
  return remove.size;
}

export function importAutomations(data, onConflict = 'rename') {
  const incoming = migrate(data);
  if (!incoming.automations || typeof incoming.automations !== 'object') {
    return { added: 0, skipped: 0, renamed: 0 };
  }
  const all = readAll();
  const stat = { added: 0, renamed: 0, skipped: 0 };

  // Mescla pastas: reidmapeia ids que colidem para evitar conflito.
  const existingIds = new Set(all.folders.map(f => f.id));
  const idMap = new Map();
  for (const f of incoming.folders ?? []) {
    let id = f.id;
    if (existingIds.has(id)) { id = newId(); }
    idMap.set(f.id, id);
    existingIds.add(id);
  }
  for (const f of incoming.folders ?? []) {
    all.folders.push({
      id: idMap.get(f.id),
      name: f.name ?? f.id,
      parentId: f.parentId != null ? (idMap.get(f.parentId) ?? null) : null,
    });
  }

  for (const name of Object.keys(incoming.automations)) {
    const inc = { ...incoming.automations[name] };
    if (inc.folderId != null) inc.folderId = idMap.get(inc.folderId) ?? null;
    if (!inc.steps) continue;
    if (all.automations[name] === undefined || onConflict === 'overwrite') {
      all.automations[name] = inc; stat.added++;
    } else if (onConflict === 'skip') {
      stat.skipped++;
    } else {
      let n = 2, candidate;
      do { candidate = `${name} (${n++})`; } while (all.automations[candidate] !== undefined);
      all.automations[candidate] = inc; stat.renamed++;
    }
  }
  writeAll(all);
  return stat;
}
