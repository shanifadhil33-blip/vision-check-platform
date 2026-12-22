-- PREFLIGHT. Read only. Paste into the Supabase SQL editor before the apply copy.
-- Version: 20261221120000_vcp_results_export
-- Confirms the database is in the state the migration files describe:
--   this version is not registered, and the latest registered version is
--     20261205120000_vcp_validity_record
--   the 8 vcp tables exist: sessions, calibrations, presentations, responses,
--     test_quality, session_events, distance_events, schema_migrations
--   the 14 public functions exist with their expected argument lists
--   vcp.staff_access, vcp.staff_code_ok(text), public.vcp_export_tests(text)
--     and public.vcp_export_answers(text) do not exist yet
--   server_version_num is at least 110000, and the built in functions
--     sha256(bytea) and convert_to(text, name) exist
-- SAFE TO APPLY only if every check passes.
-- One final result set: check, expected, observed, result, plus a verdict
-- row. The Supabase CLI is never used. No BEGIN/COMMIT. Catalogues and
-- to_regclass only; never information_schema.
-- The probe below only SELECTs. A missing relation is a FAIL row.
-- Run as postgres.

do $probe$
declare
  v_registered boolean;
  v_latest text;
begin
  perform set_config('vcp.preflight.export.registered', 'absent', false);
  perform set_config('vcp.preflight.export.latest', 'absent', false);

  if to_regclass('vcp.schema_migrations') is not null then
    execute $q$
      select exists (
        select 1
        from vcp.schema_migrations m
        where m.version = '20261221120000_vcp_results_export'
      )
    $q$ into v_registered;
    perform set_config(
      'vcp.preflight.export.registered',
      case when v_registered then 'true' else 'false' end,
      false
    );
    execute $q$
      select max(m.version) from vcp.schema_migrations m
    $q$ into v_latest;
    perform set_config('vcp.preflight.export.latest', coalesce(v_latest, 'none'), false);
  end if;
end
$probe$;

with
expected_tables as (
  select t.rel
  from (
    values
      ('vcp.sessions'),
      ('vcp.calibrations'),
      ('vcp.presentations'),
      ('vcp.responses'),
      ('vcp.test_quality'),
      ('vcp.session_events'),
      ('vcp.distance_events'),
      ('vcp.schema_migrations')
  ) as t(rel)
),
missing_tables as (
  select coalesce(pg_catalog.string_agg(e.rel, ', ' order by e.rel), 'none') as missing
  from expected_tables e
  where to_regclass(e.rel) is null
),
expected_functions as (
  select f.sig
  from (
    values
      ('public.vcp_create_session(integer, text)'),
      ('public.vcp_get_session(uuid)'),
      ('public.vcp_pair_session(uuid, integer)'),
      ('public.vcp_set_session_state(uuid, integer, text, jsonb)'),
      ('public.vcp_attach_calibration(uuid, jsonb)'),
      ('public.vcp_record_presentation(uuid, jsonb)'),
      ('public.vcp_record_rendered(uuid, uuid, double precision, double precision, timestamptz)'),
      ('public.vcp_submit_response(uuid, uuid, text, text, text, timestamptz, integer)'),
      ('public.vcp_append_event(uuid, text, jsonb)'),
      ('public.vcp_upsert_test_quality(uuid, text, jsonb)'),
      ('public.vcp_get_answered_trials(uuid)'),
      ('public.vcp_set_test_mode(uuid, text)'),
      ('public.vcp_submit_direction_response(uuid, uuid, text, text, text, timestamptz, integer)'),
      ('public.vcp_record_distance_readings(uuid, jsonb)')
  ) as f(sig)
),
function_counts as (
  select
    pg_catalog.count(*) filter (where to_regprocedure(f.sig) is not null) as present,
    coalesce(
      pg_catalog.string_agg(f.sig, ', ' order by f.sig) filter (where to_regprocedure(f.sig) is null),
      'none'
    ) as missing
  from expected_functions f
),
new_objects as (
  select coalesce(pg_catalog.string_agg(n.name, ', ' order by n.name), 'none') as present
  from (
    select 'vcp.staff_access' as name where to_regclass('vcp.staff_access') is not null
    union all
    select 'vcp.staff_code_ok' where exists (
      select 1
      from pg_catalog.pg_proc p
      join pg_catalog.pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'vcp' and p.proname = 'staff_code_ok'
    )
    union all
    select 'public.vcp_export_tests' where exists (
      select 1
      from pg_catalog.pg_proc p
      join pg_catalog.pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = 'vcp_export_tests'
    )
    union all
    select 'public.vcp_export_answers' where exists (
      select 1
      from pg_catalog.pg_proc p
      join pg_catalog.pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = 'vcp_export_answers'
    )
  ) n
),
checks as (
  select
    1 as check_ord,
    'version_not_registered'::text as check_name,
    'false'::text as expected,
    coalesce(current_setting('vcp.preflight.export.registered', true), 'absent')::text as observed,
    case
      when current_setting('vcp.preflight.export.registered', true) = 'false' then 'PASS'
      else 'FAIL'
    end::text as result
  union all
  select
    2,
    'latest_registered_version',
    '20261205120000_vcp_validity_record',
    coalesce(current_setting('vcp.preflight.export.latest', true), 'absent'),
    case
      when current_setting('vcp.preflight.export.latest', true) = '20261205120000_vcp_validity_record' then 'PASS'
      else 'FAIL'
    end
  union all
  select
    3,
    'eight_tables_present',
    'none missing',
    case when m.missing = 'none' then 'none missing' else 'missing: ' || m.missing end,
    case when m.missing = 'none' then 'PASS' else 'FAIL' end
  from missing_tables m
  union all
  select
    4,
    'fourteen_functions_present',
    'present=14 missing=none',
    'present=' || fc.present::text || ' missing=' || fc.missing,
    case when fc.present = 14 and fc.missing = 'none' then 'PASS' else 'FAIL' end
  from function_counts fc
  union all
  select
    5,
    'new_objects_absent',
    'none',
    (select present from new_objects),
    case when (select present from new_objects) = 'none' then 'PASS' else 'FAIL' end
  union all
  select
    6,
    'server_version_num_at_least_110000',
    '>= 110000',
    pg_catalog.current_setting('server_version_num'),
    case
      when pg_catalog.current_setting('server_version_num')::integer >= 110000 then 'PASS'
      else 'FAIL'
    end
  union all
  select
    7,
    'builtin_sha256_and_convert_to_present',
    'sha256=true convert_to=true',
    'sha256=' || (to_regprocedure('pg_catalog.sha256(bytea)') is not null)::text
      || ' convert_to=' || (to_regprocedure('pg_catalog.convert_to(text, name)') is not null)::text,
    case
      when to_regprocedure('pg_catalog.sha256(bytea)') is not null
        and to_regprocedure('pg_catalog.convert_to(text, name)') is not null
      then 'PASS'
      else 'FAIL'
    end
),
verdict as (
  select
    9 as check_ord,
    'verdict'::text as check_name,
    'SAFE TO APPLY'::text as expected,
    case
      when not exists (select 1 from checks c where c.result = 'FAIL')
      then 'SAFE TO APPLY'
      else 'DO NOT APPLY: ' || (
        select pg_catalog.string_agg(c.check_name, ', ' order by c.check_ord)
        from checks c
        where c.result = 'FAIL'
      )
    end::text as observed,
    case
      when not exists (select 1 from checks c where c.result = 'FAIL') then 'PASS'
      else 'FAIL'
    end::text as result
)
select "check", expected, observed, result
from (
  select check_ord, check_name as "check", expected, observed, result from checks
  union all
  select check_ord, check_name, expected, observed, result from verdict
) readout
order by check_ord;
