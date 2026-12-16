-- 0002 — Campos de cadastro no perfil (nome, finalidade, empresa)
-- Coleta feita no signup e enviada em user_metadata (options.data). O trigger
-- copia para public.profiles. Reaplicável (idempotente).

alter table public.profiles
  add column if not exists name    text,
  add column if not exists purpose text,   -- 'personal' | 'company'
  add column if not exists company text;

-- Atualiza o trigger para gravar os metadados do cadastro no perfil.
create or replace function public.handle_new_user()
  returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, name, purpose, company)
  values (
    new.id,
    new.email,
    nullif(new.raw_user_meta_data ->> 'name', ''),
    nullif(new.raw_user_meta_data ->> 'purpose', ''),
    nullif(new.raw_user_meta_data ->> 'company', '')
  )
  on conflict (id) do update
    set name    = coalesce(excluded.name,    public.profiles.name),
        purpose = coalesce(excluded.purpose, public.profiles.purpose),
        company = coalesce(excluded.company, public.profiles.company);

  insert into public.subscriptions (user_id, plan_id) values (new.id, 'free') on conflict do nothing;
  return new;
end; $$;

-- Backfill: para contas já criadas, puxa do user_metadata existente.
update public.profiles p
set name    = coalesce(p.name,    nullif(u.raw_user_meta_data ->> 'name', '')),
    purpose = coalesce(p.purpose, nullif(u.raw_user_meta_data ->> 'purpose', '')),
    company = coalesce(p.company, nullif(u.raw_user_meta_data ->> 'company', ''))
from auth.users u
where u.id = p.id
  and (p.name is null or p.purpose is null);
