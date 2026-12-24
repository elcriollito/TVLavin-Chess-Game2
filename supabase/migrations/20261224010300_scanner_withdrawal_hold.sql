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
  where c.scan_id = f.scan_id and c.submitted_by = f.submitted_by and c.withdrawn_at is not null
) and (f.image_storage_reference is null or exists (
  select 1 from public.scanner_public_image_upload_grants g
  join public.scanner_public_consent_records c on c.upload_id = g.upload_id
  where g.submitted_by = f.submitted_by and g.scan_id = f.scan_id
    and g.feedback_id = f.feedback_id and g.status = 'bound'
    and g.storage_reference = f.image_storage_reference
    and c.submitted_by = f.submitted_by and c.scan_id = f.scan_id
    and c.permission = 'original-photo' and c.withdrawn_at is null
));
revoke all on public.scanner_reviewable_feedback from public, anon, authenticated;
grant select on public.scanner_reviewable_feedback to service_role;
commit;
