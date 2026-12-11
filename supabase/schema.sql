-- VT GIS — estrutura do banco (Supabase / Postgres)
-- Cada usuário só enxerga e altera os próprios dados (Row Level Security).

-- 1) Dados do sistema (clientes, serviços, perímetros, carimbo…) por usuário
create table if not exists public.user_data (
  user_id uuid primary key references auth.users (id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- 2) Dados grandes de configuração (ex.: camadas de zoneamento) por usuário
create table if not exists public.user_kv (
  user_id uuid not null references auth.users (id) on delete cascade,
  key text not null,
  value jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, key)
);

-- 3) Registro de aceite dos termos / política de privacidade (LGPD)
create table if not exists public.consents (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  document text not null,
  version text not null,
  accepted_at timestamptz not null default now(),
  user_agent text
);

alter table public.user_data enable row level security;
alter table public.user_kv enable row level security;
alter table public.consents enable row level security;

-- Somente usuários logados, e somente as próprias linhas
drop policy if exists "user_data_own" on public.user_data;
create policy "user_data_own" on public.user_data
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "user_kv_own" on public.user_kv;
create policy "user_kv_own" on public.user_kv
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "consents_insert_own" on public.consents;
create policy "consents_insert_own" on public.consents
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "consents_select_own" on public.consents;
create policy "consents_select_own" on public.consents
  for select to authenticated
  using ((select auth.uid()) = user_id);

-- Acesso pela API apenas para usuários autenticados (nada para anônimos)
revoke all on public.user_data, public.user_kv, public.consents from anon;
grant select, insert, update, delete on public.user_data, public.user_kv to authenticated;
grant select, insert on public.consents to authenticated;

-- 4) Armazenamento PRIVADO dos documentos: pasta = id do usuário
insert into storage.buckets (id, name, public, file_size_limit)
values ('documentos', 'documentos', false, 52428800)
on conflict (id) do update set public = false, file_size_limit = 52428800;

drop policy if exists "docs_select_own" on storage.objects;
create policy "docs_select_own" on storage.objects
  for select to authenticated
  using (bucket_id = 'documentos' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "docs_insert_own" on storage.objects;
create policy "docs_insert_own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'documentos' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "docs_update_own" on storage.objects;
create policy "docs_update_own" on storage.objects
  for update to authenticated
  using (bucket_id = 'documentos' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "docs_delete_own" on storage.objects;
create policy "docs_delete_own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'documentos' and (storage.foldername(name))[1] = (select auth.uid())::text);
