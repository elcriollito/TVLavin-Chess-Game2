-- Read-only Scanner prerequisites. Run before any change. No user data is read.
with capability as (
 select
   to_regclass('public.scanner_public_scans') is not null as baseline,
   to_regclass('public.scanner_public_image_upload_grants') is not null as grants_exist,
   to_regclass('public.scanner_public_training_permissions') is not null as training_structure_exists,
   to_regclass('public.scanner_public_consent_records') is not null as consent_exists,
   exists(select from information_schema.columns where table_schema='public' and table_name='scanner_public_consent_records' and column_name='scan_id' and is_nullable='YES') as allows_failed_scan,
   exists(select from information_schema.columns where table_schema='public' and table_name='scanner_public_scans' and column_name='inserted_at') as scan_time,
   (select count(*)=2 from information_schema.columns where table_schema='public' and table_name='scanner_public_image_upload_grants' and column_name in ('storage_deleted_at','storage_write_started_at')) as storage_lifecycle,
   to_regclass('public.scanner_reviewable_feedback') is not null as withdrawal_view,
   (select count(distinct proname)=3 from pg_proc where pronamespace='public'::regnamespace and proname in ('caissa_account_control_summary','caissa_account_storage_reference_count','caissa_account_scanner_public_evidence_count')) as account_compatible,
   (select count(distinct proname)=3 from pg_proc where pronamespace='public'::regnamespace and proname in ('scanner_mark_storage_attempt','withdraw_scanner_consent','export_caissa_scanner_public_data_page')
     and case when proname='scanner_mark_storage_attempt' then
       prorettype='trigger'::regtype and exists(select from pg_trigger t where t.tgfoid=pg_proc.oid and t.tgrelid=to_regclass('public.scanner_public_image_upload_grants') and not t.tgisinternal and t.tgenabled in ('O','A'))
     else has_function_privilege('service_role',oid,'execute') end
     and not has_function_privilege('anon',oid,'execute') and not has_function_privilege('authenticated',oid,'execute')) as protected_functions
)
select c.*, case
 when not baseline then 'NO_BASELINE'
 when not grants_exist and not training_structure_exists and not consent_exists and account_compatible and scan_time then 'CHECK_ORDERED_BASELINE'
 when grants_exist and training_structure_exists and consent_exists and allows_failed_scan and scan_time and storage_lifecycle and withdrawal_view and account_compatible and protected_functions then 'POSTCONDITIONS_PRESENT_DO_NOT_REPLAY'
 else 'HOLD_DIVERGENT_SCHEMA'
 end as decision from capability c;
