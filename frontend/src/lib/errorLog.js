/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Telemetria de erros (write-only) para o dev acompanhar o lançamento.
// Fire-and-forget: NUNCA lança, nunca bloqueia o app. Sem dados sensíveis —
// só mensagem, stack, origem, user-agent, URL e um contexto opcional.
import { supabase } from './supabase.js';

const sent = new Set();   // dedupe por (origem+mensagem) nesta sessão
let count = 0;
const MAX_PER_SESSION = 25;

export function logError(error, source = 'caught', context = null) {
  try {
    if (!supabase || count >= MAX_PER_SESSION) return;

    const message = String(error?.message ?? error ?? '').slice(0, 500);
    if (!message) return;

    const key = `${source}:${message}`;
    if (sent.has(key)) return;   // não repete o mesmo erro
    sent.add(key);
    count++;

    const row = {
      message,
      stack: (error?.stack ? String(error.stack) : '').slice(0, 4000) || null,
      source,
      user_agent: (typeof navigator !== 'undefined' ? navigator.userAgent : '')?.slice(0, 400) || null,
      url: (typeof location !== 'undefined' ? location.href : null),
      context: context ?? null,
    };

    // Promessa não aguardada — telemetria não pode atrasar nem quebrar o fluxo.
    supabase.from('error_logs').insert(row).then(
      () => {},
      () => {},
    );
  } catch { /* telemetria nunca derruba o app */ }
}

// ── Leitura/limpeza (só o dev; protegido por RLS) ───────────────────────────
export async function fetchErrorLogs(limit = 100) {
  if (!supabase) return { data: [], error: null };
  const { data, error } = await supabase
    .from('error_logs')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limit);
  return { data: data ?? [], error };
}

export async function deleteErrorLog(id) {
  if (!supabase) return { error: null };
  const { error } = await supabase.from('error_logs').delete().eq('id', id);
  return { error };
}

// Handlers globais para erros não tratados. Chamado uma vez no boot.
let installed = false;
export function installGlobalErrorLogging() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener('error', (e) => {
    logError(e?.error ?? e?.message ?? 'window error', 'window');
  });
  window.addEventListener('unhandledrejection', (e) => {
    logError(e?.reason ?? 'unhandled rejection', 'unhandledrejection');
  });
}
