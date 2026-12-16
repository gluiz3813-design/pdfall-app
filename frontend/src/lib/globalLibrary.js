/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Biblioteca GLOBAL de automações (compartilhada com todos). Uma linha no
// Supabase (global_library, id=1) com a árvore v2 { folders, automations }.
// Leitura liberada a todos (inclusive anônimo); escrita só do papel 'dev' (RLS).
// Se o Supabase não estiver configurado, tudo vira no-op (app segue local).
import { supabase } from './supabase.js';

const EMPTY = { folders: [], automations: {} };

export function normalizeTree(t) {
  if (!t || typeof t !== 'object') return { ...EMPTY };
  return {
    folders: Array.isArray(t.folders) ? t.folders : [],
    automations: (t.automations && typeof t.automations === 'object') ? t.automations : {},
  };
}

// Busca a biblioteca global. Retorna a árvore v2, ou null se indisponível.
export async function fetchGlobalLibrary() {
  if (!supabase) return null;
  try {
    const { data, error } = await supabase
      .from('global_library').select('data').eq('id', 1).maybeSingle();
    if (error) { console.warn('[PDFall global] fetch:', error.message); return null; }
    return data?.data ? normalizeTree(data.data) : { ...EMPTY };
  } catch (e) {
    console.warn('[PDFall global] fetch erro:', e?.message ?? e);
    return null;
  }
}

// Publica (upsert) a árvore inteira. Só funciona logado como 'dev' (RLS).
export async function saveGlobalLibrary(tree, userId) {
  if (!supabase) return { error: { message: 'Supabase não configurado.' } };
  try {
    const { error } = await supabase.from('global_library').upsert({
      id: 1,
      data: normalizeTree(tree),
      updated_by: userId ?? null,
      updated_at: new Date().toISOString(),
    });
    return { error: error ?? null };
  } catch (e) {
    return { error: { message: e?.message ?? String(e) } };
  }
}
