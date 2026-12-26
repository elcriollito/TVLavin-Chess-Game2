-- Append-only history. No backfill, consent expansion, object changes or corpus access.
begin;
set local lock_timeout = '5s';
select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('scanner-public-image-project', 0));

-- Check the exact predecessor bodies before replacing any privileged function.
do $gate$
begin
  if obj_description(to_regclass('public.scanner_public_image_upload_grants'),'pg_class')
      is distinct from 'CAISSA 20261224010300 governed'
    or to_regclass('public.scanner_reviewable_feedback') is null
    or to_regclass('public.scanner_reviewable_certifications') is not null
    or exists (
      select from (values
      ('public','caissa_account_control_summary','ce77aa01c9ba5a2038ebcb7631c01699'),
      ('public','claim_scanner_public_image_upload','0e1a91199acae21c011e1b104dd48c54'),
      ('public','export_caissa_scanner_public_data_page','558305a07d3186a75ee9f62db04f8482'),
      ('public','record_scanner_feedback_certification','9792687747b5c2d9ee374b2596ccb8ed'),
      ('public','reserve_scanner_public_image_upload_v04','1b016eff2b15b38503ac6c2b96c92ae5'),
      ('private','scanner_require_active_review','91d5832f292d15e1595fb9ea756eacf5'),
      ('public','submit_scanner_public_feedback','958f4970b44ba18cabc066b23206f138'),
      ('public','submit_scanner_public_feedback_v03','f2e78ddfd710c769f2e6bd11ac032163'),
      ('public','withdraw_scanner_consent','2cb5e6a2dcda37ab06cf5e4b8a2d85f0')
      ) as expected(ns,fn,body_hash)
      where (select count(*) from pg_catalog.pg_proc p
        where p.pronamespace=expected.ns::regnamespace and p.proname=expected.fn
          and p.prosecdef and md5(replace(p.prosrc,chr(13),''))=expected.body_hash) <> 1
    )
  then raise exception 'SCANNER_HOLD_DIVERGENT_SCHEMA_05'; end if;
end $gate$;

-- Keep the existing wire signature. A retry only concerns this immutable row.
-- The legacy NOT NULL fingerprint is now an opaque, per-submission value.
CREATE OR REPLACE FUNCTION public.submit_scanner_public_feedback(p_user_id uuid, p_feedback jsonb, p_payload_hash text, p_image_storage_reference text, p_evidence_fingerprint text)
 RETURNS TABLE(accepted boolean, duplicate boolean, duplicate_suspected boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare
  v_feedback_id uuid; v_scan_id uuid; v_prior_hash text;
  v_feedback_type text; v_client_metadata jsonb; v_consent jsonb;
begin
  v_feedback_id := (p_feedback->>'feedbackId')::uuid;
  v_feedback_type := p_feedback->>'feedbackType';
  v_scan_id := nullif(p_feedback->>'scanId','')::uuid;
  v_client_metadata := coalesce(p_feedback->'clientMetadata','{}'::jsonb);
  v_consent := coalesce(p_feedback->'consent','{}'::jsonb);
  if p_payload_hash !~ '^[A-F0-9]{64}$' or p_evidence_fingerprint !~ '^[A-F0-9]{64}$' then
    raise exception 'FEEDBACK_HASH_INVALID';
  end if;
  if p_feedback->>'sourceTrust' <> 'public_user'
    or p_feedback->>'certificationStatus' <> 'raw-unverified'
    or p_feedback->>'corpusVersion' <> 'caissa-scanner-public-feedback-v0.1' then
    raise exception 'PUBLIC_FEEDBACK_TRUST_INVALID';
  end if;
  if v_feedback_type <> 'SCAN_FAILURE' then
    perform 1 from public.scanner_public_scans where scan_id = v_scan_id and submitted_by = p_user_id;
    if not found then raise exception 'SCAN_NOT_FOUND'; end if;
  else
    v_scan_id := null;
  end if;
  if p_image_storage_reference is not null then
    if coalesce((v_consent->>'shareImageForImprovement')::boolean,false) is not true
      or p_image_storage_reference not like 'supabase://scanner-public-feedback-images/' || p_user_id::text || '/%' then
      raise exception 'IMAGE_CONSENT_OR_OWNERSHIP_INVALID';
    end if;
    if split_part(p_image_storage_reference,'/',6) <> p_feedback->>'imageHash' then
      raise exception 'IMAGE_EVIDENCE_HASH_MISMATCH';
    end if;
  end if;
  select f.payload_hash into v_prior_hash from public.scanner_public_feedback_raw f
    where f.feedback_id = v_feedback_id;
  if found then
    if v_prior_hash <> p_payload_hash then raise exception 'FEEDBACK_IMMUTABLE_CONFLICT'; end if;
    if not exists (select from public.scanner_public_feedback_raw f
         where f.feedback_id=v_feedback_id and f.submitted_by=p_user_id and f.payload=p_feedback)
      then raise exception 'FEEDBACK_IMMUTABLE_CONFLICT'; end if;
    return query select true, true, false;
    return;
  end if;
  insert into public.scanner_public_feedback_raw(
    feedback_id,scan_id,submitted_by,submitted_at,schema_version,corpus_version,source_trust,
    certification_status,feedback_type,model_version,localization_version,platform,capture_type,
    image_storage_reference,payload_hash,evidence_fingerprint,duplicate_suspected,payload
  ) values (
    v_feedback_id,v_scan_id,p_user_id,(p_feedback->>'createdAt')::timestamptz,
    p_feedback->>'schemaVersion',p_feedback->>'corpusVersion',p_feedback->>'sourceTrust',
    p_feedback->>'certificationStatus',v_feedback_type,p_feedback->>'modelVersion',
    v_client_metadata->>'localizationVersion',nullif(p_feedback->>'platform',''),
    nullif(p_feedback->>'captureType',''),p_image_storage_reference,p_payload_hash,
    pg_catalog.upper(pg_catalog.encode(pg_catalog.sha256(
      pg_catalog.convert_to(pg_catalog.gen_random_uuid()::text,'UTF8')),'hex')),false,p_feedback
  );
  return query select true, false, false;
end $function$;

CREATE OR REPLACE FUNCTION public.submit_scanner_public_feedback_v03(p_user_id uuid, p_feedback jsonb, p_payload_hash text, p_image_upload_id uuid, p_evidence_fingerprint text, p_results_consent_version text, p_consent_source text)
 RETURNS TABLE(accepted boolean, duplicate boolean, duplicate_suspected boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare
  v_grant public.scanner_public_image_upload_grants;
  v_result record;
  v_reference text;
  v_feedback_id uuid;
  v_scan_id uuid;
begin
  v_feedback_id := (p_feedback->>'feedbackId')::uuid;
  v_scan_id := (p_feedback->>'scanId')::uuid;
  if v_scan_id is null and ((p_feedback->>'feedbackType') is distinct from 'SCAN_FAILURE'
      or p_image_upload_id is not null or v_feedback_id is null) then
    raise exception 'IMAGE_CONSENT_IDENTIFIERS_REQUIRED';
  end if;
  if p_user_id is null or v_feedback_id is null or p_payload_hash is null or p_evidence_fingerprint is null
    or p_feedback->'consent'->'shareCorrectionForImprovement' is distinct from 'true'::jsonb
    or p_results_consent_version is distinct from 'caissa-scanner-results-consent/1'
    or p_consent_source is distinct from 'scanner-review-consent-panel' then
    raise exception 'RESULTS_CONSENT_REQUIRED';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('scanner-public-image-project', 0));
  if exists (select from public.scanner_public_consent_records r where r.scan_id=v_scan_id
      and r.submitted_by<>p_user_id) then raise exception 'SCAN_OWNER_OR_HASH_INVALID'; end if;
  if (p_feedback->>'feedbackType' <> 'SCAN_FAILURE' and not exists (
      select from public.scanner_public_scans s where s.scan_id=v_scan_id))
    or exists (select from public.scanner_public_scans s where s.scan_id=v_scan_id
      and (s.submitted_by is distinct from p_user_id or s.image_hash is distinct from (p_feedback->>'imageHash')))
    or exists (select from public.scanner_public_image_upload_grants g where g.scan_id=v_scan_id
      and (g.submitted_by is distinct from p_user_id or g.image_hash is distinct from (p_feedback->>'imageHash')))
    then raise exception 'SCAN_OWNER_OR_HASH_INVALID'; end if;
  if p_image_upload_id is not null then
    select * into v_grant from public.scanner_public_image_upload_grants
      where upload_id = p_image_upload_id for update;
    if not found or v_grant.submitted_by is distinct from p_user_id
      or v_grant.feedback_id is distinct from v_feedback_id
      or v_grant.scan_id is distinct from v_scan_id
      or v_grant.image_hash is distinct from (p_feedback->>'imageHash')
      or v_grant.status not in ('uploaded','bound')
      or (v_grant.status = 'uploaded' and v_grant.expires_at <= clock_timestamp())
      or not exists (select from public.scanner_public_consent_records c
        where c.upload_id=p_image_upload_id and c.submitted_by=p_user_id and c.scan_id=v_scan_id
          and c.permission='original-photo' and c.withdrawn_at is null)
      or v_grant.purpose <> 'scanner-photo-improvement-review'
      or v_grant.consent_version <> 'caissa-scanner-image-review-consent/1'
      or v_grant.consent_source <> p_consent_source
      or v_grant.rights_attestation <> 'I_HAVE_RIGHTS_TO_SHARE_FOR_PRIVATE_REVIEW' then
      raise exception 'IMAGE_UPLOAD_BINDING_INVALID';
    end if;
    if p_feedback->'consent'->'shareImageForImprovement' is distinct from 'true'::jsonb then
      raise exception 'IMAGE_CONSENT_REQUIRED';
    end if;
    v_reference := v_grant.storage_reference;
  elsif coalesce((p_feedback->'consent'->>'shareImageForImprovement')::boolean, false) is true then
    raise exception 'IMAGE_UPLOAD_GRANT_REQUIRED';
  end if;

  -- Never create consent retroactively for a historical or withdrawn submission.
  if exists (select from public.scanner_public_feedback_raw f where f.feedback_id=v_feedback_id
      and (f.submitted_by is distinct from p_user_id or f.payload is distinct from p_feedback
        or f.image_storage_reference is distinct from v_reference
        or f.payload_hash is distinct from p_payload_hash
        or not exists (select from public.scanner_public_consent_records c
          where c.feedback_id=f.feedback_id and c.submitted_by=p_user_id
            and c.permission='recognition-results' and c.withdrawn_at is null)))
    then raise exception 'RESULTS_CONSENT_BINDING_CONFLICT'; end if;
  select * into v_result from public.submit_scanner_public_feedback(
    p_user_id, p_feedback, p_payload_hash, v_reference, p_evidence_fingerprint
  );
  insert into public.scanner_public_consent_records(
    consent_id, submitted_by, scan_id, feedback_id, permission, purpose,
    consent_version, choice, consent_source
  ) values (
    pg_catalog.gen_random_uuid(), p_user_id, v_scan_id, v_feedback_id,
    'recognition-results', 'scanner-recognition-improvement-review',
    p_results_consent_version, true, p_consent_source
  ) on conflict do nothing;
  -- Fail atomically if a different feedback consumed this scan's consent.
  -- A genuine retry must resolve to the same immutable withdrawal binding.
  if not found and not exists (
    select 1 from public.scanner_public_consent_records c
    where c.feedback_id = v_feedback_id and c.submitted_by = p_user_id
      and c.scan_id is not distinct from v_scan_id
      and c.permission = 'recognition-results'
      and c.consent_version = p_results_consent_version
      and c.consent_source = p_consent_source
  ) then
    raise exception 'RESULTS_CONSENT_BINDING_CONFLICT';
  end if;
  if p_image_upload_id is not null and v_grant.status = 'uploaded' then
    update public.scanner_public_image_upload_grants set status = 'bound', bound_at = now()
      where upload_id = p_image_upload_id;
  end if;
  return query select v_result.accepted, v_result.duplicate, v_result.duplicate_suspected;
end $function$;

-- A different owner and an absent grant take the same lookup and response.
CREATE OR REPLACE FUNCTION public.claim_scanner_public_image_upload(p_user_id uuid, p_upload_id uuid, p_image_hash text, p_byte_size bigint, p_content_type text)
 RETURNS TABLE(duplicate boolean, object_key text, storage_reference text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare v_grant public.scanner_public_image_upload_grants;
begin
  if p_user_id is null then raise exception 'IMAGE_UPLOAD_GRANT_MISMATCH'; end if;
  select * into v_grant from public.scanner_public_image_upload_grants
    where upload_id = p_upload_id and submitted_by = p_user_id for update;
  if not found then raise exception 'IMAGE_UPLOAD_GRANT_NOT_FOUND'; end if;
  if v_grant.submitted_by is distinct from p_user_id or v_grant.image_hash is distinct from p_image_hash
    or v_grant.byte_size is distinct from p_byte_size or v_grant.content_type is distinct from p_content_type then
    raise exception 'IMAGE_UPLOAD_GRANT_MISMATCH';
  end if;
  if v_grant.expires_at <= clock_timestamp() then
    raise exception 'IMAGE_UPLOAD_GRANT_EXPIRED';
  end if;
  if v_grant.status in ('uploaded','bound') then
    return query select true, v_grant.object_key, v_grant.storage_reference; return;
  end if;
  if v_grant.status <> 'reserved' then raise exception 'IMAGE_UPLOAD_GRANT_INACTIVE'; end if;
  update public.scanner_public_image_upload_grants set status = 'uploading' where upload_id = p_upload_id;
  return query select false, v_grant.object_key, null::text;
end $function$;

-- Do not project historical matches into operational queries.
create or replace view public.scanner_reviewable_feedback with (security_barrier = true) as
select f.feedback_id, f.scan_id, f.submitted_by, f.submitted_at, f.schema_version, f.corpus_version,
  f.source_trust, f.certification_status, f.feedback_type, f.model_version, f.localization_version,
  f.platform, f.capture_type, f.image_storage_reference,
  null::text as payload_hash, null::text as evidence_fingerprint, false as duplicate_suspected,
  f.payload, f.inserted_at
from public.scanner_public_feedback_raw f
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

-- Privileged review can see the decision on an active case but no links, actors or free text.
create view public.scanner_reviewable_certifications with (security_barrier = true) as
  select c.feedback_id, c.certified_at, c.certification_version,
    case when c.action='DUPLICATE' or c.duplicate_of is not null then 'HOLD' else c.action end as action,
    false as training_eligible
  from public.scanner_feedback_certifications c
  join public.scanner_reviewable_feedback f on f.feedback_id=c.feedback_id;
revoke all on public.scanner_reviewable_certifications from public, anon, authenticated, service_role;
grant select on public.scanner_reviewable_certifications to service_role;
revoke select on public.scanner_feedback_certifications, public.scanner_feedback_review_audit,
  public.scanner_public_scans from service_role;

CREATE OR REPLACE FUNCTION public.record_scanner_feedback_certification(p_decision jsonb)
 RETURNS scanner_feedback_certifications
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare v_raw public.scanner_public_feedback_raw; v_row public.scanner_feedback_certifications;
begin
  -- Reject the operation before resolving either ID, even for a privileged caller.
  if p_decision->>'action'='DUPLICATE' or nullif(p_decision->>'duplicateOf','') is not null then
    raise exception 'SCANNER_COMPARISON_DISABLED';
  end if;
  if coalesce((p_decision->>'trainingEligible')::boolean,false) then
    raise exception 'SCANNER_TRAINING_DISABLED';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('scanner-public-image-project', 0));
  select * into v_raw from public.scanner_reviewable_feedback
    where feedback_id = (p_decision->>'feedbackId')::uuid;
  if not found then raise exception 'SCANNER_REVIEW_HELD'; end if;
  if p_decision->>'action' = 'CERTIFY_CLASSIFIER_CORRECTION'
    and (v_raw.feedback_type <> 'PIECE_CORRECTION'
      or coalesce((v_raw.payload->>'localizationValid')::boolean,false) is not true) then
    raise exception 'CLASSIFIER_ROUTING_INVALID';
  end if;
  if p_decision->>'action' = 'CERTIFY_LOCALIZATION_FAILURE'
    and (v_raw.feedback_type not in ('LOCALIZATION_FAILURE','SCAN_FAILURE')
      or coalesce((v_raw.payload->>'localizationValid')::boolean,true) is not false) then
    raise exception 'LOCALIZATION_ROUTING_INVALID';
  end if;
  insert into public.scanner_feedback_certifications(
    feedback_id,action,certified_by,certification_version,certification_notes,target_corpus,
    training_eligible,reason_codes,duplicate_of
  ) values (
    (p_decision->>'feedbackId')::uuid,p_decision->>'action',(p_decision->>'certifiedBy')::uuid,
    p_decision->>'certificationVersion',nullif(p_decision->>'notes',''),nullif(p_decision->>'targetCorpus',''),
    false,
    coalesce(array(select jsonb_array_elements_text(coalesce(p_decision->'reasonCodes','[]'::jsonb))),array[]::text[]),
    null::uuid
  ) returning * into v_row;
  if v_row.action like 'CERTIFY%' then
    insert into public.scanner_feedback_review_audit(feedback_id,reviewer_id,event_type)
      values (v_row.feedback_id,v_row.certified_by,'CERTIFIED');
  elsif v_row.action = 'HOLD' then
    insert into public.scanner_feedback_review_audit(feedback_id,reviewer_id,event_type)
      values (v_row.feedback_id,v_row.certified_by,'HELD');
  elsif v_row.action = 'EXCLUDE' then
    insert into public.scanner_feedback_review_audit(feedback_id,reviewer_id,event_type)
      values (v_row.feedback_id,v_row.certified_by,'EXCLUDED');
  end if;
  return v_row;
end $function$;

CREATE OR REPLACE FUNCTION private.scanner_require_active_review()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('scanner-public-image-project', 0));
  if not exists (select from public.scanner_reviewable_feedback f where f.feedback_id=new.feedback_id)
    then raise exception 'SCANNER_REVIEW_HELD'; end if;
  if tg_table_name='scanner_feedback_certifications' then
    if new.action='DUPLICATE' or new.duplicate_of is not null then
      raise exception 'SCANNER_COMPARISON_DISABLED';
    end if;
    if new.training_eligible is distinct from false then raise exception 'SCANNER_TRAINING_DISABLED'; end if;
  elsif new.event_type='DUPLICATE' then
    raise exception 'SCANNER_COMPARISON_DISABLED';
  end if;
  return new;
end $function$;

-- Only the contributor can export their case. No shared audit identifiers.
CREATE OR REPLACE FUNCTION public.export_caissa_scanner_public_data_page(p_user_id uuid, p_binding_id uuid, p_section text, p_offset integer, p_limit integer, p_snapshot_at timestamp with time zone)
 RETURNS TABLE(data jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
      -'duplicate_suspected'-'evidence_fingerprint'-'payload_hash'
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
      'scope','submittedFeedback', 'feedbackId',c.feedback_id,
      'action',case when c.action='DUPLICATE' or c.duplicate_of is not null then 'HOLD' else c.action end,
      'certifiedAt',c.certified_at, 'trainingEligible',false
    )
    from public.scanner_feedback_certifications c
    join public.scanner_public_feedback_raw f on f.feedback_id=c.feedback_id
    where f.submitted_by=p_user_id
      and c.certified_at<=p_snapshot_at
    order by c.certified_at,c.id offset v_offset limit v_limit;
  elsif p_section='scannerPublicReviewEvents' then
    return query select pg_catalog.jsonb_build_object(
      'scope','submittedFeedback', 'feedbackId',a.feedback_id,
      'eventType',case when a.event_type='DUPLICATE' then 'HELD' else a.event_type end,
      'recordedAt',a.recorded_at
    )
    from public.scanner_feedback_review_audit a
    join public.scanner_public_feedback_raw f on f.feedback_id=a.feedback_id
    where f.submitted_by=p_user_id
      and a.recorded_at<=p_snapshot_at
    order by a.recorded_at,a.id offset v_offset limit v_limit;
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.caissa_account_control_summary(p_user_id uuid, p_binding_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  v_scanner_hold boolean;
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
    where f.submitted_by=p_user_id;
  select pg_catalog.count(*)::integer into v_scanner_public_review_events
    from public.scanner_feedback_review_audit a
    join public.scanner_public_feedback_raw f on f.feedback_id=a.feedback_id
    where f.submitted_by=p_user_id;
  -- The internal deletion hold must still include the actor's audit history.
  -- Do not expose the count of other owners' cases in a reviewer's summary.
  v_scanner_hold := public.caissa_account_scanner_public_evidence_count(p_user_id)>0;
  v_scanner_public_evidence := v_scanner_public_scans + v_scanner_public_feedback
    + v_scanner_public_certifications + v_scanner_public_review_events
    + (select count(*) from public.scanner_public_image_upload_grants g where g.submitted_by=p_user_id)
    + (select count(*) from public.scanner_public_consent_records c where c.submitted_by=p_user_id);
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
        and not v_scanner_hold
    ),
    'economicRetentionRequired',v_active_entitlements>0 or v_active_economic_work or exists (
      select 1 from public.credit_events c where c.user_id=p_user_id
    ) or exists (
      select 1 from public.stripe_events s where s.user_id=p_user_id
    ),
    'manualReviewRequired',v_conflict or v_active_entitlements>0
      or v_storage_references>0 or v_active_economic_work or v_scanner_hold
  );
end;
$function$;

-- Client-generated UUIDs must never probe the global primary-key namespace.
-- Preserve old keys only when this actor already owns the corresponding evidence.
create function private.scanner_owner_key(p_owner uuid, p_kind text, p_id uuid)
returns uuid language plpgsql stable strict security definer set search_path = pg_catalog as $$
declare h text;
begin
  if p_kind='scan' then
    if exists (select from public.scanner_public_scans where submitted_by=p_owner and scan_id=p_id)
      or exists (select from public.scanner_public_consent_records where submitted_by=p_owner and scan_id=p_id)
      then return p_id; end if;
  elsif p_kind='feedback' then
    if exists (select from public.scanner_public_feedback_raw where submitted_by=p_owner and feedback_id=p_id)
      or exists (select from public.scanner_public_image_upload_grants where submitted_by=p_owner and feedback_id=p_id)
      then return p_id; end if;
  elsif p_kind='upload' then
    if exists (select from public.scanner_public_image_upload_grants where submitted_by=p_owner and upload_id=p_id)
      then return p_id; end if;
  else raise exception 'SCANNER_KEY_INVALID';
  end if;
  h := encode(sha256(convert_to('caissa/scanner/1/'||p_owner::text||'/'||p_kind||'/'||p_id::text,'UTF8')),'hex');
  -- Custom, RFC 9562 UUIDv8. Only the server assigns storage identities.
  return (left(h,12)||'8'||substr(h,14,3)||'a'||substr(h,18,15))::uuid;
end $$;
revoke all on function private.scanner_owner_key(uuid,text,uuid) from public, anon, authenticated, service_role;

create function public.reserve_scanner_public_image_upload_v05(
  p_user_id uuid, p_upload_id uuid, p_scan_id uuid, p_feedback_id uuid, p_purpose text,
  p_consent_version text, p_consent_source text, p_rights_attestation text, p_image_hash text,
  p_byte_size bigint, p_content_type text, p_ttl_seconds integer,
  p_user_max_active_uploads integer, p_user_max_bytes bigint, p_project_max_bytes bigint
) returns table(accepted boolean, duplicate boolean, upload_id uuid, expires_at timestamptz, object_key text)
language sql security definer set search_path = pg_catalog as $$
  select * from public.reserve_scanner_public_image_upload_v04(
    p_user_id, private.scanner_owner_key(p_user_id,'upload',p_upload_id),
    private.scanner_owner_key(p_user_id,'scan',p_scan_id),
    private.scanner_owner_key(p_user_id,'feedback',p_feedback_id),
    p_purpose,p_consent_version,p_consent_source,p_rights_attestation,p_image_hash,p_byte_size,
    p_content_type,p_ttl_seconds,p_user_max_active_uploads,p_user_max_bytes,p_project_max_bytes);
$$;

create function public.submit_scanner_public_contribution_v2(
  p_user_id uuid, p_feedback jsonb, p_payload_hash text, p_image_upload_id uuid,
  p_results_consent_version text, p_consent_source text, p_snapshot jsonb,
  p_snapshot_hash text, p_metadata jsonb
) returns table(accepted boolean, duplicate boolean, feedback_id uuid)
language plpgsql security definer set search_path = pg_catalog as $$
declare
  original_scan uuid := (p_feedback->>'scanId')::uuid;
  original_feedback uuid := (p_feedback->>'feedbackId')::uuid;
  own_scan uuid := private.scanner_owner_key(p_user_id,'scan',original_scan);
  own_feedback uuid := private.scanner_owner_key(p_user_id,'feedback',original_feedback);
begin
  if p_user_id is null or own_feedback is null or p_payload_hash is null or p_payload_hash !~ '^[A-F0-9]{64}$'
    or (p_snapshot is not null and ((p_snapshot->>'scanId')::uuid is distinct from original_scan
      or original_scan is null or p_snapshot_hash is null or p_snapshot_hash !~ '^[A-F0-9]{64}$'))
    then raise exception 'SCAN_CONTEXT_INVALID'; end if;
  if p_image_upload_id is not null and not exists (
    select from public.scanner_public_image_upload_grants g
    where g.submitted_by=p_user_id and g.upload_id=p_image_upload_id
      and g.feedback_id=own_feedback and g.scan_id=own_scan)
    then raise exception 'IMAGE_UPLOAD_BINDING_INVALID'; end if;
  if own_scan is distinct from original_scan then
    p_feedback := jsonb_set(p_feedback,'{scanId}',to_jsonb(own_scan));
    if p_snapshot is not null then
      p_snapshot := jsonb_set(p_snapshot,'{scanId}',to_jsonb(own_scan));
      p_snapshot_hash := upper(encode(sha256(convert_to(own_scan::text||':'||p_snapshot_hash,'UTF8')),'hex'));
    end if;
  end if;
  if own_feedback <> original_feedback then
    p_feedback := jsonb_set(p_feedback,'{feedbackId}',to_jsonb(own_feedback));
    p_payload_hash := upper(encode(sha256(convert_to(own_feedback::text||':'||p_payload_hash,'UTF8')),'hex'));
  end if;
  return query select r.accepted, r.duplicate, own_feedback
    from public.submit_scanner_public_contribution_v1(p_user_id,p_feedback,p_payload_hash,p_image_upload_id,
      p_payload_hash,p_results_consent_version,p_consent_source,p_snapshot,p_snapshot_hash,p_metadata) r;
end $$;

create function public.read_scanner_owned_snapshot(p_user_id uuid,p_scan_id uuid)
returns table(submitted_by uuid,snapshot jsonb)
language sql stable security definer set search_path=pg_catalog as $$
  select s.submitted_by,jsonb_set(s.snapshot,'{scanId}',to_jsonb(p_scan_id))
  from public.scanner_public_scans s
  where s.submitted_by=p_user_id and s.scan_id=private.scanner_owner_key(p_user_id,'scan',p_scan_id)
    and not exists (select from public.scanner_public_consent_records c where c.submitted_by=p_user_id
      and c.scan_id=s.scan_id and c.permission='recognition-results' and c.withdrawn_at is not null);
$$;

revoke all on function
  public.reserve_scanner_public_image_upload_v03(uuid,uuid,uuid,uuid,text,text,text,text,text,bigint,text,integer,integer,bigint,bigint),
  public.reserve_scanner_public_image_upload_v04(uuid,uuid,uuid,uuid,text,text,text,text,text,bigint,text,integer,integer,bigint,bigint),
  public.submit_scanner_public_contribution_v1(uuid,jsonb,text,uuid,text,text,text,jsonb,text,jsonb)
from public, anon, authenticated, service_role;

revoke all on function
  public.reserve_scanner_public_image_upload_v05(uuid,uuid,uuid,uuid,text,text,text,text,text,bigint,text,integer,integer,bigint,bigint),
  public.submit_scanner_public_contribution_v2(uuid,jsonb,text,uuid,text,text,jsonb,text,jsonb),
  public.read_scanner_owned_snapshot(uuid,uuid)
from public, anon, authenticated, service_role;
grant execute on function
  public.reserve_scanner_public_image_upload_v05(uuid,uuid,uuid,uuid,text,text,text,text,text,bigint,text,integer,integer,bigint,bigint),
  public.submit_scanner_public_contribution_v2(uuid,jsonb,text,uuid,text,text,jsonb,text,jsonb),
  public.read_scanner_owned_snapshot(uuid,uuid)
to service_role;

-- CREATE OR REPLACE preserves ACLs. Only the atomic contribution entry point may write feedback.
revoke all on function public.submit_scanner_public_feedback_v03(uuid,jsonb,text,uuid,text,text,text)
  from public, anon, authenticated, service_role;
revoke all on function public.caissa_account_scanner_public_evidence_count(uuid)
  from public, anon, authenticated, service_role;
comment on table public.scanner_public_image_upload_grants is 'CAISSA 20261226055000 private';
notify pgrst, 'reload schema';
commit;
