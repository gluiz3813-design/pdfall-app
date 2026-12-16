-- PDFall — esquema inicial (Fase 1). Usuários/papéis, planos, automações.
-- REVISAR JUNTOS antes de rodar. Ainda NÃO aplicado a nenhum banco real —
-- rode em um projeto Supabase de teste primeiro (supabase db push).
--
-- Convenções: RLS (Row Level Security) ligado em tudo que é por-usuário.
-- Papéis: dev (só o Luiz — edita globais), equipe (vê/usa globais, não edita),
-- user (comum). Todos entram no plano 'free'.

-- ── Papéis ──────────────────────────────────────────────────────────────────
create type public.user_role as enum ('dev', 'equipe', 'user');

-- ── Perfis (1:1 com auth.users) ─────────────────────────────────────────────
create table public.profiles (
  id         uuid primary key references auth.users(id) on delete cascade,
  email      text,
  role       public.user_role not null default 'user',
  created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;

-- Usuário vê o próprio perfil. NÃO pode editar (evita auto-escalar o role):
-- mudanças de papel são feitas pelo dev via painel/service_role.
create policy "profiles_select_self" on public.profiles
  for select using (auth.uid() = id);

-- Papel do usuário atual (helper p/ policies). SECURITY DEFINER p/ ler profiles.
create or replace function public.current_role()
  returns public.user_role language sql stable security definer
  set search_path = public as $$
  select role from public.profiles where id = auth.uid();
$$;

-- ── Planos e assinatura (Stripe preparado, não ligado) ──────────────────────
create table public.plans (
  id          text primary key,          -- 'free', 'pro', ...
  name        text not null,
  price_cents int  not null default 0,
  features    jsonb not null default '{}'::jsonb
);
insert into public.plans (id, name, price_cents) values ('free', 'Gratuito', 0);

create table public.subscriptions (
  user_id                uuid primary key references auth.users(id) on delete cascade,
  plan_id                text not null references public.plans(id) default 'free',
  status                 text not null default 'active',   -- active | past_due | canceled
  stripe_customer_id     text,                              -- preparado, sem uso ainda
  stripe_subscription_id text,
  current_period_end     timestamptz,
  updated_at             timestamptz not null default now()
);
alter table public.subscriptions enable row level security;
create policy "subs_select_self" on public.subscriptions
  for select using (auth.uid() = user_id);

-- ── Automações ──────────────────────────────────────────────────────────────
create table public.automations (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  description text default '',
  folder      text,                         -- categoria/pasta
  owner_id    uuid references auth.users(id) on delete cascade,
  is_global   boolean not null default false,
  steps       jsonb   not null default '[]'::jsonb,  -- [{tool, params}, ...]
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
alter table public.automations enable row level security;

-- Globais: TODOS (autenticados) veem; só o papel 'dev' cria/edita/apaga.
create policy "auto_select_global" on public.automations
  for select using (is_global = true);
create policy "auto_insert_global_dev" on public.automations
  for insert with check (is_global = true and public.current_role() = 'dev');
create policy "auto_update_global_dev" on public.automations
  for update using (is_global = true and public.current_role() = 'dev');
create policy "auto_delete_global_dev" on public.automations
  for delete using (is_global = true and public.current_role() = 'dev');

-- Privadas: cada usuário cria/vê/edita/apaga só as suas.
create policy "auto_select_own" on public.automations
  for select using (is_global = false and owner_id = auth.uid());
create policy "auto_insert_own" on public.automations
  for insert with check (is_global = false and owner_id = auth.uid());
create policy "auto_update_own" on public.automations
  for update using (is_global = false and owner_id = auth.uid());
create policy "auto_delete_own" on public.automations
  for delete using (is_global = false and owner_id = auth.uid());

-- ── Cadastro: cria profile + assinatura free automaticamente ────────────────
create or replace function public.handle_new_user()
  returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email) values (new.id, new.email) on conflict do nothing;
  insert into public.subscriptions (user_id, plan_id) values (new.id, 'free') on conflict do nothing;
  return new;
end; $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Depois de aplicar: promover o Luiz a 'dev' manualmente (uma vez), ex.:
--   update public.profiles set role = 'dev' where email = 'SEU_EMAIL';
