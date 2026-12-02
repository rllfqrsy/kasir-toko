-- Run this once in Supabase Dashboard > SQL Editor.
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
create policy "Users can manage their own stock products"
  on public.stock_products
  for all
  to authenticated
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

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
