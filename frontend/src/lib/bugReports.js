/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Envio de relatos de bug (texto + print opcional) para o Supabase. No-op se o
// Supabase não estiver configurado. A imagem vai para o bucket privado
// bug-attachments (pasta = uid do usuário); a linha vai para public.bug_reports.
import { supabase } from './supabase.js';

const BUCKET = 'bug-attachments';
export const MAX_IMAGE_BYTES = 6 * 1024 * 1024;   // 6 MB
export const ACCEPTED_IMAGE = /^image\/(png|jpe?g|webp|gif)$/i;

/**
 * @param {object} p
 * @param {object} p.user       usuário logado (do AuthContext)
 * @param {string} p.message    descrição do bug
 * @param {File}   [p.imageFile] print anexo (opcional)
 * @param {object} [p.context]  contexto (ferramenta/arquivo) — opcional
 * @returns {Promise<{error: {message:string}|null}>}
 */
export async function submitBugReport({ user, message, imageFile, context } = {}) {
  if (!supabase) return { error: { message: 'Serviço de relatos indisponível no momento.' } };
  if (!user)     return { error: { message: 'Faça login para enviar um relato.' } };

  const text = (message ?? '').trim();
  if (!text) return { error: { message: 'Descreva o problema antes de enviar.' } };

  if (imageFile) {
    if (!ACCEPTED_IMAGE.test(imageFile.type)) {
      return { error: { message: 'A imagem deve ser PNG, JPG, WEBP ou GIF.' } };
    }
    if (imageFile.size > MAX_IMAGE_BYTES) {
      return { error: { message: 'A imagem é muito grande (máx. 6 MB).' } };
    }
  }

  try {
    let imagePath = null;
    let attachError = null;
    if (imageFile) {
      const rawExt = (imageFile.name.split('.').pop() || 'png').toLowerCase();
      const ext = /^[a-z0-9]{1,5}$/.test(rawExt) ? rawExt : 'png';
      const rand = Math.random().toString(36).slice(2, 8);
      const path = `${user.id}/${Date.now()}-${rand}.${ext}`;
      const { error: upErr } = await supabase.storage.from(BUCKET).upload(path, imageFile, {
        contentType: imageFile.type || 'image/png',
        upsert: false,
      });
      // Falha no anexo NÃO pode derrubar o relato inteiro (antes o texto se
      // perdia junto). Salva o texto e registra o motivo no contexto.
      if (upErr) attachError = upErr.message || String(upErr);
      else imagePath = path;
    }

    const { error } = await supabase.from('bug_reports').insert({
      user_id:    user.id,
      email:      user.email ?? null,
      message:    text.slice(0, 5000),
      image_path: imagePath,
      user_agent: (navigator.userAgent ?? '').slice(0, 500) || null,
      context:    attachError ? { ...(context ?? {}), attachError } : (context ?? null),
    });
    if (error) {
      console.error('[PDFall Relato] insert falhou:', error);
      return { error: { message: error.message } };
    }
    return { error: null, warning: attachError ? 'O relato foi enviado, mas o print não pôde ser anexado.' : null };
  } catch (e) {
    return { error: { message: e?.message ?? String(e) } };
  }
}

// ── Painel admin (só 'dev', garantido pelas policies RLS) ─────────────────────

/** Lê todos os relatos, mais recentes primeiro. Só o 'dev' recebe linhas (RLS). */
export async function fetchBugReports({ status } = {}) {
  if (!supabase) return { data: [], error: { message: 'Serviço indisponível.' } };
  try {
    let q = supabase.from('bug_reports')
      .select('id,email,message,image_path,user_agent,context,status,created_at')
      .order('created_at', { ascending: false })
      .limit(300);
    if (status && status !== 'todos') q = q.eq('status', status);
    const { data, error } = await q;
    if (error) return { data: [], error: { message: error.message } };
    return { data: data ?? [], error: null };
  } catch (e) {
    return { data: [], error: { message: e?.message ?? String(e) } };
  }
}

/** URL temporária (assinada) para ver o print no bucket privado. */
export async function signAttachment(path, expiresIn = 3600) {
  if (!supabase || !path) return null;
  try {
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, expiresIn);
    if (error) return null;
    return data?.signedUrl ?? null;
  } catch { return null; }
}

/** Muda o status de um relato (novo | lido | resolvido). Só 'dev' (RLS). */
export async function updateBugStatus(id, status) {
  if (!supabase || !id) return { error: { message: 'Serviço indisponível.' } };
  try {
    const { error } = await supabase.from('bug_reports').update({ status }).eq('id', id);
    return { error: error ? { message: error.message } : null };
  } catch (e) {
    return { error: { message: e?.message ?? String(e) } };
  }
}

/** Apaga um relato e o print anexo (se houver). Só 'dev' (RLS). */
export async function deleteBugReport(id, imagePath) {
  if (!supabase || !id) return { error: { message: 'Serviço indisponível.' } };
  try {
    if (imagePath) {
      // Remove o anexo primeiro; se falhar, seguimos apagando a linha mesmo assim
      // (não deixa o relato "preso" por causa de um arquivo órfão).
      try { await supabase.storage.from(BUCKET).remove([imagePath]); } catch { /* */ }
    }
    const { error } = await supabase.from('bug_reports').delete().eq('id', id);
    return { error: error ? { message: error.message } : null };
  } catch (e) {
    return { error: { message: e?.message ?? String(e) } };
  }
}
