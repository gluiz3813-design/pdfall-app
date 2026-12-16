-- 0003 — Biblioteca global de automações (compartilhada com TODOS)
-- Uma única linha (id=1) guardando a árvore v2 { folders:[...], automations:{...} }
-- exatamente como o frontend serializa. Leitura liberada para todos (inclusive
-- anônimo, para o modo "Um clique"); escrita só para o papel 'dev'. Idempotente.

create table if not exists public.global_library (
  id         smallint primary key default 1,
  data       jsonb not null default '{"folders":[],"automations":{}}'::jsonb,
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now(),
  constraint global_library_single_row check (id = 1)
);

alter table public.global_library enable row level security;

-- Todos leem (anon + autenticados) — necessário para o Um clique sem login.
drop policy if exists glib_select_all on public.global_library;
create policy glib_select_all on public.global_library
  for select using (true);

-- Só 'dev' cria/atualiza a biblioteca global.
drop policy if exists glib_insert_dev on public.global_library;
create policy glib_insert_dev on public.global_library
  for insert with check (public.current_role() = 'dev');

drop policy if exists glib_update_dev on public.global_library;
create policy glib_update_dev on public.global_library
  for update using (public.current_role() = 'dev')
  with check (public.current_role() = 'dev');

-- Privilégios de tabela (RLS continua sendo o portão real).
grant select on public.global_library to anon, authenticated;
grant insert, update on public.global_library to authenticated;

-- Linha única inicial (vazia).
insert into public.global_library (id, data)
  values (1, '{"folders":[],"automations":{}}'::jsonb)
  on conflict (id) do nothing;
