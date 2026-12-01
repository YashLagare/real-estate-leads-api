-- Real Estate Leads API — Initial Database Schema & Atomic Upsert RPC
-- Run this migration in your Supabase SQL editor or via `supabase db push`.

create extension if not exists pgcrypto;

-- 1. Leads table
create table if not exists public.leads (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) > 0),
  phone text not null unique,
  email text,
  source text not null check (source in ('website', 'instagram', 'facebook', 'phone', 'referral')),
  budget numeric(14, 2) check (budget is null or budget >= 0),
  looking_for text,
  status text not null default 'new' check (
    status in ('new', 'contacted', 'qualified', 'closed_won', 'closed_lost')
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. Append-only agent & system notes table
create table if not exists public.lead_notes (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.leads(id) on delete cascade,
  content text not null check (char_length(btrim(content)) > 0),
  created_at timestamptz not null default now()
);

-- 3. Indexes for filtering & pagination at scale (thousands of leads)
create index if not exists idx_leads_created_at_desc
  on public.leads (created_at desc);

create index if not exists idx_leads_status_created_at_desc
  on public.leads (status, created_at desc);

create index if not exists idx_leads_source_created_at_desc
  on public.leads (source, created_at desc);

create index if not exists idx_leads_status_source_created_at_desc
  on public.leads (status, source, created_at desc);

create index if not exists idx_lead_notes_lead_id_created_at_asc
  on public.lead_notes (lead_id, created_at asc);

-- 4. Automatic updated_at maintenance
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_leads_set_updated_at on public.leads;
create trigger trg_leads_set_updated_at
  before update on public.leads
  for each row
  execute function public.set_updated_at();

-- 5. Row Level Security (RLS)
-- Enabled with no anon/authenticated policies so public Supabase keys cannot
-- read or mutate data directly; only the server-side service role key has access.
alter table public.leads enable row level security;
alter table public.lead_notes enable row level security;

-- 6. Atomic lead creation / duplicate merge RPC
-- Prevents race conditions on concurrent duplicate submissions and ensures
-- optional field backfill + audit note insertion happen in one transaction.
create or replace function public.create_or_merge_lead(
  p_name text,
  p_phone text,
  p_email text default null,
  p_source text default 'website',
  p_budget numeric default null,
  p_looking_for text default null,
  p_initial_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lead_id uuid;
  v_created boolean;
  v_note_text text;
  v_result jsonb;
begin
  v_note_text := nullif(btrim(p_initial_note), '');

  insert into public.leads (name, phone, email, source, budget, looking_for, status)
  values (
    btrim(p_name),
    p_phone,
    nullif(lower(btrim(p_email)), ''),
    p_source,
    p_budget,
    nullif(btrim(p_looking_for), ''),
    'new'
  )
  on conflict (phone) do update
  set
    email = coalesce(public.leads.email, excluded.email),
    budget = coalesce(public.leads.budget, excluded.budget),
    looking_for = coalesce(public.leads.looking_for, excluded.looking_for),
    updated_at = now()
  returning id, (xmax = 0)
  into v_lead_id, v_created;

  if v_created then
    if v_note_text is not null then
      insert into public.lead_notes (lead_id, content)
      values (v_lead_id, v_note_text);
    end if;
  else
    insert into public.lead_notes (lead_id, content)
    values (
      v_lead_id,
      case
        when v_note_text is not null then
          'Duplicate inquiry received from ' || p_source || ': ' || v_note_text
        else
          'Duplicate inquiry received from ' || p_source
      end
    );
  end if;

  select jsonb_build_object(
    'created', v_created,
    'lead', jsonb_build_object(
      'id', l.id,
      'name', l.name,
      'phone', l.phone,
      'email', l.email,
      'source', l.source,
      'budget', l.budget,
      'looking_for', l.looking_for,
      'status', l.status,
      'created_at', l.created_at,
      'updated_at', l.updated_at,
      'notes', coalesce(
        (
          select jsonb_agg(
            jsonb_build_object(
              'id', n.id,
              'content', n.content,
              'created_at', n.created_at
            )
            order by n.created_at asc
          )
          from public.lead_notes n
          where n.lead_id = l.id
        ),
        '[]'::jsonb
      )
    )
  )
  into v_result
  from public.leads l
  where l.id = v_lead_id;

  return v_result;
end;
$$;
