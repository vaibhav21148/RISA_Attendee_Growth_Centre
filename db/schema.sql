-- CampusFest Growth Center schema (Postgres / Supabase)
-- Source tables mirror the RISA Attendee dataset 1:1 (column names unchanged).
-- App tables hold editable plans, tasks and the audit log.

drop table if exists chat_messages, change_log, tasks, campaign_settings, settings, team, meta,
  checkins, registration_history, registrations, lead_interactions, people,
  campaign_daily, campaigns, targets, event, field_guide, data_quality cascade;

-- ---------- source tables (RISA dataset) ----------
create table event (
  event_name text primary key,
  history_start date not null,
  history_end date not null,
  event_starts_at timestamptz not null,
  event_ends_at timestamptz not null,
  timezone text not null,
  currency text not null,
  fictional boolean not null
);

create table targets (
  effective_at timestamptz primary key,
  identified_external_people_goal integer not null,
  registration_goal integer not null,
  unique_external_visitors_goal integer not null,
  marketing_budget_inr integer not null,
  target_version text not null
);

create table campaigns (
  campaign_id text primary key,
  campaign_name text not null,
  channel text not null,
  target_audience text,
  objective text,
  owner_id text not null,
  owner_name text not null,
  created_at timestamptz,
  planned_start_at timestamptz,
  planned_end_at timestamptz
);

create table campaign_daily (
  activity_id text primary key,
  campaign_id text not null references campaigns(campaign_id) on update cascade,
  campaign_name text not null,
  owner_id text,
  owner_name text,
  activity_date date not null,
  impressions integer not null default 0,
  clicks integer not null default 0,
  reported_reach integer not null default 0,
  landing_page_sessions integer not null default 0,
  registration_starts integer not null default 0,
  marketing_spend_inr integer not null default 0,
  platform text
);
create index on campaign_daily (campaign_id, activity_date);

create table people (
  person_id text primary key,
  person_name text,
  person_type text not null,
  first_seen_at timestamptz not null,
  first_touch_source text,
  first_campaign_id text,
  first_campaign_name text,
  owner_id text,
  owner_name text
);

create table lead_interactions (
  interaction_id text primary key,
  person_id text not null,
  person_name text,
  campaign_id text,
  campaign_name text,
  owner_id text,
  owner_name text,
  occurred_at timestamptz not null,
  event_type text not null,
  detail text
);
create index on lead_interactions (event_type);

create table registrations (
  registration_id text primary key,
  person_id text not null,
  person_name text,
  campaign_id text,
  campaign_name text,
  owner_id text,
  owner_name text,
  registered_at timestamptz not null
);

create table registration_history (
  history_id text primary key,
  registration_id text not null,
  person_id text not null,
  person_name text,
  campaign_id text,
  campaign_name text,
  owner_id text,
  owner_name text,
  effective_at timestamptz not null,
  status text not null
);

create table checkins (
  event_id text primary key,
  person_id text not null,
  person_name text,
  registration_id text,
  campaign_id text,
  campaign_name text,
  owner_id text,
  owner_name text,
  occurred_at timestamptz not null,
  result text not null,
  verification text not null,
  source text
);

create table field_guide (
  source_table text,
  field text,
  data_type text,
  meaning text,
  primary key (source_table, field)
);

-- what the importer removed / noticed, so the copilot can explain data quality
create table data_quality (
  source_table text,
  issue text,
  rows_affected integer,
  detail text
);

-- ---------- app tables ----------
create table meta (key text primary key, value text not null);

create table team (
  owner_id text primary key,
  owner_name text not null,
  role text
);

-- editable planning assumptions and thresholds (all labelled as assumptions in the UI)
create table settings (
  key text primary key,
  value numeric not null,
  label text not null,
  source text not null   -- 'deck' | 'dataset' | 'assumption'
);

create table campaign_settings (
  campaign_id text primary key references campaigns(campaign_id) on delete cascade,
  status text not null default 'active' check (status in ('planned','active','paused','stopped')),
  budget_inr integer,          -- allocated budget (editable)
  notes text,
  updated_at timestamptz not null default now()
);

create table tasks (
  id serial primary key,
  title text not null,
  description text,
  campaign_id text references campaigns(campaign_id) on delete set null,
  owner_id text references team(owner_id) on delete set null,
  due_date date,
  status text not null default 'todo' check (status in ('todo','in_progress','blocked','done')),
  priority text not null default 'medium' check (priority in ('low','medium','high')),
  source text not null default 'manual' check (source in ('manual','copilot')),
  rationale text,              -- evidence behind a copilot-created task
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table change_log (
  id serial primary key,
  at timestamptz not null default now(),
  actor text not null,         -- 'user' | 'copilot' | 'import'
  entity text not null,
  entity_id text,
  action text not null,
  detail jsonb
);

create table chat_messages (
  id serial primary key,
  session_id text not null,
  role text not null check (role in ('user','assistant')),
  content text not null,
  as_of date,
  trace jsonb,
  drafts jsonb,
  draft_status jsonb,          -- {draft_id: 'confirmed' | 'dismissed'}
  created_at timestamptz not null default now()
);
create index on chat_messages (session_id, id);
