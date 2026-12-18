-- Initial schema for Blog Outline Agent. Applied by .github/workflows/supabase-migrations.yml
-- (or paste into the Supabase SQL editor). Safe to re-run: every statement is idempotent.
-- All access happens server-side with the service role key. RLS is enabled with
-- no policies, so the anon/publishable key can read or write nothing.

create extension if not exists pgcrypto;

create table if not exists projects (
  id uuid primary key default gen_random_uuid(),
  url text not null,
  domain text not null unique,
  status text not null default 'new',  -- new|exploring|researching|planning|outlining|reviewing|ready|error
  profile jsonb,
  research jsonb,
  plan jsonb,
  state jsonb not null default '{}'::jsonb,  -- per-phase progress (pages read, topics searched, ...) so a run can resume
  error text,                                -- last error shown to the user; cleared on the next successful step
  lock_until timestamptz,                    -- short lease so two tabs can't run the same step at once
  total_input_tokens int not null default 0,
  total_output_tokens int not null default 0,
  total_ai_calls int not null default 0,
  total_search_calls int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists outlines (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references projects(id) on delete cascade,
  category text not null,
  article_index int not null,   -- 0..8
  title text not null,
  content jsonb not null,
  status text not null default 'pending',  -- pending|approved|disapproved|rewriting
  version int not null default 1,
  review jsonb,                            -- scores + weakness
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, article_index)
);

create table if not exists outline_versions (
  id uuid primary key default gen_random_uuid(),
  outline_id uuid references outlines(id) on delete cascade,
  version int not null,
  content jsonb not null,
  instructions text,
  created_at timestamptz not null default now()
);

create table if not exists agent_logs (
  id bigserial primary key,
  project_id uuid references projects(id) on delete cascade,
  phase text not null,
  message text not null,
  detail jsonb,
  input_tokens int,
  output_tokens int,
  ai_calls int not null default 0,
  created_at timestamptz not null default now()
);

-- Simple rate limiting for the public link (counts recent actions per IP).
create table if not exists rate_events (
  id bigserial primary key,
  ip text not null,
  action text not null,
  created_at timestamptz not null default now()
);

create index if not exists outlines_project_idx on outlines(project_id);
create index if not exists agent_logs_project_idx on agent_logs(project_id, id);
create index if not exists outline_versions_outline_idx on outline_versions(outline_id);
create index if not exists rate_events_lookup_idx on rate_events(ip, action, created_at);

-- Keep updated_at honest.
create or replace function set_updated_at() returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

drop trigger if exists projects_updated_at on projects;
create trigger projects_updated_at before update on projects
  for each row execute function set_updated_at();

drop trigger if exists outlines_updated_at on outlines;
create trigger outlines_updated_at before update on outlines
  for each row execute function set_updated_at();

-- Atomic token/cost counters (outline calls run in parallel, so no read-modify-write).
create or replace function add_project_usage(
  p_id uuid, p_input int, p_output int, p_calls int, p_searches int
) returns void language sql as $$
  update projects
     set total_input_tokens  = total_input_tokens  + coalesce(p_input, 0),
         total_output_tokens = total_output_tokens + coalesce(p_output, 0),
         total_ai_calls      = total_ai_calls      + coalesce(p_calls, 0),
         total_search_calls  = total_search_calls  + coalesce(p_searches, 0)
   where id = p_id;
$$;

alter table projects enable row level security;
alter table outlines enable row level security;
alter table outline_versions enable row level security;
alter table agent_logs enable row level security;
alter table rate_events enable row level security;

revoke execute on function add_project_usage(uuid, int, int, int, int) from public, anon, authenticated;

-- Make the Supabase API pick up the new tables immediately.
notify pgrst, 'reload schema';
