/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Biblioteca de automações POR USUÁRIO na nuvem (privada). Cada usuário logado
// guarda a própria árvore v2 { folders, automations } em user_libraries. O dev
// pode ler todas (painel admin). No-op se o Supabase não estiver configurado.
import { supabase } from './supabase.js';
import { normalizeTree } from './globalLibrary.js';

// Busca a biblioteca do usuário. Retorna a árvore v2 (ou vazia), null se falhar.
export async function fetchUserLibrary(userId) {
  if (!supabase || !userId) return null;
  try {
    const { data, error } = await supabase
      .from('user_libraries').select('data').eq('user_id', userId).maybeSingle();
    if (error) { console.warn('[PDFall userlib] fetch:', error.message); return null; }
    return data?.data ? normalizeTree(data.data) : { folders: [], automations: {} };
  } catch (e) {
    console.warn('[PDFall userlib] fetch erro:', e?.message ?? e);
    return null;
  }
}

// Salva (upsert) a árvore do usuário.
export async function saveUserLibrary(userId, tree) {
  if (!supabase || !userId) return { error: { message: 'sem sessão' } };
  try {
    const { error } = await supabase.from('user_libraries').upsert({
      user_id: userId,
      data: normalizeTree(tree),
      updated_at: new Date().toISOString(),
    });
    return { error: error ?? null };
  } catch (e) {
    return { error: { message: e?.message ?? String(e) } };
  }
}

