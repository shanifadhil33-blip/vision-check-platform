# Fingerprint baselines

Each entry records the output of `supabase/ops/fingerprint.sql` after a verified apply. `fingerprint.sql` is never edited. A changed fingerprint with no corresponding migration means the live schema drifted.

## 20260908120000_vcp_initial_schema

- Version: 20260908120000_vcp_initial_schema
- Applied: 2026-09-08
- Fingerprint: 9fecaa86562f6a2a9f42d916b52745c3
- Verify verdict: MIGRATION VERIFIED, 12 of 12 checks PASS
- Live deny test: sqlstate 42501, permission denied for schema vcp
- Tables: calibrations, distance_events, presentations, responses, schema_migrations, session_events, sessions, test_quality

## 20260908140000_vcp_rpc_surface

- Version: 20260908140000_vcp_rpc_surface
- Applied: 2026-09-09
- Note: applied with a defect, superseded by 20260908160000
- Verify verdict: MIGRATION VERIFIED, 11 of 11
- Smoketest at this point: FAILED, 9 of 18

## 20260908160000_vcp_rpc_coalesce_fix

- Version: 20260908160000_vcp_rpc_coalesce_fix
- Applied: 2026-09-10
- RPC fingerprint: 030cd0f61921171ac8af1bdce623fc14
- Table fingerprint: 9fecaa86562f6a2a9f42d916b52745c3, unchanged
- Verify verdict: MIGRATION VERIFIED, 11 of 11
- Smoketest verdict: SMOKE TEST PASSED, 18 of 18
- Live deny test: sqlstate 42501, permission denied for schema vcp
- Idempotency proven: same response uuid returned twice, duplicate true on the second call

## 20260922120000_vcp_privileges_tidy

- Version: 20260922120000_vcp_privileges_tidy
- Applied and verified: 2026-09-22
- RPC fingerprint: 338e4c3f4c61750da458455147e1110c (was 030cd0f61921171ac8af1bdce623fc14; changed because proacl no longer includes service_role)
- Table fingerprint: 9fecaa86562f6a2a9f42d916b52745c3 (unchanged)

## 20260923120000_vcp_get_answered_trials

- Version: 20260923120000_vcp_get_answered_trials
- Applied: 23 September 2026
- Smoke test: passed
- RPC surface fingerprint: 4174314eb9ad3ba7bbbf8cf2fa94e4df (was 338e4c3f4c61750da458455147e1110c; changed because vcp_get_answered_trials was added)
- Table fingerprint: 9fecaa86562f6a2a9f42d916b52745c3 (unchanged)

## 20260924120000_vcp_sweep_abandoned_sessions

- Version: 20260924120000_vcp_sweep_abandoned_sessions
- Applied: 24 September 2026
- Verified and smoke test: passed
- RPC surface fingerprint: 4174314eb9ad3ba7bbbf8cf2fa94e4df (unchanged; the fingerprint does not hash function bodies)
- Table fingerprint: 9fecaa86562f6a2a9f42d916b52745c3 (unchanged)
- Note: the first sweep closed every session left in created, paired, running or paused for more than 24 hours.

## 20260926120000_vcp_calibrations_method_ruler_bar

- Version: 20260926120000_vcp_calibrations_method_ruler_bar
- Applied: 27 September 2026
- Preflight: SAFE TO APPLY. Verify: MIGRATION VERIFIED, 5 of 5. Smoke test: SMOKE TEST PASSED, 4 of 4 (ruler-bar accepted, bogus rejected with 23514 on calibrations_method_chk, card-id1 accepted, test session removed)
- RPC surface fingerprint: 4174314eb9ad3ba7bbbf8cf2fa94e4df (unchanged)
- Table fingerprint: c9a26c7a6ec5def009a47167f889db5b (was 9fecaa86562f6a2a9f42d916b52745c3; changed because calibrations_method_chk now allows 'card-id1' and 'ruler-bar')
- Note: vcp.calibrations held 27 rows before and after.

## 20261101120000_vcp_landolt

- Version: 20261101120000_vcp_landolt
- Applied: 1 November 2026
- Live state before apply: every function body, every grant and the seven registered versions matched the migration files.
- Preflight: SAFE TO APPLY, 16 of 16 (961 presentations and 923 responses fit the new checks). Verify: MIGRATION VERIFIED, 28 of 28. Smoke test: 29 of 30 with cleanup PASS; r5 failed on the script's own expectation (the c22 exception block also undid its pairing call), corrected in the same commit as this entry. Test session removed.
- RPC surface fingerprint: 95ef606c838ebf8c8c35ce0995b95a41 (was 4174314eb9ad3ba7bbbf8cf2fa94e4df; changed because vcp_set_test_mode and vcp_submit_direction_response were added; every existing argument list and grant unchanged)
- Table fingerprint: 1413fe68f0de26ab6f788c105d58b825 (was c9a26c7a6ec5def009a47167f889db5b; changed by the new columns sessions.test_mode, presentations.is_practice and landolt_direction, responses.response_direction and test_quality.test_mode, and the added or widened checks)

## 20261107120000_vcp_distance_readings

- Version: 20261107120000_vcp_distance_readings
- Applied: 19 November 2026 (Dubai)
- Preflight: SAFE TO APPLY. Verify: MIGRATION VERIFIED, 11 of 11. Smoke test: SMOKE TEST PASSED, 13 of 13
- RPC surface fingerprint (fingerprint-rpc.sql): 48832bbd6960a336e7f3873d510a25bd (was 95ef606c838ebf8c8c35ce0995b95a41; changed because vcp_record_distance_readings was added)
- Table fingerprint (fingerprint.sql): 61dd02e3b843a62789dd019865d2262f (was 1413fe68f0de26ab6f788c105d58b825; changed by the new column distance_events.captured_at)
- Note: the only change is the new function public.vcp_record_distance_readings (EXECUTE for anon and postgres only) and the column vcp.distance_events.captured_at; table access lines unchanged.

## 20261205120000_vcp_validity_record

- Version: 20261205120000_vcp_validity_record
- Applied: 6 December 2026
- Preflight: SAFE TO APPLY. Verify: MIGRATION VERIFIED. Smoke test: SMOKE TEST PASSED (c01 to c07, r1 to r4)
- RPC surface fingerprint (fingerprint-rpc.sql): 48832bbd6960a336e7f3873d510a25bd (unchanged; two function bodies changed, and this script records names, arguments, grants and settings, not bodies; the bodies were checked by hash in the verify file)
- Table fingerprint (fingerprint.sql): 8e4c0967fdaea59fb67915a000a00548 (was 61dd02e3b843a62789dd019865d2262f; changed by eight new columns and seven new checks)

## 20261221120000_vcp_results_export

- Version: 20261221120000_vcp_results_export
- Applied: 22 December 2026, about 09:46 (Dubai)
- Preflight: SAFE TO APPLY. Verify: MIGRATION VERIFIED, 27 of 27. Smoke test: SMOKETEST PASS, 8 of 8 (tests_rows=59, answers_rows=1207; everything rolled back by the final raise)
- RPC surface fingerprint (fingerprint-rpc.sql): e95cf041428abc79d2c565fb4baac710 (was 48832bbd6960a336e7f3873d510a25bd; changed because vcp.staff_code_ok was added with EXECUTE for postgres only, and vcp_export_tests and vcp_export_answers were added; the 16 public vcp_ functions are EXECUTE for anon and postgres only)
- Table fingerprint (fingerprint.sql): cb96b688c1e211be25e75ddd02def8ad (was 8e4c0967fdaea59fb67915a000a00548; changed by the new table vcp.staff_access, 9 tables in total)

## Parked

- `vcp.calibrations.session_id` is a foreign key with no index. The only FK without one. Negligible at Phase A row counts.
- `vcp.presentations.logmar` reports nullable. It is derived from a NOT NULL column so it cannot be null in practice.
- `service_role` holds no EXECUTE on any public vcp_ RPC: 20260922120000_vcp_privileges_tidy revoked it from the ten original RPCs (tidy:26-54) and cleared the postgres default privileges for functions in public (tidy:75-76); every RPC added since revokes it in its own grant block.
