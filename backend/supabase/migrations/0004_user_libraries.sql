-- 0004 — Biblioteca de automações POR USUÁRIO (nuvem, privada) + acesso do dev
-- Uma linha por usuário com a árvore v2 { folders, automations } (mesmo formato
-- do frontend). Cada um lê/escreve a própria; o papel 'dev' lê todas (painel
-- admin). Idempotente.

create table if not exists public.user_libraries (
  user_id    uuid primary key references public.profiles(id) on delete cascade,
  data       jsonb not null default '{"folders":[],"automations":{}}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.user_libraries enable row level security;

-- Cada usuário lê/escreve só a própria linha.
drop policy if exists ul_select_own on public.user_libraries;
create policy ul_select_own on public.user_libraries
  for select using (user_id = auth.uid());

drop policy if exists ul_insert_own on public.user_libraries;
create policy ul_insert_own on public.user_libraries
  for insert with check (user_id = auth.uid());

drop policy if exists ul_update_own on public.user_libraries;
create policy ul_update_own on public.user_libraries
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());

-- dev lê TODAS (painel de administração).
drop policy if exists ul_select_dev on public.user_libraries;
create policy ul_select_dev on public.user_libraries
  for select using (public.current_role() = 'dev');

grant select, insert, update on public.user_libraries to authenticated;

-- dev também precisa LER todos os perfis (nome/e-mail/empresa) para o painel.
drop policy if exists profiles_select_dev on public.profiles;
create policy profiles_select_dev on public.profiles
  for select using (public.current_role() = 'dev');
