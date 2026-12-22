-- APPLY COPY. Paste this file only into the Supabase SQL editor.
-- Git record (never executed): supabase/migrations/20261221120000_vcp_results_export.sql
-- Version: 20261221120000_vcp_results_export
-- The body is identical to the git record. The tracking insert is in this
-- same transaction so a failure leaves nothing registered.
-- The Supabase CLI is never used.
--
-- WHAT THIS MIGRATION DOES
-- A staff export of saved tests and answers, protected by a staff code that
-- is checked inside the database. The browser calls the two export RPCs with
-- the public anon key and the staff code. No server route, no service role
-- key, no environment variable.
--   1. vcp.staff_access: one row at most (id 1), holding only the sha256 of
--      the normalised staff code. RLS enabled and forced, no policies, every
--      privilege revoked from public, anon, authenticated and service_role.
--      This migration inserts NO row: until the separate ops file
--      20261221120000_vcp_results_export.set_staff_code.sql is run, every
--      export call is refused.
--   2. vcp.staff_code_ok(text): private helper. Normalises the code (letters
--      and digits only, upper case), refuses fewer than 20 characters, and
--      returns true only when a row exists and the hash matches. Never null.
--      EXECUTE revoked from public, anon, authenticated and service_role.
--   3. public.vcp_export_tests(text): one object per vcp.test_quality row.
--   4. public.vcp_export_answers(text): one object per vcp.responses row of
--      a session that has at least one vcp.test_quality row.
-- Both export RPCs refuse with SQLSTATE 42501 and the message not allowed,
-- the same in every case (wrong code, short code, null code, no stored hash),
-- before reading any table. They never return rows on refusal.
-- Crowded means the latest test_started event of the session has payload key
-- crowding equal to crowded. Anything else is isolated. The column
-- presentations.crowding_spec is not used: letter presentations fill it too.
-- No existing table, column, check, function or grant changes.
--
-- Tables and columns read, each proven in these migration files:
--   vcp.sessions: 20260908120000_vcp_initial_schema, test_mode from
--     20261101120000_vcp_landolt
--   vcp.test_quality: 20260908120000_vcp_initial_schema, and
--     borderline_pass_count, slow_answer_count,
--     slow_answer_threshold_ms, median_latency_ms and stop_reason from
--     20261205120000_vcp_validity_record
--   vcp.calibrations: 20260908120000_vcp_initial_schema, the three card and
--     ruler quality columns from 20261205120000_vcp_validity_record
--   vcp.presentations: 20260908120000_vcp_initial_schema, is_practice and
--     landolt_direction from 20261101120000_vcp_landolt
--   vcp.responses: 20260908120000_vcp_initial_schema, response_direction
--     from 20261101120000_vcp_landolt
--   vcp.session_events: 20260908120000_vcp_initial_schema
--
-- Custom SQLSTATE contract (client code depends on these; do not renumber):
--   V0001 session not found
--   V0002 version conflict, expected version did not match
--   V0003 presentation does not belong to that session
--   V0004 required key missing from a jsonb argument
--   V0005 no presentation row updated, id missing or wrong session
--   V0006 concurrent submission in flight, safe to retry
--   V0007 test mode set after the session left status created
--   V0008 distance readings batch refused
-- This migration adds no custom code. Refusal uses the standard 42501.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. vcp.staff_access
-- ---------------------------------------------------------------------------

create table vcp.staff_access (
  id smallint not null default 1,
  code_sha256 bytea not null,
  updated_at timestamptz not null default now(),
  constraint staff_access_pkey primary key (id),
  constraint staff_access_single_row_chk check (id = 1),
  constraint staff_access_code_sha256_chk check (octet_length(code_sha256) = 32)
);

alter table vcp.staff_access enable row level security;
alter table vcp.staff_access force row level security;
revoke all on table vcp.staff_access from public, anon, authenticated, service_role;

comment on table vcp.staff_access is
  'One row at most. sha256 of the normalised staff code for the results export. Never holds the code itself. Set only by the ops file set_staff_code.';

-- ---------------------------------------------------------------------------
-- 2. vcp.staff_code_ok (private helper)
-- Returns true only when a staff_access row exists and the sha256 of the
-- normalised code equals the stored hash. Every other path returns false.
-- ---------------------------------------------------------------------------

create or replace function vcp.staff_code_ok(
  p_staff_code text
)
returns boolean
language plpgsql
stable
security definer
set search_path to ''
as $fn$
declare
  v_normalised text;
  v_stored bytea;
begin
  if p_staff_code is null then
    return false;
  end if;

  v_normalised := pg_catalog.upper(
    pg_catalog.regexp_replace(p_staff_code, '[^A-Za-z0-9]', '', 'g')
  );

  if v_normalised is null or pg_catalog.length(v_normalised) < 20 then
    return false;
  end if;

  select a.code_sha256
  into v_stored
  from vcp.staff_access a
  where a.id = 1;

  if not found or v_stored is null then
    return false;
  end if;

  return coalesce(
    pg_catalog.sha256(pg_catalog.convert_to(v_normalised, 'UTF8')) = v_stored,
    false
  );
end;
$fn$;

alter function vcp.staff_code_ok(text) owner to postgres;

revoke all on function vcp.staff_code_ok(text)
  from public, anon, authenticated, service_role;

comment on function vcp.staff_code_ok(text) is
  'Private. True only when a staff_access row exists and the hash of the normalised code matches. Never null. Called by the export RPCs.';

-- ---------------------------------------------------------------------------
-- 3. public.vcp_export_tests
-- One object per vcp.test_quality row (one per session and eye), ordered by
-- session created_at descending, then eye. Refuses with 42501 before reading
-- any table unless the staff code is accepted.
-- ---------------------------------------------------------------------------

create or replace function public.vcp_export_tests(
  p_staff_code text
)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $fn$
declare
  v_result jsonb;
begin
  if vcp.staff_code_ok(p_staff_code) is not true then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  with started as (
    select distinct on (e.session_id)
      e.session_id,
      e.payload
    from vcp.session_events e
    where e.type = 'test_started'
    order by e.session_id, e.created_at desc, e.id desc
  )
  select coalesce(
    pg_catalog.jsonb_agg(
      t.obj
      order by t.session_created_at desc, t.session_id, t.eye
    ),
    '[]'::pg_catalog.jsonb
  )
  into v_result
  from (
    select
      s.created_at as session_created_at,
      s.id as session_id,
      q.eye,
      pg_catalog.jsonb_build_object(
        'test_ref', pg_catalog.substr(s.id::text, 1, 8),
        'session_created_at', s.created_at,
        'session_status', s.status,
        'client_build', s.client_build,
        'test_type', case
          when s.test_mode = 'letters' then 'letters'
          when (st.payload ->> 'crowding') = 'crowded' then 'crowded C'
          else 'isolated C'
        end,
        'eye', q.eye,
        'correction', coalesce(
          st.payload ->> 'correction',
          (s.current_state -> 'run') ->> 'correction'
        ),
        'distance_requested_mm', q.distance_requested_mm,
        'distance_chosen_mm', q.distance_chosen_mm,
        'distance_observed_min_mm', q.distance_observed_min_mm,
        'distance_observed_max_mm', q.distance_observed_max_mm,
        'distance_confidence', q.distance_confidence,
        'final_logmar_step_index', q.final_logmar_step_index,
        'final_logmar', q.final_logmar,
        'final_snellen_label', q.final_snellen_label,
        'bounded_result_reason', q.bounded_result_reason,
        'stop_reason', q.stop_reason,
        'not_sure_count', q.not_sure_count,
        'interruptions', q.interruptions,
        'borderline_pass_count', q.borderline_pass_count,
        'slow_answer_count', q.slow_answer_count,
        'slow_answer_threshold_ms', q.slow_answer_threshold_ms,
        'median_latency_ms', q.median_latency_ms,
        'monitoring_modes_active', pg_catalog.to_jsonb(q.monitoring_modes_active),
        'screen_limited', q.screen_limited,
        'renderable_finest_logmar', q.renderable_finest_logmar,
        'renderable_coarsest_logmar', q.renderable_coarsest_logmar,
        'finest_limited_by', q.finest_limited_by,
        'coarsest_limited_by', q.coarsest_limited_by,
        'answers_count', (
          select pg_catalog.count(*)
          from vcp.presentations p
          where p.session_id = q.session_id
            and p.eye = q.eye
            and not p.is_practice
            and exists (
              select 1
              from vcp.responses r
              where r.presentation_id = p.id
            )
        ),
        'calibration', pg_catalog.jsonb_build_object(
          'calibration_method', cal.method,
          'calibrated_at', cal.calibrated_at,
          'css_px_per_mm', cal.css_px_per_mm,
          'card_width_css_px', cal.card_width_css_px,
          'device_pixel_ratio', cal.device_pixel_ratio,
          'viewport_width_css_px', cal.viewport_width_css_px,
          'viewport_height_css_px', cal.viewport_height_css_px,
          'screen_width_css_px', cal.screen_width_css_px,
          'screen_height_css_px', cal.screen_height_css_px,
          'user_agent', cal.user_agent,
          'card_match_attempt_count', cal.card_match_attempt_count,
          'card_match_disagreement_percent', cal.card_match_disagreement_percent,
          'ruler_bar_measured_mm', cal.ruler_bar_measured_mm
        )
      ) as obj
    from vcp.test_quality q
    inner join vcp.sessions s on s.id = q.session_id
    left join started st on st.session_id = q.session_id
    left join lateral (
      select
        c.method,
        c.calibrated_at,
        c.css_px_per_mm,
        c.card_width_css_px,
        c.device_pixel_ratio,
        c.viewport_width_css_px,
        c.viewport_height_css_px,
        c.screen_width_css_px,
        c.screen_height_css_px,
        c.user_agent,
        c.card_match_attempt_count,
        c.card_match_disagreement_percent,
        c.ruler_bar_measured_mm
      from vcp.calibrations c
      where (q.calibration_id is not null and c.id = q.calibration_id)
         or (q.calibration_id is null and c.session_id = q.session_id)
      order by c.calibrated_at desc, c.created_at desc, c.id desc
      limit 1
    ) cal on true
  ) t;

  return v_result;
end;
$fn$;

alter function public.vcp_export_tests(text) owner to postgres;

comment on function public.vcp_export_tests(text) is
  'Staff export. One object per test_quality row. Refuses with 42501 not allowed unless vcp.staff_code_ok accepts the code.';

-- ---------------------------------------------------------------------------
-- 4. public.vcp_export_answers
-- One object per vcp.responses row of a session that has at least one
-- vcp.test_quality row, ordered by session created_at descending, then
-- trial_index, then responded_at. Same refusal as vcp_export_tests.
-- voided reads the payload key trial_index of trial_voided events, written
-- by testController.ts and landoltController.ts.
-- ---------------------------------------------------------------------------

create or replace function public.vcp_export_answers(
  p_staff_code text
)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $fn$
declare
  v_result jsonb;
begin
  if vcp.staff_code_ok(p_staff_code) is not true then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  with started as (
    select distinct on (e.session_id)
      e.session_id,
      e.payload
    from vcp.session_events e
    where e.type = 'test_started'
    order by e.session_id, e.created_at desc, e.id desc
  ),
  answer_rows as (
    select
      s.id as session_id,
      s.created_at as session_created_at,
      s.test_mode as session_test_mode,
      st.payload as started_payload,
      p.trial_index,
      p.is_practice,
      p.eye,
      p.format,
      p.logmar_step_index,
      p.logmar,
      p.distance_mm_requested,
      p.distance_mm_observed,
      case
        when p.format = 'landolt' then p.landolt_direction
        else p.optotypes[p.target_index + 1]
      end as shown,
      r.id as response_id,
      r.response_kind,
      r.response_letter,
      r.response_direction,
      r.latency_ms,
      r.responded_at,
      pg_catalog.row_number() over (
        partition by r.presentation_id
        order by r.responded_at, r.created_at, r.id
      ) as answer_number,
      exists (
        select 1
        from vcp.session_events v
        where v.session_id = p.session_id
          and v.type = 'trial_voided'
          and (v.payload ->> 'trial_index') = p.trial_index::text
      ) as voided
    from vcp.responses r
    inner join vcp.presentations p on p.id = r.presentation_id
    inner join vcp.sessions s on s.id = p.session_id
    left join started st on st.session_id = p.session_id
    where exists (
      select 1
      from vcp.test_quality q
      where q.session_id = p.session_id
    )
  )
  select coalesce(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'test_ref', pg_catalog.substr(a.session_id::text, 1, 8),
        'test_type', case
          when a.session_test_mode = 'letters' then 'letters'
          when (a.started_payload ->> 'crowding') = 'crowded' then 'crowded C'
          else 'isolated C'
        end,
        'trial_index', a.trial_index,
        'is_practice', a.is_practice,
        'eye', a.eye,
        'format', a.format,
        'logmar_step_index', a.logmar_step_index,
        'logmar', a.logmar,
        'distance_mm_requested', a.distance_mm_requested,
        'distance_mm_observed', a.distance_mm_observed,
        'shown', a.shown,
        'response_kind', a.response_kind,
        'answer', case
          when a.response_kind = 'not_sure' then null
          else coalesce(a.response_direction, a.response_letter)
        end,
        'correct', case
          when a.response_kind = 'not_sure' then null
          when a.response_kind = 'direction' then a.response_direction = a.shown
          when a.response_kind = 'letter' then a.response_letter = a.shown
          else null
        end,
        'latency_ms', a.latency_ms,
        'responded_at', a.responded_at,
        'answer_number', a.answer_number,
        'voided', a.voided
      )
      order by a.session_created_at desc, a.session_id, a.trial_index, a.responded_at, a.response_id
    ),
    '[]'::pg_catalog.jsonb
  )
  into v_result
  from answer_rows a;

  return v_result;
end;
$fn$;

alter function public.vcp_export_answers(text) owner to postgres;

comment on function public.vcp_export_answers(text) is
  'Staff export. One object per response of a session with a test_quality row. Refuses with 42501 not allowed unless vcp.staff_code_ok accepts the code.';

-- ---------------------------------------------------------------------------
-- Grants. Same pattern as 20261205120000_vcp_validity_record: EXECUTE for
-- anon only, the owner postgres keeps EXECUTE. The helper above gets no grant.
-- ---------------------------------------------------------------------------

revoke all on function public.vcp_export_tests(text)
  from public, anon, authenticated, service_role;
grant execute on function public.vcp_export_tests(text) to anon;

revoke all on function public.vcp_export_answers(text)
  from public, anon, authenticated, service_role;
grant execute on function public.vcp_export_answers(text) to anon;

-- Tracking registration (apply copy only). Same transaction as the body.
insert into vcp.schema_migrations (version)
  values ('20261221120000_vcp_results_export');

COMMIT;
