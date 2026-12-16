/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Cliente Supabase (Auth + Edge Functions + banco). Lê as credenciais PÚBLICAS
// de variáveis de ambiente do Vite (.env.local). Se não estiverem configuradas,
// fica null e o app funciona 100% em modo anônimo/local (sem nuvem) — a Fase 3
// é ADITIVA: nada quebra se o Supabase não estiver ligado.
import { createClient } from '@supabase/supabase-js';

const url     = import.meta.env.VITE_SUPABASE_URL;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const supabase = (url && anonKey) ? createClient(url, anonKey) : null;
export const isSupabaseConfigured = !!supabase;

if (!supabase && import.meta.env.DEV) {
  console.info('[PDFall] Supabase não configurado (.env.local ausente) — rodando em modo local/anônimo.');
}
