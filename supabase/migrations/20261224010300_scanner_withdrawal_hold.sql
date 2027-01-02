-- Requires an independently verified request. This migration deletes no object.
begin;
set local lock_timeout = '5s';
select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('scanner-public-image-project', 0));
do $gate$
begin
  if obj_description(to_regclass('public.scanner_public_image_upload_grants'),'pg_class') is distinct from 'CAISSA 20261224010200 staged' then
    raise exception 'SCANNER_HOLD_DIVERGENT_SCHEMA_04';
  end if;
end $gate$;

create or replace function public.withdraw_scanner_consent(
  p_owner uuid, p_consent uuid, p_source text
) returns text language plpgsql security definer set search_path = pg_catalog as $$
declare
  consent public.scanner_public_consent_records;
  object_path text;
begin
  if p_source is null or p_source not in ('privacy-email-verified','account-request-verified','administrative-legal') then
    raise exception 'SCANNER_CONSENT_SOURCE_INVALID';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('scanner-public-image-project', 0));
  select * into consent from public.scanner_public_consent_records
    where submitted_by = p_owner and consent_id = p_consent for update;
  if not found then raise exception 'SCANNER_CONSENT_NOT_FOUND'; end if;
  if consent.withdrawn_at is null then
    update public.scanner_public_consent_records set withdrawn_at = now(), withdrawal_source = p_source
      where consent_id = p_consent and submitted_by = p_owner;
  end if;
  if consent.permission = 'recognition-results' then return 'HOLD_RESULTS'; end if;
  update public.scanner_public_image_upload_grants
    set status = 'revoked', storage_reference = null
    where upload_id = consent.upload_id and submitted_by = p_owner
      and scan_id = consent.scan_id returning object_key into object_path;
  if not found then raise exception 'SCANNER_CONSENT_GRANT_MISMATCH'; end if;
  if exists (select 1 from public.scanner_public_image_upload_grants
      where object_key = object_path and upload_id <> consent.upload_id
        and (status in ('reserved','uploading','uploaded','bound')
          or (storage_write_started_at is not null and storage_deleted_at is null)))
    or exists (select from public.scanner_public_feedback_raw f
      where f.image_storage_reference='supabase://scanner-public-feedback-images/' || object_path
        and f.feedback_id is distinct from (select g.feedback_id from public.scanner_public_image_upload_grants g
          where g.upload_id=consent.upload_id)) then
    return 'HOLD_SHARED_OBJECT';
  end if;
  return 'PENDING_DELETION_REVIEW';
end $$;
revoke all on function public.withdraw_scanner_consent(uuid,uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.withdraw_scanner_consent(uuid,uuid,text) to service_role;

-- Preserve the audit ledger. A combined submission is quarantined if either
-- permission is withdrawn. A photo without a verifiable active grant is held.
create view public.scanner_reviewable_feedback with (security_barrier = true) as
select f.* from public.scanner_public_feedback_raw f
join public.scanner_public_consent_records rc
  on rc.feedback_id=f.feedback_id and rc.submitted_by=f.submitted_by
  and rc.permission='recognition-results' and rc.withdrawn_at is null
  and (rc.scan_id=f.scan_id or (f.feedback_type='SCAN_FAILURE' and f.scan_id is null))
where (f.image_storage_reference is null or exists (
  select 1 from public.scanner_public_image_upload_grants g
  join public.scanner_public_consent_records c on c.upload_id = g.upload_id
  where g.submitted_by = f.submitted_by and g.scan_id=rc.scan_id
    and g.image_hash=f.payload->>'imageHash'
    and g.feedback_id = f.feedback_id and g.status = 'bound'
    and g.storage_reference = f.image_storage_reference
    and c.submitted_by = f.submitted_by and c.scan_id = g.scan_id
    and c.permission = 'original-photo' and c.withdrawn_at is null
));
revoke all on public.scanner_reviewable_feedback from public, anon, authenticated, service_role;
grant select on public.scanner_reviewable_feedback to service_role;
create or replace function public.export_caissa_scanner_public_data_page(
  p_user_id uuid,
  p_binding_id uuid,
  p_section text,
  p_offset integer,
  p_limit integer,
  p_snapshot_at timestamptz
)
returns table(data jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_summary jsonb;
  v_limit integer:=least(greatest(coalesce(p_limit,0),1),2);
  v_offset integer:=greatest(coalesce(p_offset,0),0);
begin
  if p_section not in (
    'scannerPublicScans','scannerPublicFeedback',
    'scannerPublicCertifications','scannerPublicReviewEvents',
    'scannerImageGrants','scannerConsentRecords'
  ) or p_limit is null or p_limit not between 1 and 2
     or p_offset is null or p_offset<0 or p_snapshot_at is null
     or p_snapshot_at>pg_catalog.clock_timestamp()+interval '5 minutes' then
    raise exception 'CAISSA_ACCOUNT_EXPORT_PAGE_INVALID';
  end if;
  v_summary:=public.caissa_account_control_summary(p_user_id,p_binding_id);
  if v_summary->>'ownership' is distinct from 'VERIFIED' or v_summary->>'accountState' is distinct from 'ACTIVE' then
    raise exception 'CAISSA_ACCOUNT_OWNERSHIP_REQUIRED';
  end if;

  if p_section='scannerImageGrants' then
    return query select pg_catalog.to_jsonb(g)-'submitted_by'-'storage_reference'-'object_key'
    from public.scanner_public_image_upload_grants g
    where g.submitted_by=p_user_id and g.created_at<=p_snapshot_at
    order by g.created_at,g.upload_id offset v_offset limit v_limit;
  elsif p_section='scannerConsentRecords' then
    return query select pg_catalog.to_jsonb(c)-'submitted_by'
    from public.scanner_public_consent_records c
    where c.submitted_by=p_user_id and c.consented_at<=p_snapshot_at
    order by c.consented_at,c.consent_id offset v_offset limit v_limit;
  elsif p_section='scannerPublicScans' then
    return query select pg_catalog.to_jsonb(s)-'submitted_by'
    from public.scanner_public_scans s
    where s.submitted_by=p_user_id and s.inserted_at<=p_snapshot_at
      and not exists (select from public.scanner_public_consent_records r
        where r.scan_id=s.scan_id and r.submitted_by=s.submitted_by
          and r.permission='recognition-results' and r.withdrawn_at is not null)
    order by s.inserted_at,s.scan_id offset v_offset limit v_limit;
  elsif p_section='scannerPublicFeedback' then
    return query select pg_catalog.to_jsonb(f)-'submitted_by'-'image_storage_reference'
    from public.scanner_public_feedback_raw f
    where f.submitted_by=p_user_id and f.inserted_at<=p_snapshot_at
      and not exists (select from public.scanner_public_consent_records r
        where r.feedback_id=f.feedback_id and r.submitted_by=f.submitted_by and r.withdrawn_at is not null)
      and not exists (select from public.scanner_public_image_upload_grants g
        where g.feedback_id=f.feedback_id and g.submitted_by=f.submitted_by and g.status='revoked'
          and g.bound_at is not null and f.image_storage_reference='supabase://scanner-public-feedback-images/' || g.object_key)
    order by f.inserted_at,f.feedback_id offset v_offset limit v_limit;
  elsif p_section='scannerPublicCertifications' then
    return query select pg_catalog.jsonb_build_object(
      'id',c.id,
      'scope',case when f.submitted_by=p_user_id then 'submittedFeedback' else 'reviewerAction' end,
      'feedbackId',case when f.submitted_by=p_user_id then c.feedback_id else null end,
      'action',c.action,'certifiedAt',c.certified_at,
      'certificationVersion',c.certification_version,
      'targetCorpus',c.target_corpus,'trainingEligible',c.training_eligible,
      'reasonCodes',c.reason_codes
    )
    from public.scanner_feedback_certifications c
    join public.scanner_public_feedback_raw f on f.feedback_id=c.feedback_id
    where (f.submitted_by=p_user_id or c.certified_by=p_user_id)
      and c.certified_at<=p_snapshot_at
    order by c.certified_at,c.id offset v_offset limit v_limit;
  elsif p_section='scannerPublicReviewEvents' then
    return query select pg_catalog.jsonb_build_object(
      'id',a.id,
      'scope',case when f.submitted_by=p_user_id then 'submittedFeedback' else 'reviewerAction' end,
      'feedbackId',case when f.submitted_by=p_user_id then a.feedback_id else null end,
      'eventType',a.event_type,'recordedAt',a.recorded_at
    )
    from public.scanner_feedback_review_audit a
    join public.scanner_public_feedback_raw f on f.feedback_id=a.feedback_id
    where (f.submitted_by=p_user_id or a.reviewer_id=p_user_id)
      and a.recorded_at<=p_snapshot_at
    order by a.recorded_at,a.id offset v_offset limit v_limit;
  end if;
end;
$$;
create or replace function public.submit_scanner_public_scan(
  p_user_id uuid,
  p_snapshot jsonb,
  p_snapshot_hash text,
  p_metadata jsonb default '{}'::jsonb
) returns table(accepted boolean, duplicate boolean)
language plpgsql security definer set search_path = pg_catalog as $$
declare v_scan_id uuid; v_prior_hash text;
begin
  v_scan_id := (p_snapshot->>'scanId')::uuid;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('scanner-public-image-project', 0));
  if p_user_id is null or v_scan_id is null or p_snapshot_hash is null
    or exists (select from public.scanner_public_image_upload_grants g where g.scan_id=v_scan_id
      and (g.submitted_by<>p_user_id or g.image_hash is distinct from (p_snapshot->>'imageHash')))
    or exists (select from public.scanner_public_scans s where s.scan_id=v_scan_id
      and (s.submitted_by is distinct from p_user_id or s.snapshot is distinct from p_snapshot))
    or exists (select from public.scanner_public_consent_records r where r.scan_id=v_scan_id
      and (r.submitted_by<>p_user_id or (r.permission='recognition-results' and r.withdrawn_at is not null)))
    then raise exception 'SCAN_OWNER_OR_HASH_INVALID'; end if;
  if p_snapshot_hash !~ '^[A-F0-9]{64}$' then raise exception 'SNAPSHOT_HASH_INVALID'; end if;
  select s.snapshot_hash into v_prior_hash from public.scanner_public_scans s where s.scan_id = v_scan_id;
  if found then
    if v_prior_hash <> p_snapshot_hash then raise exception 'SNAPSHOT_IMMUTABLE_CONFLICT'; end if;
    return query select true, true; return;
  end if;
  insert into public.scanner_public_scans(
    scan_id,submitted_by,submitted_at,model_version,model_checksum,occupancy_threshold,
    localization_version,image_hash,snapshot_hash,platform,capture_type,snapshot,client_metadata
  ) values (
    v_scan_id,p_user_id,(p_snapshot->>'timestamp')::timestamptz,
    p_snapshot->>'modelVersion',p_snapshot->>'modelChecksum',(p_snapshot->>'occupancyThreshold')::numeric,
    p_metadata->>'localizationVersion',p_snapshot->>'imageHash',p_snapshot_hash,
    nullif(p_metadata->>'platform',''),nullif(p_metadata->>'captureType',''),p_snapshot,
    coalesce(p_metadata->'clientMetadata','{}'::jsonb)
  );
  return query select true, false;
end $$;

-- Only the service may read this filtered, owner-executed view. The service
-- cannot bypass it using PostgREST on the raw table (including old clients).
revoke select on public.scanner_public_feedback_raw from service_role;

-- One transaction covers optional result persistence and its consent receipt.
-- Photo-only grants do not create a snapshot. Failures do not invent one.
create function public.submit_scanner_public_contribution_v1(
  p_user_id uuid, p_feedback jsonb, p_payload_hash text, p_image_upload_id uuid,
  p_evidence_fingerprint text, p_results_consent_version text, p_consent_source text,
  p_snapshot jsonb, p_snapshot_hash text, p_metadata jsonb
) returns table(accepted boolean, duplicate boolean, duplicate_suspected boolean)
language plpgsql security definer set search_path = pg_catalog as $$
begin
  if p_snapshot is not null then
    if p_feedback->>'feedbackType'='SCAN_FAILURE' or
      p_snapshot->>'scanId' is distinct from p_feedback->>'scanId'
      then raise exception 'SCAN_CONTEXT_INVALID'; end if;
    perform public.submit_scanner_public_scan(p_user_id,p_snapshot,p_snapshot_hash,p_metadata);
  end if;
  return query select * from public.submit_scanner_public_feedback_v03(
    p_user_id,p_feedback,p_payload_hash,p_image_upload_id,p_evidence_fingerprint,
    p_results_consent_version,p_consent_source);
end $$;
revoke all on function public.submit_scanner_public_contribution_v1(uuid,jsonb,text,uuid,text,text,text,jsonb,text,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.submit_scanner_public_contribution_v1(uuid,jsonb,text,uuid,text,text,text,jsonb,text,jsonb)
  to service_role;
revoke execute on function public.submit_scanner_public_scan(uuid,jsonb,text,jsonb) from service_role;

-- Serialize review writes with withdrawal. Certification never authorizes training.
create function private.scanner_require_active_review() returns trigger
language plpgsql security definer set search_path = pg_catalog as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('scanner-public-image-project', 0));
  if not exists (select from public.scanner_reviewable_feedback f where f.feedback_id=new.feedback_id)
    then raise exception 'SCANNER_REVIEW_HELD'; end if;
  if tg_table_name='scanner_feedback_certifications' then
    if new.training_eligible is distinct from false then raise exception 'SCANNER_TRAINING_DISABLED'; end if;
  end if;
  return new;
end $$;
revoke all on function private.scanner_require_active_review() from public, anon, authenticated, service_role;
create trigger scanner_active_review before insert on public.scanner_feedback_certifications
  for each row execute function private.scanner_require_active_review();
create trigger scanner_active_review before insert on public.scanner_feedback_review_audit
  for each row execute function private.scanner_require_active_review();

revoke insert, update, delete, truncate, references, trigger on
  public.scanner_public_scans, public.scanner_public_feedback_raw,
  public.scanner_feedback_certifications, public.scanner_feedback_review_audit from service_role;
revoke all on function
  public.reserve_scanner_public_image_upload(uuid,uuid,uuid,text,text,text,text,bigint,text,integer,integer,bigint,bigint),
  public.complete_scanner_public_image_upload(uuid,uuid,text),
  public.submit_scanner_public_feedback_v02(uuid,jsonb,text,uuid,text),
  public.submit_scanner_public_feedback(uuid,jsonb,text,text,text)
  from public, anon, authenticated, service_role;
comment on table public.scanner_public_image_upload_grants is 'CAISSA 20261224010300 governed';
commit;
