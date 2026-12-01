-- CAISSA Lichess Connect S001. Server-only OAuth material and external-game metadata.
-- This migration is prepared for isolated development/preview databases only.

create table public.caissa_lichess_oauth_transactions (
  state_hash text primary key check (state_hash ~ '^[a-f0-9]{64}$'),
  clerk_user_id text not null check (clerk_user_id ~ '^user_[A-Za-z0-9]{1,128}$'),
  verifier_ciphertext text not null,
  verifier_iv text not null,
  verifier_tag text not null,
  return_path text not null default '/online' check (return_path ~ '^/online(?:[/?#].*)?$'),
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  check (expires_at > created_at and expires_at <= created_at + interval '15 minutes')
);

create index caissa_lichess_oauth_transactions_expiry_idx
  on public.caissa_lichess_oauth_transactions (expires_at)
  where consumed_at is null;

create table public.caissa_lichess_connections (
  clerk_user_id text primary key check (clerk_user_id ~ '^user_[A-Za-z0-9]{1,128}$'),
  lichess_user_id text not null unique check (lichess_user_id ~ '^[a-z0-9_-]{1,64}$'),
  lichess_username text not null check (char_length(lichess_username) between 1 and 64),
  token_ciphertext text not null,
  token_iv text not null,
  token_tag text not null,
  token_scopes text[] not null default '{}',
  token_expires_at timestamptz,
  profile jsonb not null default '{}'::jsonb,
  status text not null default 'connected' check (status in ('connected', 'revoked', 'error')),
  connected_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  disconnected_at timestamptz,
  version bigint not null default 1 check (version > 0)
);

create index caissa_lichess_connections_status_idx
  on public.caissa_lichess_connections (status, updated_at desc);

create table public.caissa_external_games (
  clerk_user_id text not null check (clerk_user_id ~ '^user_[A-Za-z0-9]{1,128}$'),
  provider text not null check (provider = 'lichess'),
  external_game_id text not null check (external_game_id ~ '^[A-Za-z0-9]{8,16}$'),
  status text not null check (status in ('active', 'completed', 'aborted')),
  opponent_name text,
  player_color text check (player_color in ('white', 'black')),
  rated boolean not null default false,
  speed text,
  result text,
  opening_name text,
  pgn text,
  source_url text not null check (source_url ~ '^https://lichess\.org/[A-Za-z0-9]{8,16}$'),
  started_at timestamptz,
  finished_at timestamptz,
  imported_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  primary key (clerk_user_id, provider, external_game_id)
);

create index caissa_external_games_history_idx
  on public.caissa_external_games (clerk_user_id, finished_at desc nulls last, started_at desc nulls last);

alter table public.caissa_lichess_oauth_transactions enable row level security;
alter table public.caissa_lichess_oauth_transactions force row level security;
alter table public.caissa_lichess_connections enable row level security;
alter table public.caissa_lichess_connections force row level security;
alter table public.caissa_external_games enable row level security;
alter table public.caissa_external_games force row level security;

revoke all on table public.caissa_lichess_oauth_transactions from public, anon, authenticated;
revoke all on table public.caissa_lichess_connections from public, anon, authenticated;
revoke all on table public.caissa_external_games from public, anon, authenticated;
grant select, insert, update, delete on table public.caissa_lichess_oauth_transactions to service_role;
grant select, insert, update, delete on table public.caissa_lichess_connections to service_role;
grant select, insert, update, delete on table public.caissa_external_games to service_role;

comment on table public.caissa_lichess_connections is
  'Server-only encrypted Lichess OAuth connections. Never expose through the Data API.';
comment on table public.caissa_external_games is
  'Provider-separated external game metadata; never contributes to CAISSA ratings or tournaments.';
