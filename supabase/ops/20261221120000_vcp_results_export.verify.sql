-- VERIFY. Read only. Paste into the Supabase SQL editor after the apply copy.
-- Version: 20261221120000_vcp_results_export
-- Checks:
--   the tracking row is registered once
--   vcp.staff_access exists with its three columns and three constraints,
--     RLS enabled and forced, no policies, no ACL entry and no privilege for
--     public, anon, authenticated or service_role, and zero rows
--   vcp.staff_code_ok(text): security definer, owner postgres, empty
--     search_path, stable, returns boolean, and no EXECUTE for public, anon,
--     authenticated or service_role
--   public.vcp_export_tests(text) and public.vcp_export_answers(text):
--     security definer, owner postgres, empty search_path, stable, return
--     jsonb, EXECUTE for anon and postgres only
--   the hash of all three function bodies against the migration file
--   behaviour: with no staff_access row, both export RPCs refuse a 25
--     character code with SQLSTATE 42501 and the exact message not allowed
-- Expected body hashes computed from the migration file, carriage returns
-- removed:
--   vcp.staff_code_ok         d5c942f37c86c38f699bb16b06cd3267
--   vcp_export_tests          20591561bdf11e3e8fe464a0adc4146d
--   vcp_export_answers        69f61aa9ce6cc08c38a65cea6b466daf
-- One final result set: check, expected, observed, result, plus a verdict
-- row. The Supabase CLI is never used. No BEGIN/COMMIT. Catalogues only;
-- never information_schema.
-- The probe below writes nothing. It counts rows and calls the two export
-- RPCs, which refuse before reading any table. A missing relation or
-- function leaves the GUC at absent, and the check that needed it FAILs.
-- Run straight after apply, BEFORE the set_staff_code file: the row count
-- check expects zero rows.
-- Run as postgres.

do $probe$
declare
  v_count bigint;
  v_result jsonb;
begin
  perform set_config('vcp.verify.export.tracking_count', 'absent', false);
  perform set_config('vcp.verify.export.staff_rows', 'absent', false);
  perform set_config('vcp.verify.export.tests_refusal', 'absent', false);
  perform set_config('vcp.verify.export.answers_refusal', 'absent', false);

  if to_regclass('vcp.schema_migrations') is not null then
    execute $q$
      select count(*)::bigint
      from vcp.schema_migrations m
      where m.version = '20261221120000_vcp_results_export'
    $q$ into v_count;
    perform set_config('vcp.verify.export.tracking_count', v_count::text, false);
  end if;

  if to_regclass('vcp.staff_access') is not null then
    execute 'select count(*)::bigint from vcp.staff_access' into v_count;
    perform set_config('vcp.verify.export.staff_rows', v_count::text, false);
  end if;

  if to_regprocedure('public.vcp_export_tests(text)') is not null then
    begin
      execute 'select public.vcp_export_tests($1)'
        into v_result
        using 'VERIFYNOROWVERIFYNOROWVERI';
      perform set_config('vcp.verify.export.tests_refusal', 'returned without error', false);
    exception when others then
      perform set_config('vcp.verify.export.tests_refusal', SQLSTATE || ' ' || SQLERRM, false);
    end;
  end if;

  if to_regprocedure('public.vcp_export_answers(text)') is not null then
    begin
      execute 'select public.vcp_export_answers($1)'
        into v_result
        using 'VERIFYNOROWVERIFYNOROWVERI';
      perform set_config('vcp.verify.export.answers_refusal', 'returned without error', false);
    exception when others then
      perform set_config('vcp.verify.export.answers_refusal', SQLSTATE || ' ' || SQLERRM, false);
    end;
  end if;
end
$probe$;

with
expected_columns as (
  select *
  from (
    values
      (1, 'id', 'smallint notnull=true default=1'),
      (2, 'code_sha256', 'bytea notnull=true default=none'),
      (3, 'updated_at', 'timestamp with time zone notnull=true default=now()')
  ) as e(ord, col, shape)
),
col_shape as (
  select
    e.ord,
    e.col,
    e.shape,
    (
      select
        pg_catalog.format_type(a.atttypid, a.atttypmod)
          || ' notnull=' || a.attnotnull::text
          || ' default=' || coalesce(pg_catalog.pg_get_expr(d.adbin, d.adrelid), 'none')
      from pg_catalog.pg_attribute a
      left join pg_catalog.pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
      where a.attrelid = to_regclass('vcp.staff_access')
        and a.attname = e.col
        and not a.attisdropped
    ) as observed
  from expected_columns e
),
expected_constraints as (
  select *
  from (
    values
      (1, 'staff_access_pkey', 'p'),
      (2, 'staff_access_single_row_chk', 'c'),
      (3, 'staff_access_code_sha256_chk', 'c')
  ) as e(ord, conname, contype)
),
constraint_shape as (
  select
    e.ord,
    e.conname,
    e.contype,
    (
      select 'type=' || c.contype::text || ' validated=' || c.convalidated::text
      from pg_catalog.pg_constraint c
      where c.conrelid = to_regclass('vcp.staff_access')
        and c.conname = e.conname
    ) as observed
  from expected_constraints e
),
table_meta as (
  select
    case
      when to_regclass('vcp.staff_access') is null then 'absent'
      else (
        select
          'rls=' || c.relrowsecurity::text || ' force=' || c.relforcerowsecurity::text
        from pg_catalog.pg_class c
        where c.oid = to_regclass('vcp.staff_access')
      )
    end as rls,
    case
      when to_regclass('vcp.staff_access') is null then 'absent'
      else (
        select pg_catalog.count(*)::text
        from pg_catalog.pg_policy pol
        where pol.polrelid = to_regclass('vcp.staff_access')
      )
    end as policies,
    case
      when to_regclass('vcp.staff_access') is null then 'absent'
      else coalesce(
        (
          select pg_catalog.string_agg(distinct
            case when a.grantee = 0 then 'public' else pg_catalog.pg_get_userbyid(a.grantee)::text end,
            ', ')
          from pg_catalog.pg_class c
          cross join lateral pg_catalog.aclexplode(
            coalesce(c.relacl, pg_catalog.acldefault('r', c.relowner))
          ) a
          where c.oid = to_regclass('vcp.staff_access')
            and (
              a.grantee = 0
              or a.grantee in (
                select r.oid
                from pg_catalog.pg_roles r
                where r.rolname in ('anon', 'authenticated', 'service_role')
              )
            )
        ),
        'none'
      )
    end as acl_entries,
    case
      when to_regclass('vcp.staff_access') is null then 'absent'
      else
        'anon=' || pg_catalog.has_table_privilege('anon', to_regclass('vcp.staff_access'),
          'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')::text
        || ' authenticated=' || pg_catalog.has_table_privilege('authenticated', to_regclass('vcp.staff_access'),
          'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')::text
        || ' service_role=' || pg_catalog.has_table_privilege('service_role', to_regclass('vcp.staff_access'),
          'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')::text
    end as privileges
),
fn_list as (
  select f.ord, f.name, to_regprocedure(f.sig) as oid, f.body_md5, f.signature, f.grants
  from (
    values
      (
        1,
        'vcp.staff_code_ok',
        'vcp.staff_code_ok(text)',
        'd5c942f37c86c38f699bb16b06cd3267',
        'args=p_staff_code text returns=boolean',
        'anon=false authenticated=false service_role=false public=false postgres=true'
      ),
      (
        2,
        'vcp_export_tests',
        'public.vcp_export_tests(text)',
        '20591561bdf11e3e8fe464a0adc4146d',
        'args=p_staff_code text returns=jsonb',
        'anon=true authenticated=false service_role=false public=false postgres=true'
      ),
      (
        3,
        'vcp_export_answers',
        'public.vcp_export_answers(text)',
        '69f61aa9ce6cc08c38a65cea6b466daf',
        'args=p_staff_code text returns=jsonb',
        'anon=true authenticated=false service_role=false public=false postgres=true'
      )
  ) as f(ord, name, sig, body_md5, signature, grants)
),
fn_meta as (
  select
    f.ord,
    f.name,
    f.body_md5,
    f.signature as expected_signature,
    f.grants as expected_grants,
    case
      when f.oid is null then 'absent'
      else pg_catalog.md5(pg_catalog.replace(p.prosrc, pg_catalog.chr(13), ''))
    end as observed_md5,
    case
      when f.oid is null then 'absent'
      else
        'args=' || pg_catalog.pg_get_function_identity_arguments(f.oid)
        || ' returns=' || pg_catalog.pg_get_function_result(f.oid)
    end as signature,
    case
      when f.oid is null then 'absent'
      else
        'secdef=' || p.prosecdef::text
        || ' owner=' || pg_catalog.pg_get_userbyid(p.proowner)::text
        || ' volatility=' || p.provolatile::text
        || ' search_path_empty=' || (
          exists (
            select 1
            from pg_catalog.unnest(coalesce(p.proconfig, array[]::text[])) as cfg(val)
            where cfg.val = 'search_path=' or cfg.val = 'search_path=""'
          )
        )::text
    end as meta,
    case
      when f.oid is null then 'absent'
      else
        'anon=' || pg_catalog.has_function_privilege('anon', f.oid, 'EXECUTE')::text
        || ' authenticated=' || pg_catalog.has_function_privilege('authenticated', f.oid, 'EXECUTE')::text
        || ' service_role=' || pg_catalog.has_function_privilege('service_role', f.oid, 'EXECUTE')::text
        || ' public=' || (
          exists (
            select 1
            from pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
            where a.grantee = 0 and a.privilege_type = 'EXECUTE'
          )
        )::text
        || ' postgres=' || pg_catalog.has_function_privilege('postgres', f.oid, 'EXECUTE')::text
    end as grants
  from fn_list f
  left join pg_catalog.pg_proc p on p.oid = f.oid
),
checks as (
  select
    1 as check_ord,
    'version_registered_once'::text as check_name,
    '1'::text as expected,
    coalesce(current_setting('vcp.verify.export.tracking_count', true), 'absent')::text as observed,
    case
      when current_setting('vcp.verify.export.tracking_count', true) = '1' then 'PASS'
      else 'FAIL'
    end::text as result
  union all
  select
    10 + c.ord,
    'staff_access_column_' || c.col,
    c.shape,
    coalesce(c.observed, 'absent'),
    case when c.observed = c.shape then 'PASS' else 'FAIL' end
  from col_shape c
  union all
  select
    15 + k.ord,
    'staff_access_constraint_' || k.conname,
    'type=' || k.contype || ' validated=true',
    coalesce(k.observed, 'absent'),
    case when k.observed = 'type=' || k.contype || ' validated=true' then 'PASS' else 'FAIL' end
  from constraint_shape k
  union all
  select
    20,
    'staff_access_rls_enabled_and_forced',
    'rls=true force=true',
    coalesce(t.rls, 'absent'),
    case when t.rls = 'rls=true force=true' then 'PASS' else 'FAIL' end
  from table_meta t
  union all
  select
    21,
    'staff_access_no_policies',
    '0',
    coalesce(t.policies, 'absent'),
    case when t.policies = '0' then 'PASS' else 'FAIL' end
  from table_meta t
  union all
  select
    22,
    'staff_access_relacl_no_public_anon_authenticated_service_role',
    'none',
    coalesce(t.acl_entries, 'absent'),
    case when t.acl_entries = 'none' then 'PASS' else 'FAIL' end
  from table_meta t
  union all
  select
    23,
    'staff_access_no_table_privilege',
    'anon=false authenticated=false service_role=false',
    coalesce(t.privileges, 'absent'),
    case when t.privileges = 'anon=false authenticated=false service_role=false' then 'PASS' else 'FAIL' end
  from table_meta t
  union all
  select
    24,
    'staff_access_zero_rows',
    '0',
    coalesce(current_setting('vcp.verify.export.staff_rows', true), 'absent'),
    case when current_setting('vcp.verify.export.staff_rows', true) = '0' then 'PASS' else 'FAIL' end
  union all
  select
    30 + m.ord,
    'body_' || m.name,
    m.body_md5,
    m.observed_md5,
    case when m.observed_md5 = m.body_md5 then 'PASS' else 'FAIL' end
  from fn_meta m
  union all
  select
    35 + m.ord,
    'signature_' || m.name,
    m.expected_signature,
    m.signature,
    case when m.signature = m.expected_signature then 'PASS' else 'FAIL' end
  from fn_meta m
  union all
  select
    40 + m.ord,
    'meta_' || m.name,
    'secdef=true owner=postgres volatility=s search_path_empty=true',
    m.meta,
    case when m.meta = 'secdef=true owner=postgres volatility=s search_path_empty=true' then 'PASS' else 'FAIL' end
  from fn_meta m
  union all
  select
    50 + m.ord,
    'grants_' || m.name,
    m.expected_grants,
    m.grants,
    case when m.grants = m.expected_grants then 'PASS' else 'FAIL' end
  from fn_meta m
  union all
  select
    61,
    'refusal_vcp_export_tests_with_no_stored_hash',
    '42501 not allowed',
    coalesce(current_setting('vcp.verify.export.tests_refusal', true), 'absent'),
    case when current_setting('vcp.verify.export.tests_refusal', true) = '42501 not allowed' then 'PASS' else 'FAIL' end
  union all
  select
    62,
    'refusal_vcp_export_answers_with_no_stored_hash',
    '42501 not allowed',
    coalesce(current_setting('vcp.verify.export.answers_refusal', true), 'absent'),
    case when current_setting('vcp.verify.export.answers_refusal', true) = '42501 not allowed' then 'PASS' else 'FAIL' end
),
verdict as (
  select
    99 as check_ord,
    'verdict'::text as check_name,
    'MIGRATION VERIFIED'::text as expected,
    case
      when not exists (select 1 from checks c where c.result = 'FAIL')
      then 'MIGRATION VERIFIED'
      else 'VERIFICATION FAILED: ' || (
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
