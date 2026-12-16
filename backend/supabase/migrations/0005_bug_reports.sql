-- 0005 — Relatos de bug enviados pelos usuários (com print anexo opcional)
-- Uma linha por relato. Qualquer usuário AUTENTICADO cria o próprio relato;
-- só o papel 'dev' (Luiz) lê/atualiza todos (triagem). Idempotente.

create table if not exists public.bug_reports (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid references public.profiles(id) on delete set null,
  email      text,
  message    text not null,
  image_path text,                                   -- caminho no bucket bug-attachments
  user_agent text,
  context    jsonb,                                  -- ferramenta/estado no momento (opcional)
  status     text not null default 'novo',           -- novo | lido | resolvido
  created_at timestamptz not null default now()
);

alter table public.bug_reports enable row level security;

-- Usuário autenticado cria o próprio relato (user_id tem de ser ele).
drop policy if exists bug_insert_own on public.bug_reports;
create policy bug_insert_own on public.bug_reports
  for insert with check (user_id = auth.uid());

-- Usuário lê os próprios relatos (para acompanhar); dev lê todos.
drop policy if exists bug_select_own on public.bug_reports;
create policy bug_select_own on public.bug_reports
  for select using (user_id = auth.uid());

drop policy if exists bug_select_dev on public.bug_reports;
create policy bug_select_dev on public.bug_reports
  for select using (public.current_role() = 'dev');

-- Só o dev muda status (triagem).
drop policy if exists bug_update_dev on public.bug_reports;
create policy bug_update_dev on public.bug_reports
  for update using (public.current_role() = 'dev')
  with check (public.current_role() = 'dev');

grant select, insert on public.bug_reports to authenticated;
grant update on public.bug_reports to authenticated;

-- ── Bucket de anexos (prints) ────────────────────────────────────────────────
-- Privado. Cada usuário grava numa "pasta" com o próprio uid; o dev lê tudo.
insert into storage.buckets (id, name, public)
  values ('bug-attachments', 'bug-attachments', false)
  on conflict (id) do nothing;

-- Upload: autenticado, só dentro da própria pasta (primeiro segmento = uid).
drop policy if exists bug_att_insert_own on storage.objects;
create policy bug_att_insert_own on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'bug-attachments'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- Leitura: dono lê os próprios; dev lê todos.
drop policy if exists bug_att_select_own on storage.objects;
create policy bug_att_select_own on storage.objects
  for select to authenticated
  using (
    bucket_id = 'bug-attachments'
    and ((storage.foldername(name))[1] = auth.uid()::text
         or public.current_role() = 'dev')
  );
