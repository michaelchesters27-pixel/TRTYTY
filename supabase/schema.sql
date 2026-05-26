-- XAUUSD OB/FVG Sweep Auto Engine V1
-- Run this file once in a BRAND NEW Supabase project SQL editor.
-- The app uses Netlify functions with the Supabase service-role key.

create extension if not exists pgcrypto;

-- =========================================================
-- SETTINGS / ADMIN CONTROL
-- =========================================================
create table if not exists public.obfvg_settings (
  id uuid primary key default gen_random_uuid(),
  singleton_key text not null unique default 'default',
  symbol text not null default 'XAU/USD',
  mt5_symbol text not null default 'XAUUSD',
  bot_enabled boolean not null default true,
  auto_trading_enabled boolean not null default true,
  test_mode boolean not null default true,
  fixed_lot_size numeric not null default 0.01 check (fixed_lot_size >= 0.01 and fixed_lot_size <= 100),
  max_lot_cap numeric not null default 0.01 check (max_lot_cap >= 0.01 and max_lot_cap <= 100),
  max_trades_per_day integer not null default 1 check (max_trades_per_day >= 0 and max_trades_per_day <= 50),
  pending_expiry_minutes integer not null default 120 check (pending_expiry_minutes >= 5 and pending_expiry_minutes <= 1440),
  rr numeric not null default 0.8 check (rr >= 0.3 and rr <= 5.0),
  one_active_trade_only boolean not null default true,
  cooldown_after_trade_minutes integer not null default 30 check (cooldown_after_trade_minutes >= 0 and cooldown_after_trade_minutes <= 1440),
  scan_start_time text not null default '08:00',
  scan_end_time text not null default '17:00',
  enforce_trading_window boolean not null default false,
  sweep_mode text not null default 'NORMAL' check (sweep_mode in ('AGGRESSIVE','NORMAL','STRICT')),
  sweep_previous_day boolean not null default true,
  sweep_asian boolean not null default true,
  sweep_london boolean not null default true,
  sweep_recent_swing boolean not null default true,
  sl_buffer_mode text not null default 'NORMAL' check (sl_buffer_mode in ('OFF','NORMAL','WIDE')),
  magic_number bigint not null default 270528,
  updated_at timestamptz not null default now()
);

insert into public.obfvg_settings (singleton_key)
values ('default')
on conflict (singleton_key) do nothing;

-- =========================================================
-- SCAN LOGS
-- =========================================================
create table if not exists public.obfvg_scans (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  app_timezone text not null default 'Europe/London',
  local_date text,
  local_time text,
  local_hour integer,
  local_minute integer,
  symbol text not null,
  mt5_symbol text not null,
  state text not null,
  reason text,
  h1_bias text,
  h4_bias text,
  selected_direction text,
  setup_quality integer not null default 0,
  current_price numeric,
  raw jsonb not null default '{}'::jsonb
);

-- =========================================================
-- TRADE IDEAS / STRATEGY LOG
-- =========================================================
create table if not exists public.obfvg_ideas (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  app_timezone text not null default 'Europe/London',
  local_date text,
  local_time text,
  local_hour integer,
  local_minute integer,
  symbol text not null,
  mt5_symbol text not null,
  direction text not null check (direction in ('BUY','SELL')),
  order_type text not null check (order_type in ('BUY_STOP','SELL_STOP')),
  setup_quality integer not null default 0,
  status text not null default 'CREATED',
  outcome text,
  outcome_at timestamptz,
  h1_bias text,
  h4_bias text,
  sweep_mode text,
  sweep_source text,
  sweep_direction text,
  swept_level_price numeric,
  sweep_time text,
  sweep_distance numeric,
  displacement_followed boolean,
  fvg_created boolean,
  ob_found boolean,
  fvg_low numeric,
  fvg_high numeric,
  ob_low numeric,
  ob_high numeric,
  zone_low numeric,
  zone_high numeric,
  reaction_time text,
  sl_anchor_type text,
  sl_anchor_price numeric,
  sl_buffer_mode text,
  sl_buffer_amount numeric,
  entry numeric not null,
  stop_loss numeric not null,
  take_profit numeric not null,
  stop_distance numeric,
  rr numeric not null default 0.8,
  lot_size numeric not null default 0.01,
  max_lot_cap numeric not null default 0.01,
  expires_at timestamptz,
  bridge_trade_id uuid,
  mt5_ticket text,
  mt5_position_id text,
  triggered_at timestamptz,
  closed_at timestamptz,
  profit numeric,
  max_rr_reached numeric default 0,
  shadow_hit_1r boolean default false,
  shadow_hit_1_2r boolean default false,
  shadow_hit_1_5r boolean default false,
  no_buffer_sl_would_hit boolean,
  notes text,
  raw jsonb not null default '{}'::jsonb
);

-- =========================================================
-- MT5 BRIDGE QUEUE
-- =========================================================
create table if not exists public.obfvg_bridge_trade_ideas (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  source text not null default 'OBFVG_ENGINE',
  source_idea_id uuid references public.obfvg_ideas(id) on delete set null,
  symbol text not null default 'XAUUSD',
  side text not null check (side in ('BUY','SELL')),
  order_type text not null check (order_type in ('BUY_STOP','SELL_STOP')),
  entry numeric not null,
  stop_loss numeric not null,
  take_profit numeric not null,
  rr numeric not null default 0.8,
  lot_size numeric not null default 0.01,
  expiry_minutes integer not null default 120,
  expires_at timestamptz,
  magic_number bigint,
  status text not null default 'PENDING',
  seen_at timestamptz,
  accepted_at timestamptz,
  executed_at timestamptz,
  rejected_at timestamptz,
  expired_at timestamptz,
  closed_at timestamptz,
  ticket text,
  position_id text,
  executed_price numeric,
  executed_lot numeric,
  profit numeric,
  error_message text,
  raw jsonb not null default '{}'::jsonb
);

-- =========================================================
-- EXECUTION / DEBUG LOGS
-- =========================================================
create table if not exists public.obfvg_bridge_execution_logs (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  bridge_trade_id uuid references public.obfvg_bridge_trade_ideas(id) on delete set null,
  action text not null,
  message text,
  raw jsonb not null default '{}'::jsonb
);

-- =========================================================
-- INDEXES
-- =========================================================
create index if not exists obfvg_scans_created_at_idx on public.obfvg_scans (created_at desc);
create index if not exists obfvg_scans_state_idx on public.obfvg_scans (state);
create index if not exists obfvg_ideas_created_at_idx on public.obfvg_ideas (created_at desc);
create index if not exists obfvg_ideas_status_idx on public.obfvg_ideas (status);
create index if not exists obfvg_ideas_outcome_idx on public.obfvg_ideas (outcome);
create index if not exists obfvg_bridge_trade_ideas_created_at_idx on public.obfvg_bridge_trade_ideas (created_at desc);
create index if not exists obfvg_bridge_trade_ideas_status_idx on public.obfvg_bridge_trade_ideas (status);
create index if not exists obfvg_bridge_trade_ideas_source_idea_idx on public.obfvg_bridge_trade_ideas (source_idea_id);
create index if not exists obfvg_bridge_execution_logs_created_at_idx on public.obfvg_bridge_execution_logs (created_at desc);

-- =========================================================
-- Optional: keep RLS off. Netlify service role protects access.
-- =========================================================
alter table public.obfvg_settings disable row level security;
alter table public.obfvg_scans disable row level security;
alter table public.obfvg_ideas disable row level security;
alter table public.obfvg_bridge_trade_ideas disable row level security;
alter table public.obfvg_bridge_execution_logs disable row level security;
