/**
 * The technical validity record (vcp.test_quality): pure builders for the
 * fields written when a test starts, as each size closes, at the end and
 * when it stops early, plus the consistency summary. Numbers and strings in,
 * plain objects out (AGENTS.md rule 1). Nothing here is shown to the person
 * taking the test.
 */

import type { RunContext } from "@/lib/session/loopState";
import { DEFAULT_TEST_DISTANCE_MM } from "./distanceSetup";
import type { CAttempt } from "./landoltStaircase";
import { PASS_MARK, type LevelRecord } from "./staircase";

/** An answer slower than this (strictly greater) counts as slow. */
export const SLOW_ANSWER_MS = 10000;

/** As spelled in the vcp.distance_events method list (initial_schema.sql:210-212). */
export const MARKER_CAMERA_MODE = "marker-camera";

export type AnswerTimeSummary = {
  slow_answer_count: number;
  slow_answer_threshold_ms: number;
  median_latency_ms: number | null;
};

/**
 * Slow count and median over the scored answers given. Null latencies are
 * left out of both. Slow means strictly over SLOW_ANSWER_MS. Median: middle
 * value of the sorted latencies; for an even count, the rounded mean of the
 * two middle values; null when there are none.
 */
export function answerTimeSummary(latenciesMs: readonly (number | null)[]): AnswerTimeSummary {
  const known = latenciesMs.filter((latencyMs): latencyMs is number => latencyMs !== null);
  const sorted = [...known].sort((a, b) => a - b);
  let median: number | null = null;
  if (sorted.length > 0) {
    const middle = Math.floor(sorted.length / 2);
    median =
      sorted.length % 2 === 1 ? sorted[middle]! : Math.round((sorted[middle - 1]! + sorted[middle]!) / 2);
  }
  return {
    slow_answer_count: known.filter((latencyMs) => latencyMs > SLOW_ANSWER_MS).length,
    slow_answer_threshold_ms: SLOW_ANSWER_MS,
    median_latency_ms: median,
  };
}

/**
 * Latencies of the scored answers: every answered trial except those listed
 * as excluded (voided letters or Cs, and practice Cs).
 */
export function scoredLatencies(
  answered: readonly { trialIndex: number; latencyMs: number | null }[],
  excludedTrialIndices: Iterable<number>,
): (number | null)[] {
  const excluded = new Set(excludedTrialIndices);
  return answered.filter((row) => !excluded.has(row.trialIndex)).map((row) => row.latencyMs);
}

/** Letters: levels the staircase has closed (passed or failed). Grows by one when a level closes. */
export function closedLevelCount(levels: readonly LevelRecord[]): number {
  return levels.filter((level) => level.passed !== null).length;
}

/** Letters: levels passed with exactly the pass mark (3 of 5). */
export function letterBorderlinePassCount(levels: readonly LevelRecord[]): number {
  return levels.filter((level) => level.passed === true && level.correct === PASS_MARK).length;
}

/**
 * Landolt C: sizes passed with exactly one wrong answer. Practice Cs never
 * enter the scoring module (landoltRun.ts), so they are never in attempts.
 */
export function landoltBorderlinePassCount(attempts: readonly CAttempt[]): number {
  return attempts.filter((attempt) => attempt.passed === true && attempt.wrong === 1).length;
}

export type DistanceAndRangeFields = {
  distance_requested_mm: number;
  distance_recommended_mm: number;
  distance_chosen_mm: number;
  renderable_finest_logmar: number;
  renderable_coarsest_logmar: number;
  finest_limited_by: RunContext["finestLimitedBy"];
  coarsest_limited_by: RunContext["coarsestLimitedBy"];
};

/** The one source for the distance and screen-limit fields, used by every quality write. */
export function distanceAndRangeFields(run: RunContext, distanceMm: number): DistanceAndRangeFields {
  const finestStepIndex = run.stepIndices[0];
  const coarsestStepIndex = run.stepIndices[run.stepIndices.length - 1];
  if (finestStepIndex === undefined || coarsestStepIndex === undefined) {
    throw new RangeError("run step indices are empty");
  }
  return {
    distance_requested_mm: distanceMm,
    distance_recommended_mm: DEFAULT_TEST_DISTANCE_MM,
    distance_chosen_mm: distanceMm,
    renderable_finest_logmar: finestStepIndex / 10,
    renderable_coarsest_logmar: coarsestStepIndex / 10,
    finest_limited_by: run.finestLimitedBy,
    coarsest_limited_by: run.coarsestLimitedBy,
  };
}

export type QualityStartFields = DistanceAndRangeFields & {
  calibration_id?: string;
  test_mode?: "landolt";
};

/**
 * The start write: distance, screen limit, the calibration when its id is
 * known, and test_mode for the Landolt C test only (the letter test keeps
 * the column default, letters).
 */
export function qualityStartFields(input: {
  run: RunContext;
  distanceMm: number;
  calibrationId: string | null;
  testMode: "letters" | "landolt";
}): QualityStartFields {
  const fields: QualityStartFields = distanceAndRangeFields(input.run, input.distanceMm);
  if (input.calibrationId !== null) {
    fields.calibration_id = input.calibrationId;
  }
  if (input.testMode === "landolt") {
    fields.test_mode = "landolt";
  }
  return fields;
}

export type QualityCountFields = {
  not_sure_count: number;
  interruptions: number;
  borderline_pass_count: number;
} & Partial<AnswerTimeSummary>;

/**
 * Counts for the size-close, end and stop writes. Answer times are left out
 * when they could not be read, so the row keeps the values it already has.
 */
export function qualityCountFields(input: {
  notSureCount: number;
  interruptions: number;
  borderlinePassCount: number;
  answerTimes: AnswerTimeSummary | null;
}): QualityCountFields {
  return {
    not_sure_count: input.notSureCount,
    interruptions: input.interruptions,
    borderline_pass_count: input.borderlinePassCount,
    ...(input.answerTimes ?? {}),
  };
}

/** Letter test only: marker-camera when movement ran and recorded at least one reading, else none. */
export function monitoringModesActive(movementRecordedReading: boolean): string[] {
  return movementRecordedReading ? [MARKER_CAMERA_MODE] : [];
}

/** A stop write (stop_reason) is never sent for a session that is complete. */
export function stopWriteAllowed(sessionStatus: string | null): boolean {
  return sessionStatus !== "complete";
}

/**
 * stop_reason for a test that ended early: the closeOpenSession reason as
 * given, or setup_ plus the setup problem for a stop for setup.
 */
export function stopReason(stop: { kind: "closed"; reason: string } | { kind: "setup"; reason: string }): string {
  return stop.kind === "setup" ? `setup_${stop.reason}` : stop.reason;
}

export type ClosedByIdStopFields = Partial<QualityStartFields> & { stop_reason: string };

/**
 * The stop write for a session closed by id (a stray close, a reload of the
 * C page, a resume that cannot go on): the start fields from the run saved in
 * the session, when both the run and the distance are known, plus stop_reason.
 * test_mode landolt is always present for a Landolt run. No counts and no
 * answer times: the page closing it never ran the test.
 */
export function closedByIdStopFields(input: {
  run: RunContext | null;
  distanceMm: number | null;
  testMode: "letters" | "landolt";
  reason: string;
}): ClosedByIdStopFields {
  if (input.run !== null && input.distanceMm !== null) {
    return {
      ...qualityStartFields({
        run: input.run,
        distanceMm: input.distanceMm,
        calibrationId: null,
        testMode: input.testMode,
      }),
      stop_reason: input.reason,
    };
  }
  return input.testMode === "landolt"
    ? { test_mode: "landolt", stop_reason: input.reason }
    : { stop_reason: input.reason };
}
