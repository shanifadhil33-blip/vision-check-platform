-- EMERGENCY ONLY. Do not run unless told to.
-- Version: 20261221120000_vcp_results_export
-- THIS SCRIPT RESTORES the state before 20261221120000_vcp_results_export:
--   - drops public.vcp_export_answers(text)
--   - drops public.vcp_export_tests(text)
--   - drops the private helper vcp.staff_code_ok(text)
--   - drops the table vcp.staff_access, with the stored staff code hash
--   - deletes the tracking row for 20261221120000_vcp_results_export
-- WHAT IT REOPENS: nothing is left unprotected. The staff export stops
-- working: every call fails because the functions no longer exist. The
-- stored hash is destroyed, so the staff code must be set again with the
-- set_staff_code file after any later re-apply. No test data is touched.
-- One transaction: a failure rolls back the whole script.
-- After a failure, run ROLLBACK on its own before anything else in the same editor tab.
-- The Supabase CLI is never used.

BEGIN;

drop function public.vcp_export_answers(text);

drop function public.vcp_export_tests(text);

drop function vcp.staff_code_ok(text);

drop table vcp.staff_access;

delete from vcp.schema_migrations
where version = '20261221120000_vcp_results_export';

COMMIT;
