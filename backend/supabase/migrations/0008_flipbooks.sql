-- 0008 — "Folhear" compartilhado: link público para folhear um PDF.
-- Qualquer visitante (logado ou não) pode criar um link; ele vale 7 dias.
-- Idempotente: pode rodar de novo sem estragar nada.
--
-- Segurança:
--   • ninguém lê a tabela direto (RLS sem políticas) — só pelas funções abaixo,
--     que respondem UM link por id e nunca listam os outros;
--   • o bucket é público para LEITURA por URL (o id é um UUID impossível de
--     adivinhar), mas não dá para listar os arquivos;
--   • upload só de PDF, até 50 MB por arquivo, com nome <uuid>.pdf (ou
--     <uuid>-N.pdf: PDF acima de 50 MB sobe cortado em pedaços de bytes, e o
--     visualizador junta os pedaços na leitura) e sem sobrescrever;
--   • só o dev apaga (limpeza dos vencidos, feita pelo app quando o dev entra).

create table if not exists public.flipbooks (
  id         uuid primary key,
  name       text not null check (char_length(name) between 1 and 200),
  pages      int  not null check (pages between 1 and 5000),
  size_bytes bigint,
  view       jsonb,                                   -- { order: [..], rotations: {..} }
  parts      bigint[],                                   -- bytes de cada pedaço (null = arquivo único)
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days'
);
alter table public.flipbooks enable row level security;

-- ── Bucket ────────────────────────────────────────────────────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('flipbooks', 'flipbooks', true, 52428800, array['application/pdf'])
  on conflict (id) do update
    set public = true,
        file_size_limit = excluded.file_size_limit,
        allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists flip_insert_any on storage.objects;
create policy flip_insert_any on storage.objects
  for insert to anon, authenticated
  with check (
    bucket_id = 'flipbooks'
    and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(-[0-9]{1,3})?\.pdf$'
  );

-- Dev lista e apaga (limpeza dos vencidos).
drop policy if exists flip_select_dev on storage.objects;
create policy flip_select_dev on storage.objects
  for select to authenticated
  using (bucket_id = 'flipbooks' and public.current_role() = 'dev');

drop policy if exists flip_delete_dev on storage.objects;
create policy flip_delete_dev on storage.objects
  for delete to authenticated
  using (bucket_id = 'flipbooks' and public.current_role() = 'dev');

-- ── Funções ──────────────────────────────────────────────────────────────────
-- Registra o link depois do upload. Confere que o arquivo existe de verdade.
drop function if exists public.flipbook_register(uuid, text, int, jsonb, bigint[]);
create or replace function public.flipbook_register(p_id uuid, p_name text, p_pages int, p_view jsonb default null, p_parts bigint[] default null)
returns timestamptz
language plpgsql security definer set search_path = public, storage
as $$
declare
  v_files int;
  v_size  bigint;
  v_exp   timestamptz;
begin
  if p_parts is not null and (cardinality(p_parts) not between 2 and 100) then
    raise exception 'partes inválidas';
  end if;
  select count(*), coalesce(sum((o.metadata->>'size')::bigint), 0) into v_files, v_size
    from storage.objects o
   where o.bucket_id = 'flipbooks'
     and (o.name = p_id::text || '.pdf' or o.name ~ ('^' || p_id::text || '-[0-9]{1,3}\.pdf$'));
  if v_files = 0 or v_files <> coalesce(cardinality(p_parts), 1) then
    raise exception 'arquivo não encontrado';
  end if;
  if p_parts is not null and v_size <> (select sum(x) from unnest(p_parts) x) then
    raise exception 'pedaços incompletos';
  end if;
  if p_view is not null and pg_column_size(p_view) > 200000 then p_view := null; end if;

  insert into public.flipbooks (id, name, pages, size_bytes, view, parts)
  values (p_id,
          left(coalesce(nullif(trim(p_name), ''), 'documento.pdf'), 200),
          greatest(1, least(coalesce(p_pages, 1), 5000)),
          v_size, p_view, p_parts)
  returning expires_at into v_exp;
  return v_exp;
end $$;

-- Dados de UM link, só enquanto vale.
drop function if exists public.flipbook_info(uuid);
create or replace function public.flipbook_info(p_id uuid)
returns table (name text, pages int, view jsonb, parts bigint[], expires_at timestamptz)
language sql stable security definer set search_path = public
as $$
  select f.name, f.pages, f.view, f.parts, f.expires_at
    from public.flipbooks f
   where f.id = p_id and f.expires_at > now();
$$;

-- Limpeza (só dev): apaga as linhas vencidas e devolve os ids, para o app
-- remover os arquivos do bucket pela API de Storage.
create or replace function public.flipbook_purge_expired()
returns setof uuid
language plpgsql security definer set search_path = public
as $$
begin
  if public.current_role() is distinct from 'dev' then return; end if;
  return query with d as (delete from public.flipbooks where expires_at <= now() returning id) select d.id from d;
end $$;

revoke all on function public.flipbook_register(uuid, text, int, jsonb, bigint[]) from public;
revoke all on function public.flipbook_info(uuid) from public;
revoke all on function public.flipbook_purge_expired() from public;
grant execute on function public.flipbook_register(uuid, text, int, jsonb, bigint[]) to anon, authenticated;
grant execute on function public.flipbook_info(uuid) to anon, authenticated;
grant execute on function public.flipbook_purge_expired() to authenticated;
