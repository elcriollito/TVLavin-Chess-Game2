begin;
set local lock_timeout = '5s';
select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('scanner-public-image-project', 0));
do $gate$
begin
  if obj_description(to_regclass('public.scanner_public_image_upload_grants'),'pg_class') is distinct from 'CAISSA 20261224010100 staged' then
    raise exception 'SCANNER_HOLD_DIVERGENT_SCHEMA_03';
  end if;
end $gate$;


-- Uploaded evidence that never reached an immutable feedback binding must not
-- consume the short-lived active-upload count forever. Its row and private
-- object remain intact for an idempotent feedback retry and still count toward
-- byte quotas until lifecycle cleanup removes them.

-- A withdrawal is a visibility hold. Only the verified storage cleanup
-- process may later record deletion. No public API can release these bytes.
alter table public.scanner_public_image_upload_grants
  add column storage_write_started_at timestamptz,
  add column storage_deleted_at timestamptz,
  add constraint scanner_deletion_requires_revocation
    check (storage_deleted_at is null or status = 'revoked');

-- A crash between object creation and completion leaves an uncertain write.
-- Mark the claim before external I/O and keep the marker across retries.
update public.scanner_public_image_upload_grants
  set storage_write_started_at = coalesce(uploaded_at, created_at)
  where status <> 'reserved';
create function public.scanner_mark_storage_attempt() returns trigger
language plpgsql security invoker set search_path = pg_catalog as $$
begin
  new.storage_write_started_at := coalesce(new.storage_write_started_at, clock_timestamp());
  return new;
end $$;
revoke all on function public.scanner_mark_storage_attempt() from public, anon, authenticated, service_role;
create trigger scanner_record_attempt before insert or update
  on public.scanner_public_image_upload_grants
  for each row when (new.status in ('uploading','uploaded','bound'))
  execute function public.scanner_mark_storage_attempt();

-- Reject new evidence while an account is locked. Do not block withdrawal
-- or expiration when the account is under erasure review.
create trigger caissa_account_write_barrier before insert
  on public.scanner_public_consent_records
  for each row execute function public.caissa_account_write_barrier('submitted_by');
create trigger caissa_account_write_barrier before insert or update
  on public.scanner_public_image_upload_grants
  for each row when (new.status in ('reserved','uploading','uploaded','bound'))
  execute function public.caissa_account_write_barrier('submitted_by');

create or replace function public.reserve_scanner_public_image_upload_v04(
  p_user_id uuid,
  p_upload_id uuid,
  p_scan_id uuid,
  p_feedback_id uuid,
  p_purpose text,
  p_consent_version text,
  p_consent_source text,
  p_rights_attestation text,
  p_image_hash text,
  p_byte_size bigint,
  p_content_type text,
  p_ttl_seconds integer,
  p_user_max_active_uploads integer,
  p_user_max_bytes bigint,
  p_project_max_bytes bigint
) returns table(accepted boolean, duplicate boolean, upload_id uuid, expires_at timestamptz, object_key text)
language plpgsql security definer set search_path = pg_catalog as $$
declare
  v_existing public.scanner_public_image_upload_grants;
  v_expires timestamptz;
  v_object_key text;
  v_user_count bigint;
  v_user_bytes bigint;
  v_project_bytes bigint;
begin
  if p_user_id is null or p_upload_id is null or p_scan_id is null then
    raise exception 'IMAGE_CONSENT_IDENTIFIERS_REQUIRED';
  end if;
  if p_ttl_seconds is null or p_user_max_active_uploads is null
    or p_user_max_bytes is null or p_project_max_bytes is null
    or p_ttl_seconds < 60 or p_ttl_seconds > 3600
    or p_user_max_active_uploads < 1 or p_user_max_active_uploads > 100
    or p_user_max_bytes < 1 or p_project_max_bytes < 1 then
    raise exception 'IMAGE_GOVERNANCE_CONFIG_INVALID';
  end if;
  if p_image_hash is null or p_byte_size is null or p_content_type is null
    or p_purpose is distinct from 'scanner-photo-improvement-review'
    or p_consent_version is distinct from 'caissa-scanner-image-review-consent/1'
    or p_consent_source is distinct from 'scanner-review-consent-panel'
    or p_rights_attestation is distinct from 'I_HAVE_RIGHTS_TO_SHARE_FOR_PRIVATE_REVIEW'
    or p_image_hash !~ '^[A-F0-9]{64}$'
    or p_byte_size < 1 or p_byte_size > 12000000
    or p_content_type not in ('image/jpeg','image/png','image/webp') then
    raise exception 'IMAGE_CONSENT_CONTRACT_INVALID';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('scanner-public-image-project', 0));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('scanner-public-image-user:' || p_user_id::text, 0));
  if exists (select from public.scanner_public_scans s where s.scan_id=p_scan_id
        and (s.submitted_by is distinct from p_user_id or s.image_hash is distinct from p_image_hash))
    or exists (select from public.scanner_public_image_upload_grants g where g.scan_id=p_scan_id
        and (g.submitted_by<>p_user_id or g.image_hash<>p_image_hash))
    or exists (select from public.scanner_public_consent_records c where c.scan_id=p_scan_id
        and c.submitted_by<>p_user_id)
    then raise exception 'SCAN_OWNER_OR_HASH_INVALID'; end if;
  -- No grant may appropriate a historical results-only feedback ID.
  if exists (select from public.scanner_public_feedback_raw f where f.feedback_id=p_feedback_id
      and not exists (select from public.scanner_public_image_upload_grants g
        where g.feedback_id=f.feedback_id and g.submitted_by=f.submitted_by and g.submitted_by=p_user_id
          and g.scan_id=p_scan_id and g.status='bound' and g.storage_reference=f.image_storage_reference))
    then raise exception 'IMAGE_UPLOAD_IMMUTABLE_CONFLICT'; end if;
  v_expires := clock_timestamp() + pg_catalog.make_interval(secs => p_ttl_seconds);

  update public.scanner_public_image_upload_grants as expired_grant
  set status = 'expired',
      failure_code = coalesce(expired_grant.failure_code, 'IMAGE_UPLOAD_GRANT_EXPIRED')
  where expired_grant.expires_at <= now()
    and expired_grant.status in ('reserved','uploading');

  select * into v_existing from public.scanner_public_image_upload_grants
    where scanner_public_image_upload_grants.upload_id = p_upload_id
       or (scanner_public_image_upload_grants.submitted_by = p_user_id
         and scanner_public_image_upload_grants.scan_id = p_scan_id
         and scanner_public_image_upload_grants.consent_version = p_consent_version)
    for update;
  if found then
    if v_existing.submitted_by <> p_user_id
      or v_existing.scan_id <> p_scan_id
      or v_existing.feedback_id is distinct from p_feedback_id
      or v_existing.purpose <> p_purpose
      or v_existing.consent_version <> p_consent_version
      or v_existing.consent_source <> p_consent_source
      or v_existing.rights_attestation <> p_rights_attestation
      or v_existing.image_hash <> p_image_hash
      or v_existing.byte_size <> p_byte_size
      or v_existing.content_type <> p_content_type then
      raise exception 'IMAGE_UPLOAD_IMMUTABLE_CONFLICT';
    end if;
    if v_existing.status = 'revoked' or not exists (
      select from public.scanner_public_consent_records r where r.upload_id=v_existing.upload_id
        and r.permission='original-photo' and r.withdrawn_at is null) then
      raise exception 'IMAGE_UPLOAD_GRANT_INACTIVE';
    end if;
    if v_existing.status = 'bound' then
      -- An existing bound grant is a receipt, not a new transfer window.
      return query select true, true, v_existing.upload_id, null::timestamptz, v_existing.object_key;
      return;
    end if;
    if v_existing.status = 'uploaded' and v_existing.storage_reference is not null then
      if v_existing.expires_at <= now() then
        select count(*) into v_user_count from public.scanner_public_image_upload_grants as active
          where active.submitted_by = p_user_id and active.expires_at > now()
            and active.status in ('reserved','uploading','uploaded');
        if v_user_count >= p_user_max_active_uploads then
          raise exception 'IMAGE_USER_COUNT_QUOTA_EXCEEDED';
        end if;
        update public.scanner_public_image_upload_grants as retry_grant
          set expires_at = v_expires
          where retry_grant.upload_id = v_existing.upload_id;
        v_existing.expires_at := v_expires;
      end if;
      return query select true, true, v_existing.upload_id, v_existing.expires_at, v_existing.object_key;
      return;
    end if;
    if v_existing.status in ('failed','expired') or v_existing.expires_at <= now() then
      select
        count(*) filter (where retry_grant.status in ('reserved','uploading','uploaded')
          and retry_grant.expires_at > now()),
        coalesce(sum(retry_grant.byte_size) filter
          (where (retry_grant.status in ('reserved','uploading','uploaded','bound') or (retry_grant.storage_write_started_at is not null
            and retry_grant.storage_deleted_at is null))), 0)
      into v_user_count, v_user_bytes
      from public.scanner_public_image_upload_grants as retry_grant
      where retry_grant.submitted_by = p_user_id
        and retry_grant.upload_id <> v_existing.upload_id;
      select coalesce(sum(retry_grant.byte_size), 0) into v_project_bytes
        from public.scanner_public_image_upload_grants as retry_grant
        where retry_grant.upload_id <> v_existing.upload_id
          and (retry_grant.status in ('reserved','uploading','uploaded','bound') or (retry_grant.storage_write_started_at is not null
            and retry_grant.storage_deleted_at is null));
      if v_user_count >= p_user_max_active_uploads then raise exception 'IMAGE_USER_COUNT_QUOTA_EXCEEDED'; end if;
      if v_user_bytes + p_byte_size > p_user_max_bytes then raise exception 'IMAGE_USER_BYTES_QUOTA_EXCEEDED'; end if;
      if v_project_bytes + p_byte_size > p_project_max_bytes then raise exception 'IMAGE_PROJECT_BYTES_QUOTA_EXCEEDED'; end if;
      update public.scanner_public_image_upload_grants as retry_grant set
        status = 'reserved', expires_at = v_expires, storage_reference = null,
        uploaded_at = null, bound_at = null, failure_code = null
        where retry_grant.upload_id = v_existing.upload_id;
      return query select true, false, v_existing.upload_id, v_expires, v_existing.object_key;
      return;
    end if;
    return query select true, true, v_existing.upload_id, v_existing.expires_at, v_existing.object_key;
    return;
  end if;

  select
    count(*) filter (where grant_row.status in ('reserved','uploading','uploaded')
      and grant_row.expires_at > now()),
    coalesce(sum(grant_row.byte_size) filter
      (where (grant_row.status in ('reserved','uploading','uploaded','bound') or (grant_row.storage_write_started_at is not null
            and grant_row.storage_deleted_at is null))), 0)
  into v_user_count, v_user_bytes
  from public.scanner_public_image_upload_grants as grant_row
  where grant_row.submitted_by = p_user_id;
  select coalesce(sum(grant_row.byte_size), 0) into v_project_bytes
    from public.scanner_public_image_upload_grants as grant_row
    where (grant_row.status in ('reserved','uploading','uploaded','bound') or (grant_row.storage_write_started_at is not null
            and grant_row.storage_deleted_at is null));
  if v_user_count >= p_user_max_active_uploads then raise exception 'IMAGE_USER_COUNT_QUOTA_EXCEEDED'; end if;
  if v_user_bytes + p_byte_size > p_user_max_bytes then raise exception 'IMAGE_USER_BYTES_QUOTA_EXCEEDED'; end if;
  if v_project_bytes + p_byte_size > p_project_max_bytes then raise exception 'IMAGE_PROJECT_BYTES_QUOTA_EXCEEDED'; end if;

  v_object_key := p_user_id::text || '/' || left(p_image_hash, 2) || '/' || p_image_hash;
  insert into public.scanner_public_image_upload_grants(
    upload_id, feedback_id, scan_id, submitted_by, expires_at, purpose, consent_version,
    consent_source, rights_attestation, image_hash, byte_size, content_type, object_key
  ) values (
    p_upload_id, p_feedback_id, p_scan_id, p_user_id, v_expires, p_purpose, p_consent_version,
    p_consent_source, p_rights_attestation, p_image_hash, p_byte_size, p_content_type, v_object_key
  );
  insert into public.scanner_public_consent_records(
    consent_id, submitted_by, scan_id, upload_id, permission, purpose,
    consent_version, choice, consent_source, metadata
  ) values (
    pg_catalog.gen_random_uuid(), p_user_id, p_scan_id, p_upload_id, 'original-photo',
    p_purpose, p_consent_version, true, p_consent_source,
    pg_catalog.jsonb_build_object('rightsAttestation', p_rights_attestation)
  );
  return query select true, false, p_upload_id, v_expires, v_object_key;
end $$;

revoke all on function public.reserve_scanner_public_image_upload_v04(uuid,uuid,uuid,uuid,text,text,text,text,text,bigint,text,integer,integer,bigint,bigint) from public, anon, authenticated, service_role;
grant execute on function public.reserve_scanner_public_image_upload_v04(uuid,uuid,uuid,uuid,text,text,text,text,text,bigint,text,integer,integer,bigint,bigint) to service_role;

-- Preserve the v03 signature, with only one quota and revocation policy.
create or replace function public.reserve_scanner_public_image_upload_v03(
  p_user_id uuid,
  p_upload_id uuid,
  p_scan_id uuid,
  p_feedback_id uuid,
  p_purpose text,
  p_consent_version text,
  p_consent_source text,
  p_rights_attestation text,
  p_image_hash text,
  p_byte_size bigint,
  p_content_type text,
  p_ttl_seconds integer,
  p_user_max_active_uploads integer,
  p_user_max_bytes bigint,
  p_project_max_bytes bigint
) returns table(accepted boolean, duplicate boolean, upload_id uuid, expires_at timestamptz, object_key text)
language sql security invoker set search_path = pg_catalog as $$
  select * from public.reserve_scanner_public_image_upload_v04(
    $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
$$;

-- Extend the existing Account Control hold to standalone photo contributions.
create or replace function public.caissa_account_scanner_public_evidence_count(p_user_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select (
    (select pg_catalog.count(*) from public.scanner_public_scans s
      where s.submitted_by=p_user_id)
    + (select pg_catalog.count(*) from public.scanner_public_feedback_raw f
      where f.submitted_by=p_user_id)
    + (select pg_catalog.count(*) from public.scanner_feedback_certifications c
      join public.scanner_public_feedback_raw f on f.feedback_id=c.feedback_id
      where c.certified_by=p_user_id or f.submitted_by=p_user_id)
    + (select pg_catalog.count(*) from public.scanner_feedback_review_audit a
      join public.scanner_public_feedback_raw f on f.feedback_id=a.feedback_id
      where a.reviewer_id=p_user_id or f.submitted_by=p_user_id)
    + (select pg_catalog.count(*) from public.scanner_public_image_upload_grants g
      where g.submitted_by=p_user_id)
    + (select pg_catalog.count(*) from public.scanner_public_consent_records r
      where r.submitted_by=p_user_id)
  )::integer;
$$;

create or replace function public.caissa_account_storage_reference_count(p_user_id uuid)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_count integer:=0; v_public_count integer:=0;
begin
  if pg_catalog.to_regclass('public.scanner_beta_scans') is not null then
    execute 'select count(*)::integer from public.scanner_beta_scans where user_id=$1 and nullif(btrim(image_storage_reference),'''') is not null'
      into v_count using p_user_id;
  end if;
  select pg_catalog.count(*)::integer into v_public_count
  from public.scanner_public_feedback_raw f
  where f.submitted_by=p_user_id
    and nullif(pg_catalog.btrim(f.image_storage_reference),'') is not null;
  return v_count+v_public_count+(select pg_catalog.count(*)::integer
    from public.scanner_public_image_upload_grants g
    where g.submitted_by=p_user_id and g.storage_write_started_at is not null
      and g.storage_deleted_at is null and not exists (
        select 1 from public.scanner_public_feedback_raw f
        where f.submitted_by=p_user_id and f.feedback_id=g.feedback_id
          and nullif(pg_catalog.btrim(f.image_storage_reference),'') is not null
      ));
end;
$$;

-- Use the same evidence decision for the account dialog and the deletion lock.
create or replace function public.caissa_account_control_summary(
  p_user_id uuid,
  p_binding_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_binding public.identity_bindings%rowtype;
  v_state text;
  v_conflict boolean;
  v_active_entitlements integer;
  v_puzzle_progress integer := 0;
  v_puzzle_attempts integer := 0;
  v_library_positions integer := 0;
  v_library_collections integer := 0;
  v_opening_repertoires integer := 0;
  v_scanner_legacy_records integer := 0;
  v_scanner_legacy_feedback integer := 0;
  v_scanner_legacy_failures integer := 0;
  v_scanner_legacy_corrections integer := 0;
  v_scanner_public_scans integer := 0;
  v_scanner_public_feedback integer := 0;
  v_scanner_public_certifications integer := 0;
  v_scanner_public_review_events integer := 0;
  v_scanner_public_evidence integer := 0;
  v_mentor_results integer := 0;
  v_beta_activity integer := 0;
  v_player_album_entitlements integer := 0;
  v_identity_enrollment_decisions integer := 0;
  v_storage_references integer := 0;
  v_active_economic_work boolean := false;
begin
  select b.* into v_binding
  from public.identity_bindings b
  where b.id=p_binding_id and b.user_id=p_user_id
    and b.provider='clerk' and b.status='ACTIVE';
  if v_binding.id is null then raise exception 'CAISSA_ACCOUNT_OWNERSHIP_REQUIRED'; end if;

  select s.state into v_state from public.caissa_account_states s where s.user_id=p_user_id;
  select public.caissa_account_identity_has_blocking_state(p_user_id) or exists (
    select 1 from public.caissa_identity_ownership_reviews r
    where r.user_id=p_user_id and r.status in ('REVIEW_REQUIRED','QUARANTINED','REVOKED')
  ) into v_conflict;

  v_active_entitlements := public.caissa_account_active_entitlement_count(p_user_id);
  v_storage_references := public.caissa_account_storage_reference_count(p_user_id);
  v_active_economic_work := public.caissa_account_has_active_economic_work(p_user_id);

  if pg_catalog.to_regclass('public.puzzle_training_progress') is not null then
    execute 'select count(*)::integer from public.puzzle_training_progress where user_id=$1'
      into v_puzzle_progress using p_user_id;
  end if;
  if pg_catalog.to_regclass('public.puzzle_training_attempts') is not null then
    execute 'select count(*)::integer from public.puzzle_training_attempts where user_id=$1'
      into v_puzzle_attempts using p_user_id;
  end if;
  if pg_catalog.to_regclass('public.library_positions') is not null then
    execute 'select count(*)::integer from public.library_positions where user_id=$1'
      into v_library_positions using p_user_id;
  end if;
  if pg_catalog.to_regclass('public.library_collections') is not null then
    execute 'select count(*)::integer from public.library_collections where user_id=$1'
      into v_library_collections using p_user_id;
  end if;
  if pg_catalog.to_regclass('public.opening_repertoires') is not null then
    execute 'select count(*)::integer from public.opening_repertoires where user_id=$1'
      into v_opening_repertoires using p_user_id;
  end if;
  if pg_catalog.to_regclass('public.scanner_beta_scans') is not null then
    execute 'select count(*)::integer from public.scanner_beta_scans where user_id=$1'
      into v_scanner_legacy_records using p_user_id;
  end if;
  select pg_catalog.count(*)::integer into v_scanner_legacy_feedback
    from public.scanner_beta_feedback f where f.user_id=p_user_id;
  select pg_catalog.count(*)::integer into v_scanner_legacy_failures
    from public.scanner_beta_scan_failures f where f.user_id=p_user_id;
  select pg_catalog.count(*)::integer into v_scanner_legacy_corrections
    from public.scanner_beta_square_corrections c
    join public.scanner_beta_feedback f on f.feedback_id=c.feedback_id
    where f.user_id=p_user_id;
  select pg_catalog.count(*)::integer into v_scanner_public_scans
    from public.scanner_public_scans s where s.submitted_by=p_user_id;
  select pg_catalog.count(*)::integer into v_scanner_public_feedback
    from public.scanner_public_feedback_raw f where f.submitted_by=p_user_id;
  select pg_catalog.count(*)::integer into v_scanner_public_certifications
    from public.scanner_feedback_certifications c
    join public.scanner_public_feedback_raw f on f.feedback_id=c.feedback_id
    where c.certified_by=p_user_id or f.submitted_by=p_user_id;
  select pg_catalog.count(*)::integer into v_scanner_public_review_events
    from public.scanner_feedback_review_audit a
    join public.scanner_public_feedback_raw f on f.feedback_id=a.feedback_id
    where a.reviewer_id=p_user_id or f.submitted_by=p_user_id;
  v_scanner_public_evidence := public.caissa_account_scanner_public_evidence_count(p_user_id);
  if pg_catalog.to_regclass('public.mentor_operation_results') is not null then
    execute 'select count(*)::integer from public.mentor_operation_results where user_id=$1'
      into v_mentor_results using p_user_id;
  end if;
  if pg_catalog.to_regclass('public.beta_audit_events') is not null then
    execute 'select count(*)::integer from public.beta_audit_events where user_id=$1'
      into v_beta_activity using p_user_id;
  end if;
  if pg_catalog.to_regclass('public.player_album_entitlements') is not null then
    execute 'select count(*)::integer from public.player_album_entitlements where user_id=$1'
      into v_player_album_entitlements using p_user_id;
  end if;
  select pg_catalog.count(*)::integer into v_identity_enrollment_decisions
    from public.identity_enrollment_decisions d
    where d.environment='production' and d.external_subject=v_binding.external_subject;

  return pg_catalog.jsonb_build_object(
    'ownership',case when v_conflict then 'REVIEW_REQUIRED' else 'VERIFIED' end,
    'accountState',coalesce(v_state,'ACTIVE'),
    'counts',pg_catalog.jsonb_build_object(
      'puzzleProgress',v_puzzle_progress,
      'puzzleAttempts',v_puzzle_attempts,
      'libraryPositions',v_library_positions,
      'libraryCollections',v_library_collections,
      'openingRepertoires',v_opening_repertoires,
      'scannerRecords',v_scanner_legacy_records+v_scanner_legacy_feedback
        +v_scanner_legacy_failures+v_scanner_legacy_corrections+v_scanner_public_evidence,
      'scannerLegacyRecords',v_scanner_legacy_records,
      'scannerLegacyFeedback',v_scanner_legacy_feedback,
      'scannerLegacyFailures',v_scanner_legacy_failures,
      'scannerLegacyCorrections',v_scanner_legacy_corrections,
      'scannerPublicScans',v_scanner_public_scans,
      'scannerPublicFeedback',v_scanner_public_feedback,
      'scannerPublicCertifications',v_scanner_public_certifications,
      'scannerPublicReviewEvents',v_scanner_public_review_events,
      'scannerPublicEvidence',v_scanner_public_evidence,
      'mentorResults',v_mentor_results,
      'betaActivity',v_beta_activity,
      'playerAlbumEntitlements',v_player_album_entitlements,
      'identityEnrollmentDecisions',v_identity_enrollment_decisions,
      'storageReferences',v_storage_references,
      'insightDatasets',(select pg_catalog.count(*) from public.insight_datasets d where d.user_id=p_user_id),
      'insightReports',(select pg_catalog.count(*) from public.insight_reports r where r.user_id=p_user_id),
      'onlineGames',(select pg_catalog.count(*) from public.caissa_online_games g where g.white_user_id=p_user_id or g.black_user_id=p_user_id),
      'creditEvents',(select pg_catalog.count(*) from public.credit_events c where c.user_id=p_user_id),
      'activeEntitlements',v_active_entitlements,
      'billingRecords',(select pg_catalog.count(*) from public.stripe_events s where s.user_id=p_user_id)
    ),
    'capabilities',pg_catalog.jsonb_build_object(
      'export',not v_conflict and coalesce(v_state,'ACTIVE')='ACTIVE',
      'progressReset',not v_conflict and coalesce(v_state,'ACTIVE')='ACTIVE',
      'accountDeletion',not v_conflict and coalesce(v_state,'ACTIVE')='ACTIVE'
        and v_active_entitlements=0 and v_storage_references=0 and not v_active_economic_work
        and v_scanner_public_evidence=0
    ),
    'economicRetentionRequired',v_active_entitlements>0 or v_active_economic_work or exists (
      select 1 from public.credit_events c where c.user_id=p_user_id
    ) or exists (
      select 1 from public.stripe_events s where s.user_id=p_user_id
    ),
    'manualReviewRequired',v_conflict or v_active_entitlements>0
      or v_storage_references>0 or v_active_economic_work or v_scanner_public_evidence>0
  );
end;
$$;

comment on table public.scanner_public_image_upload_grants is 'CAISSA 20261224010200 staged';
commit;
