-- 0007 — Monitoramento de erros de produção (telemetria write-only)
-- Registra crashes (ErrorBoundary) e erros não tratados para o dev acompanhar os
-- primeiros usuários. QUALQUER visitante (anon ou logado) pode INSERIR o próprio
-- erro; só o papel 'dev' LÊ. Sem dados sensíveis: mensagem/stack/UA/URL/contexto.
-- Idempotente.

create table if not exists public.error_logs (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid references public.profiles(id) on delete set null,
  message    text,
  stack      text,
  source     text,        -- 'errorboundary' | 'window' | 'unhandledrejection' | 'caught'
  user_agent text,
  url        text,
  context    jsonb,
  created_at timestamptz not null default now()
);

alter table public.error_logs enable row level security;

-- Telemetria: qualquer um pode inserir o próprio erro (write-only).
drop policy if exists err_insert_any on public.error_logs;
create policy err_insert_any on public.error_logs
  for insert to anon, authenticated
  with check (true);

-- Só o dev lê.
drop policy if exists err_select_dev on public.error_logs;
create policy err_select_dev on public.error_logs
  for select using (public.current_role() = 'dev');

-- Só o dev apaga (limpeza).
drop policy if exists err_delete_dev on public.error_logs;
create policy err_delete_dev on public.error_logs
  for delete using (public.current_role() = 'dev');

grant insert on public.error_logs to anon, authenticated;
grant select, delete on public.error_logs to authenticated;
