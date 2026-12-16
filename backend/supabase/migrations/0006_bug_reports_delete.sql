-- 0006 — Permitir que o 'dev' APAGUE relatos de bug (e o print anexo no storage)
-- Complementa 0005. Idempotente.

-- Apagar a linha do relato (só dev).
drop policy if exists bug_delete_dev on public.bug_reports;
create policy bug_delete_dev on public.bug_reports
  for delete using (public.current_role() = 'dev');

grant delete on public.bug_reports to authenticated;

-- Apagar o arquivo anexo no bucket privado (só dev).
drop policy if exists bug_att_delete_dev on storage.objects;
create policy bug_att_delete_dev on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'bug-attachments'
    and public.current_role() = 'dev'
  );
