begin;

create table caissa_online_private.chronicles_revision (
  tournament_id uuid not null,
  revision integer not null check (revision > 0),
  digest text not null check (digest ~ '^[a-f0-9]{64}$'),
  completed_at timestamptz not null,
  captured_at timestamptz not null,
  snapshot jsonb not null,
  predecessor integer,
  correction_id text,
  correction_actor text,
  correction_reason text,
  correction_evidence text,
  primary key (tournament_id, revision),
  unique (tournament_id, correction_id),
  foreign key (tournament_id, predecessor)
    references caissa_online_private.chronicles_revision (tournament_id, revision),
  check (jsonb_typeof(snapshot) = 'object'
    and snapshot ?& array['tournamentId', 'revision', 'inputDigest', 'podium']
    and snapshot->>'tournamentId' is not distinct from tournament_id::text
    and snapshot->>'revision' is not distinct from revision::text
    and snapshot->>'inputDigest' is not distinct from digest
    and snapshot->'podium' = 'null'::jsonb),
  check (
    (revision = 1 and predecessor is null and correction_id is null and correction_actor is null
      and correction_reason is null and correction_evidence is null)
    or (revision > 1 and predecessor is not null and predecessor = revision - 1
      and correction_id is not null and correction_actor is not null
      and correction_reason is not null and correction_evidence is not null)
  )
);

create table caissa_online_private.chronicles_current (
  tournament_id uuid primary key,
  revision integer not null,
  foreign key (tournament_id, revision)
    references caissa_online_private.chronicles_revision (tournament_id, revision)
);

create index chronicles_revision_archive_idx
  on caissa_online_private.chronicles_revision (completed_at desc, tournament_id desc);
create index chronicles_revision_registrations_idx
  on caissa_online_private.chronicles_revision using gin ((snapshot->'registrations') jsonb_path_ops);

alter table caissa_online_private.chronicles_revision enable row level security;
alter table caissa_online_private.chronicles_current enable row level security;
revoke all on caissa_online_private.chronicles_revision, caissa_online_private.chronicles_current
  from public, anon, authenticated, service_role;
grant select, insert on caissa_online_private.chronicles_revision to service_role;
grant select, insert, update on caissa_online_private.chronicles_current to service_role;

commit;
