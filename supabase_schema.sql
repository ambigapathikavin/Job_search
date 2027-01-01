-- Run this once in Supabase SQL Editor (https://supabase.com/dashboard -> SQL Editor)
-- Creates 2 simple tables used by Referral Studio for 100% persistent free cloud sync.

create table if not exists public.rs_state (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.rs_files (
  stored_name text primary key,
  original_name text not null,
  mime_type text not null default 'application/pdf',
  size_bytes integer not null default 0,
  content_base64 text not null,
  created_at timestamptz not null default now()
);

-- Keep tables private to service_role only (no public anon access)
alter table public.rs_state enable row level security;
alter table public.rs_files enable row level security;

-- Grant explicit access to service_role
grant usage on schema public to service_role;
grant select, insert, update, delete on public.rs_state, public.rs_files to service_role;
