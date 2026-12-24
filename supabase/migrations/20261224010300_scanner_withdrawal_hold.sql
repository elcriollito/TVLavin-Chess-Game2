-- Requires an independently verified request. This migration deletes no object.
begin;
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
        and status in ('reserved','uploading','uploaded','bound')) then
    return 'HOLD_SHARED_OBJECT';
  end if;
  return 'PENDING_DELETION_REVIEW';
end $$;
revoke all on function public.withdraw_scanner_consent(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.withdraw_scanner_consent(uuid,uuid,text) to service_role;

-- Preserve the audit ledger. A combined submission is quarantined if either
-- permission is withdrawn. A photo without a verifiable active grant is held.
create view public.scanner_reviewable_feedback with (security_invoker = true) as
select f.* from public.scanner_public_feedback_raw f
where not exists (
  select 1 from public.scanner_public_consent_records c
  where (c.scan_id = f.scan_id or c.feedback_id = f.feedback_id)
    and c.submitted_by = f.submitted_by and c.withdrawn_at is not null
) and (f.image_storage_reference is null or exists (
  select 1 from public.scanner_public_image_upload_grants g
  join public.scanner_public_consent_records c on c.upload_id = g.upload_id
  where g.submitted_by = f.submitted_by
    and (g.scan_id = f.scan_id or (f.scan_id is null and f.feedback_type = 'SCAN_FAILURE'
      and exists (
        select 1 from public.scanner_public_consent_records rc
        where rc.submitted_by = g.submitted_by and rc.feedback_id = f.feedback_id
          and rc.scan_id = g.scan_id and rc.permission = 'recognition-results'
          and rc.withdrawn_at is null
      )))
    and g.feedback_id = f.feedback_id and g.status = 'bound'
    and g.storage_reference = f.image_storage_reference
    and c.submitted_by = f.submitted_by and c.scan_id = g.scan_id
    and c.permission = 'original-photo' and c.withdrawn_at is null
));
revoke all on public.scanner_reviewable_feedback from public, anon, authenticated;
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
  if v_summary->>'ownership'<>'VERIFIED' or v_summary->>'accountState'<>'ACTIVE' then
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
    order by s.inserted_at,s.scan_id offset v_offset limit v_limit;
  elsif p_section='scannerPublicFeedback' then
    return query select pg_catalog.to_jsonb(f)-'submitted_by'
    from public.scanner_public_feedback_raw f
    where f.submitted_by=p_user_id and f.inserted_at<=p_snapshot_at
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
commit;
