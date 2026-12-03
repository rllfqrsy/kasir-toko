-- Run this once in Supabase Dashboard > SQL Editor.
create table if not exists public.store_users (
  auth_user_id uuid primary key references auth.users(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete restrict,
  username text not null,
  username_normalized text not null unique,
  auth_email text not null unique,
  role text not null check (role in ('owner', 'admin', 'cashier')),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create unique index if not exists store_users_single_owner_idx
  on public.store_users (role)
  where role = 'owner';

alter table public.store_users enable row level security;
revoke all on public.store_users from anon, authenticated;
grant select on public.store_users to authenticated;

create or replace function public.current_store_owner_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select su.owner_id
  from public.store_users as su
  where su.auth_user_id = (select auth.uid())
    and su.is_active = true
  limit 1
$$;

create or replace function public.current_store_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select su.role
  from public.store_users as su
  where su.auth_user_id = (select auth.uid())
    and su.is_active = true
  limit 1
$$;

revoke all on function public.current_store_owner_id() from public;
revoke all on function public.current_store_role() from public;
grant execute on function public.current_store_owner_id() to authenticated;
grant execute on function public.current_store_role() to authenticated;

drop policy if exists "Users can read members in their store" on public.store_users;
create policy "Users can read members in their store"
  on public.store_users
  for select
  to authenticated
  using (
    auth_user_id = (select auth.uid())
    or (
      public.current_store_role() = 'owner'
      and owner_id = (select public.current_store_owner_id())
    )
  );

create table if not exists public.stock_products (
  owner_id uuid not null references auth.users(id) on delete cascade,
  sync_id uuid not null,
  data jsonb not null default '{}'::jsonb,
  deleted boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (owner_id, sync_id)
);

alter table public.stock_products enable row level security;

drop policy if exists "Users can manage their own stock products" on public.stock_products;
drop policy if exists "Store members can read stock products" on public.stock_products;
drop policy if exists "Owners and admins can insert stock products" on public.stock_products;
drop policy if exists "Owners and admins can update stock products" on public.stock_products;
drop policy if exists "Owners and admins can delete stock products" on public.stock_products;

create policy "Store members can read stock products"
  on public.stock_products
  for select
  to authenticated
  using (owner_id = (select public.current_store_owner_id()));

create policy "Owners and admins can insert stock products"
  on public.stock_products
  for insert
  to authenticated
  with check (
    owner_id = (select public.current_store_owner_id())
    and (select public.current_store_role()) in ('owner', 'admin')
  );

create policy "Owners and admins can update stock products"
  on public.stock_products
  for update
  to authenticated
  using (
    owner_id = (select public.current_store_owner_id())
    and (select public.current_store_role()) in ('owner', 'admin')
  )
  with check (
    owner_id = (select public.current_store_owner_id())
    and (select public.current_store_role()) in ('owner', 'admin')
  );

create policy "Owners and admins can delete stock products"
  on public.stock_products
  for delete
  to authenticated
  using (
    owner_id = (select public.current_store_owner_id())
    and (select public.current_store_role()) in ('owner', 'admin')
  );

grant select, insert, update, delete on public.stock_products to authenticated;

create or replace function public.set_stock_products_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists stock_products_updated_at on public.stock_products;
create trigger stock_products_updated_at
  before insert or update on public.stock_products
  for each row
  execute function public.set_stock_products_updated_at();
