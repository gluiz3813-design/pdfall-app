/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// "Folhear" compartilhado: sobe o PDF para o bucket público `flipbooks`
// (nome = UUID impossível de adivinhar) e registra o link, que vale 7 dias.
// Quem abre o link só folheia — não precisa de conta nem do app aberto.
// Banco/bucket: backend/supabase/migrations/0008_flipbooks.sql.
import { supabase } from './supabase.js';
import { shareUrl, byteParts } from './flipLink.js';

const BUCKET = 'flipbooks';
export const SHARE_DAYS = 7;


function friendly(err, fallback) {
  const msg = String(err?.message || err || '') + ' ' + String(err?.statusCode ?? err?.code ?? '');
  console.warn('[PDFall] compartilhar:', msg, err);
  if (/exceeded|too large|payload|413/i.test(msg)) return 'Arquivo grande demais para compartilhar (máximo 50 MB).';
  if (/bucket not found|does not exist|function .* not found|could not find the function/i.test(msg))
    return 'O compartilhamento ainda não foi ativado no servidor.';
  if (/failed to fetch|network/i.test(msg)) return 'Sem conexão com a internet. Tente de novo.';
  return fallback;
}

// Pedaço de até 48 MB: o armazenamento aceita até 50 MB por arquivo.
export const SHARE_PART_BYTES = 48 * 1024 * 1024;

/**
 * Sobe o PDF e devolve { url, expiresAt }.
 * view: { order, rotations } — a mesma ordem/giro que a pessoa vê no PDFall.
 * Acima de 48 MB o arquivo sobe cortado em pedaços de bytes (instantâneo, não
 * reprocessa o PDF); quem abre o link lê os pedaços como um arquivo só.
 * onProgress(texto) mostra o andamento.
 */
export async function createShare({ bytes, name, pages, view, onProgress }) {
  if (!supabase) throw new Error('O compartilhamento não está disponível nesta versão.');
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes ?? 0);
  if (!u8.byteLength) throw new Error('Não há arquivo aberto para compartilhar.');

  const parts = byteParts(u8, SHARE_PART_BYTES);
  const multi = parts.length > 1;
  const id = crypto.randomUUID();
  for (let i = 0; i < parts.length; i++) {
    onProgress?.(multi ? `Enviando parte ${i + 1} de ${parts.length}…` : 'Enviando o arquivo…');
    const path = multi ? `${id}-${i + 1}.pdf` : `${id}.pdf`;
    const { error } = await supabase.storage.from(BUCKET)
      .upload(path, new Blob([parts[i]], { type: 'application/pdf' }), { contentType: 'application/pdf', upsert: false, cacheControl: '86400' });
    if (error) throw new Error(friendly(error, 'Não deu para enviar o arquivo. Tente de novo.'));
  }

  onProgress?.('Criando o link…');
  const { data: expiresAt, error } = await supabase.rpc('flipbook_register', {
    p_id: id, p_name: name || 'documento.pdf', p_pages: pages || 1, p_view: view ?? null,
    p_parts: multi ? parts.map(p => p.byteLength) : null,
  });
  if (error) throw new Error(friendly(error, 'O arquivo subiu, mas não deu para criar o link. Tente de novo.'));
  return { url: shareUrl(id), expiresAt: expiresAt ? new Date(expiresAt) : null };
}

/** Dados do link (null se não existe ou venceu) + URL e tamanho de cada pedaço. */
export async function loadShare(id) {
  if (!supabase) throw new Error('Este link não pode ser aberto aqui.');
  const { data, error } = await supabase.rpc('flipbook_info', { p_id: id });
  if (error) throw new Error(friendly(error, 'Não deu para abrir o link agora. Tente de novo.'));
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) return null;
  const sizes = Array.isArray(row.parts) && row.parts.length > 1 ? row.parts.map(Number) : null;
  const urlOf = path => supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
  const files = sizes
    ? sizes.map((size, i) => ({ url: urlOf(`${id}-${i + 1}.pdf`), size }))
    : [{ url: urlOf(`${id}.pdf`), size: null }];
  return { ...row, expiresAt: row.expires_at ? new Date(row.expires_at) : null, files };
}

/**
 * Limpeza dos vencidos — só faz efeito para o dev (o banco recusa os demais).
 * Apaga as linhas vencidas e os arquivos com mais de SHARE_DAYS (inclusive
 * uploads que nunca viraram link).
 */
export async function purgeExpiredShares() {
  if (!supabase) return 0;
  await supabase.rpc('flipbook_purge_expired');
  const cutoff = Date.now() - SHARE_DAYS * 86400e3;
  let removed = 0;
  for (let round = 0; round < 10; round++) {
    const { data, error } = await supabase.storage.from(BUCKET)
      .list('', { limit: 1000, sortBy: { column: 'created_at', order: 'asc' } });
    if (error || !data?.length) break;
    const old = data.filter(o => o.created_at && Date.parse(o.created_at) < cutoff).map(o => o.name);
    if (!old.length) break;
    const { error: rmErr } = await supabase.storage.from(BUCKET).remove(old);
    if (rmErr) break;
    removed += old.length;
    if (old.length < data.length) break;
  }
  return removed;
}
