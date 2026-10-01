-- Run this in Supabase SQL Editor.
create table if not exists public.finance_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.finance_profiles enable row level security;
drop policy if exists "Users can read own finance profile" on public.finance_profiles;
create policy "Users can read own finance profile" on public.finance_profiles for select using (auth.uid() = id);
drop policy if exists "Users can insert own finance profile" on public.finance_profiles;
create policy "Users can insert own finance profile" on public.finance_profiles for insert with check (auth.uid() = id);
drop policy if exists "Users can update own finance profile" on public.finance_profiles;
create policy "Users can update own finance profile" on public.finance_profiles for update using (auth.uid() = id) with check (auth.uid() = id);
