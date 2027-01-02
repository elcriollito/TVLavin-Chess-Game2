-- Run after 20261226055000 on a disposable database with the Account Control fixture.
\set ON_ERROR_STOP on
begin;
insert into public.users(id, clerk_id) values
  ('31111111-1111-4111-8111-111111111111','isolation_a'),
  ('32222222-2222-4222-8222-222222222222','isolation_b');
do $test$
declare
  a uuid := '31111111-1111-4111-8111-111111111111';
  b uuid := '32222222-2222-4222-8222-222222222222';
  actor uuid;
  scan uuid := gen_random_uuid();
  feedback uuid := gen_random_uuid();
  contribution record;
  previous uuid;
  receipt uuid;
  snapshot jsonb := jsonb_build_object('scanId',scan,'timestamp',now(),
    'modelVersion','caissa-piece-classifier-v0.5-occupancy-recovery',
    'modelChecksum','90D06A3C1AAC934188CBA5EEB4B68D51AC64C815351BFE372F2215101DD7209E','occupancyThreshold',0.99,'imageHash',repeat('B',64));
  payload jsonb := jsonb_build_object('feedbackId',feedback,'scanId',scan,'createdAt',now(),
    'feedbackType','CONFIRMED_CORRECT','schemaVersion','caissa-scanner-public-feedback/1',
    'corpusVersion','caissa-scanner-public-feedback-v0.1','sourceTrust','public_user',
    'certificationStatus','raw-unverified','modelVersion',snapshot->>'modelVersion','imageHash',repeat('B',64),
    'consent','{"shareImageForImprovement":false,"shareCorrectionForImprovement":true}'::jsonb,
    'clientMetadata','{"localizationVersion":"caissa-scanner-board-localizer/4"}'::jsonb);
begin
  if has_table_privilege('service_role','public.scanner_feedback_certifications','select')
    or has_table_privilege('service_role','public.scanner_feedback_review_audit','select')
    or exists (select from pg_proc where proname in ('submit_scanner_public_contribution_v1',
        'reserve_scanner_public_image_upload_v03','reserve_scanner_public_image_upload_v04',
        'submit_scanner_public_feedback_v03','caissa_account_scanner_public_evidence_count')
      and has_function_privilege('service_role',oid,'execute'))
    or exists (select from pg_proc where proname in ('submit_scanner_public_contribution_v2',
        'reserve_scanner_public_image_upload_v05','scanner_owner_key','read_scanner_owned_snapshot')
      and (has_function_privilege('anon',oid,'execute') or has_function_privilege('authenticated',oid,'execute')))
    then raise exception 'PRIVILEGES'; end if;
  foreach actor in array array[a,b] loop
    for attempt in 1..2 loop
      select * into strict contribution from public.submit_scanner_public_contribution_v2(
        actor,payload,repeat('C',64),null,'caissa-scanner-results-consent/1','scanner-review-consent-panel',
        snapshot,repeat('D',64),payload->'clientMetadata');
      if not contribution.accepted or contribution.duplicate is distinct from (attempt=2)
        or contribution.feedback_id=previous then raise exception 'OWNER_NAMESPACE'; end if;
    end loop;
    if not exists (select from public.read_scanner_owned_snapshot(actor,scan))
      or exists(select from public.scanner_reviewable_feedback where duplicate_suspected or evidence_fingerprint is not null)
      then raise exception 'REVIEW_SIGNAL'; end if;
    previous := contribution.feedback_id;
    if actor=a then
      if exists(select from public.read_scanner_owned_snapshot(b,scan)) then raise exception 'FOREIGN_READ'; end if;
      perform public.record_scanner_feedback_review_event(previous,b,'CASE_OPENED');
      select consent_id into strict receipt from public.scanner_public_consent_records where feedback_id=previous;
      perform public.withdraw_scanner_consent(a,receipt,'account-request-verified');
      if exists(select from public.scanner_reviewable_feedback where feedback_id=previous)
        or exists(select from public.read_scanner_owned_snapshot(a,scan)) then raise exception 'REACTIVATED'; end if;
      begin
        perform public.record_scanner_feedback_review_event(previous,b,'CASE_OPENED');
        raise exception 'REVIEW_REOPENED';
      exception when others then if sqlerrm<>'SCANNER_REVIEW_HELD' then raise; end if; end;
      begin
        perform public.record_scanner_feedback_certification(jsonb_build_object(
          'action','DUPLICATE','feedbackId',previous,'duplicateOf',gen_random_uuid()));
        raise exception 'COMPARISON_ACCEPTED';
      exception when others then if sqlerrm<>'SCANNER_COMPARISON_DISABLED' then raise; end if; end;
    end if;
  end loop;
  if (select count(distinct evidence_fingerprint) from public.scanner_public_feedback_raw
        where submitted_by in (a,b) and not duplicate_suspected) <> 2
    or (select count(*) from public.scanner_reviewable_feedback where submitted_by in (a,b)) <> 1
    or (select count(*) from public.scanner_feedback_review_audit where reviewer_id=b)<>1
    then raise exception 'EVIDENCE_ISOLATION'; end if;
end $test$;
rollback;
\echo 'Owner isolation, retry, withdrawal, audit and ACL checks passed.'
