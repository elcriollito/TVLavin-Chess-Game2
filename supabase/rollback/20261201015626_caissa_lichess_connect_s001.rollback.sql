-- Preview/development rollback only. Do not execute against production without owner approval.
drop table if exists public.caissa_external_games;
drop table if exists public.caissa_lichess_connections;
drop table if exists public.caissa_lichess_oauth_transactions;
