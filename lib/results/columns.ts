/**
 * Column definitions for the two staff CSV exports. Pure: no React, no DOM,
 * no browser APIs.
 *
 * Each export is a list of { header, value } pairs, so a header and the cell
 * under it are written in the same place and cannot drift apart. Source keys
 * are the jsonb keys of public.vcp_export_tests and public.vcp_export_answers
 * (supabase/migrations/20261221120000_vcp_results_export.sql). A missing key
 * or a null value gives an empty cell.
 *
 * Dates and times are UK time (Europe/London), whatever the machine's zone.
 *
 * Excel turns a bare 6/6 into a date, 01234567 into 1234567 and 12345e10 into
 * 1.23E+14. So results are written as "Snellen 6/6", test refs as
 * "VC-01234567" and dates as YYYY-MM-DD.
 */

import type { CsvCell } from "./csv";

/** One element of either export array, as parsed from JSON. */
export type ExportObject = Readonly<Record<string, unknown>>;

export type Column = {
  header: string;
  /** The CSV cell. */
  value: (row: ExportObject) => CsvCell;
  /** The page table cell, only where it differs from the CSV. */
  display?: (row: ExportObject) => CsvCell;
};

// ---------------------------------------------------------------------------
// Value readers
// ---------------------------------------------------------------------------

function text(value: unknown): CsvCell {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  return null;
}

function num(value: unknown): CsvCell {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  return typeof value === "string" ? value : null;
}

/** Always text or empty, never a bare number, so Excel cannot convert it. */
function prefixed(prefix: string, value: unknown): string | null {
  const stored = text(value);
  return stored === null || stored === undefined || stored === "" ? null : `${prefix}${stored}`;
}

function yesNo(value: unknown): CsvCell {
  if (value === true) {
    return "Yes";
  }
  if (value === false) {
    return "No";
  }
  return null;
}

/** A known stored value gets its staff wording; anything else is shown as stored. */
function mapped(labels: Readonly<Record<string, string>>, value: unknown): CsvCell {
  if (typeof value !== "string") {
    return null;
  }
  return Object.hasOwn(labels, value) ? labels[value] : value;
}

function calibration(row: ExportObject): ExportObject {
  const nested = row.calibration;
  return nested !== null && typeof nested === "object" && !Array.isArray(nested)
    ? (nested as ExportObject)
    : {};
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

const UK_TIME_ZONE = "Europe/London";

const ukDateFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: UK_TIME_ZONE,
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

const ukTimeFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: UK_TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function ukParts(format: Intl.DateTimeFormat, instant: Date): Record<string, string> {
  const parts: Record<string, string> = {};
  for (const part of format.formatToParts(instant)) {
    parts[part.type] = part.value;
  }
  return parts;
}

function parseInstant(value: unknown): Date | null {
  if (typeof value !== "string" || value.length === 0) {
    return null;
  }
  const instant = new Date(value);
  return Number.isNaN(instant.getTime()) ? null : instant;
}

/** dd/mm/yyyy in UK time. Not a timestamp gives null. */
export function ukDate(value: unknown): string | null {
  const instant = parseInstant(value);
  if (instant === null) {
    return null;
  }
  const p = ukParts(ukDateFormat, instant);
  return `${p.day}/${p.month}/${p.year}`;
}

/** HH:mm (24 hour) in UK time. */
export function ukTime(value: unknown): string | null {
  const instant = parseInstant(value);
  if (instant === null) {
    return null;
  }
  const p = ukParts(ukTimeFormat, instant);
  return `${p.hour}:${p.minute}`;
}

/** HH:mm:ss (24 hour) in UK time. */
export function ukTimeWithSeconds(value: unknown): string | null {
  const instant = parseInstant(value);
  if (instant === null) {
    return null;
  }
  const p = ukParts(ukTimeFormat, instant);
  return `${p.hour}:${p.minute}:${p.second}`;
}

/** YYYY-MM-DD in UK time, for file names. */
export function ukFileDate(instant: Date): string {
  const p = ukParts(ukDateFormat, instant);
  return `${p.year}-${p.month}-${p.day}`;
}

/** YYYY-MM-DD in UK time, for CSV cells. Not a timestamp gives null. */
export function ukIsoDate(value: unknown): string | null {
  const instant = parseInstant(value);
  return instant === null ? null : ukFileDate(instant);
}

/** Millimetres to metres, 2 decimals, trailing zeros dropped: 2950 gives 2.95. */
export function metresFromMm(distanceMm: unknown): number | null {
  if (typeof distanceMm !== "number" || !Number.isFinite(distanceMm)) {
    return null;
  }
  return Math.round(distanceMm / 10) / 100;
}

export function exportFileName(kind: "tests" | "answers", now: Date): string {
  return `vision-check-${kind}-${ukFileDate(now)}.csv`;
}

// ---------------------------------------------------------------------------
// Staff wording for stored values
// ---------------------------------------------------------------------------

const EYE_LABELS: Readonly<Record<string, string>> = {
  right: "Right",
  left: "Left",
  both: "Both",
};

const CORRECTION_LABELS: Readonly<Record<string, string>> = {
  none: "None",
  glasses: "Glasses",
  contacts: "Contact lenses",
};

const RESULT_TYPE_LABELS: Readonly<Record<string, string>> = {
  measured: "Measured",
  "test-floor": "Smallest size reached",
  "screen-limited": "Screen limit",
  "not-measurable": "Below range",
  inconsistent: "Inconsistent",
};

const CALIBRATION_METHOD_LABELS: Readonly<Record<string, string>> = {
  "card-id1": "Bank card",
  "ruler-bar": "Ruler",
};

export function eyeLabel(value: unknown): CsvCell {
  return mapped(EYE_LABELS, value);
}

export function correctionLabel(value: unknown): CsvCell {
  return mapped(CORRECTION_LABELS, value);
}

export function resultTypeLabel(value: unknown): CsvCell {
  return mapped(RESULT_TYPE_LABELS, value);
}

export function calibrationMethodLabel(value: unknown): CsvCell {
  return mapped(CALIBRATION_METHOD_LABELS, value);
}

function joinedList(value: unknown): CsvCell {
  if (!Array.isArray(value)) {
    return null;
  }
  return value.filter((item): item is string => typeof item === "string").join("; ");
}

/** The start of the App version saved by every quick check, whatever its number. */
const QUICK_CHECK_BUILD_PREFIX = "m11-landolt-quick";

/** Quick checks and staff C tests are both stored as "crowded C"; the App version tells them apart. */
function testTypeCell(row: ExportObject): CsvCell {
  const build = row.client_build;
  return typeof build === "string" && build.startsWith(QUICK_CHECK_BUILD_PREFIX)
    ? "Quick Vision Check (crowded C)"
    : text(row.test_type);
}

function testRef(row: ExportObject): CsvCell {
  return prefixed("VC-", row.test_ref);
}

// ---------------------------------------------------------------------------
// Finished or not
// ---------------------------------------------------------------------------

/**
 * A test is finished when it has a result reason or a final logMAR. Both are
 * checked: older C tests finished with a result and no reason. logMAR 0 (6/6)
 * is a result, so this tests for a number, never for truthiness.
 */
export function isFinished(row: ExportObject): boolean {
  const reason = row.bounded_result_reason;
  return (
    (typeof reason === "string" && reason.length > 0) || typeof row.final_logmar === "number"
  );
}

/**
 * The cell for a finished test, empty for any other. The database defaults
 * not_sure_count and interruptions to 0 and screen_limited to false, so on an
 * unfinished test those values may never have been counted.
 */
function ifFinished(row: ExportObject, cell: CsvCell): CsvCell {
  return isFinished(row) ? cell : null;
}

function resultTypeCell(row: ExportObject): CsvCell {
  if (isFinished(row)) {
    return resultTypeLabel(row.bounded_result_reason);
  }
  return row.session_status === "complete" ? "No result saved" : "Not finished";
}

// ---------------------------------------------------------------------------
// Tests export
// ---------------------------------------------------------------------------

export const TEST_COLUMNS: readonly Column[] = [
  { header: "Test ref", value: testRef },
  {
    header: "Date",
    value: (r) => ukIsoDate(r.session_created_at),
    display: (r) => ukDate(r.session_created_at),
  },
  { header: "Time (UK)", value: (r) => ukTime(r.session_created_at) },
  { header: "Test type", value: testTypeCell },
  { header: "Eye", value: (r) => eyeLabel(r.eye) },
  { header: "Correction", value: (r) => correctionLabel(r.correction) },
  {
    header: "Result",
    value: (r) => prefixed("Snellen ", r.final_snellen_label),
    display: (r) => text(r.final_snellen_label),
  },
  { header: "Result logMAR", value: (r) => num(r.final_logmar) },
  { header: "Result type", value: resultTypeCell },
  { header: "Stopped early", value: (r) => text(r.stop_reason) },
  { header: "Session status", value: (r) => text(r.session_status) },
  { header: "Distance set m", value: (r) => metresFromMm(r.distance_requested_mm) },
  { header: "Distance chosen m", value: (r) => metresFromMm(r.distance_chosen_mm) },
  { header: "Distance measured min m", value: (r) => metresFromMm(r.distance_observed_min_mm) },
  { header: "Distance measured max m", value: (r) => metresFromMm(r.distance_observed_max_mm) },
  { header: "Distance confidence", value: (r) => num(r.distance_confidence) },
  { header: "Answers (including voided)", value: (r) => num(r.answers_count) },
  { header: "Not sure", value: (r) => ifFinished(r, num(r.not_sure_count)) },
  { header: "Interruptions", value: (r) => ifFinished(r, num(r.interruptions)) },
  { header: "Borderline passes", value: (r) => ifFinished(r, num(r.borderline_pass_count)) },
  { header: "Slow answers", value: (r) => ifFinished(r, num(r.slow_answer_count)) },
  { header: "Slow answer limit ms", value: (r) => ifFinished(r, num(r.slow_answer_threshold_ms)) },
  { header: "Median answer time ms", value: (r) => ifFinished(r, num(r.median_latency_ms)) },
  { header: "Movement monitoring", value: (r) => joinedList(r.monitoring_modes_active) },
  { header: "Screen limited", value: (r) => ifFinished(r, yesNo(r.screen_limited)) },
  { header: "Finest size screen can show logMAR", value: (r) => num(r.renderable_finest_logmar) },
  {
    header: "Largest size screen can show logMAR",
    value: (r) => num(r.renderable_coarsest_logmar),
  },
  { header: "Finest limited by", value: (r) => text(r.finest_limited_by) },
  { header: "Largest limited by", value: (r) => text(r.coarsest_limited_by) },
  {
    header: "Calibration method",
    value: (r) => calibrationMethodLabel(calibration(r).calibration_method),
  },
  { header: "Pixels per mm", value: (r) => num(calibration(r).css_px_per_mm) },
  { header: "Card width px", value: (r) => num(calibration(r).card_width_css_px) },
  { header: "Device pixel ratio", value: (r) => num(calibration(r).device_pixel_ratio) },
  { header: "Window width px", value: (r) => num(calibration(r).viewport_width_css_px) },
  { header: "Window height px", value: (r) => num(calibration(r).viewport_height_css_px) },
  { header: "Screen width px", value: (r) => num(calibration(r).screen_width_css_px) },
  { header: "Screen height px", value: (r) => num(calibration(r).screen_height_css_px) },
  { header: "Card match attempts", value: (r) => num(calibration(r).card_match_attempt_count) },
  {
    header: "Card match disagreement %",
    value: (r) => num(calibration(r).card_match_disagreement_percent),
  },
  { header: "Ruler bar measured mm", value: (r) => num(calibration(r).ruler_bar_measured_mm) },
  { header: "Browser", value: (r) => text(calibration(r).user_agent) },
  { header: "App version", value: (r) => text(r.client_build) },
];

// ---------------------------------------------------------------------------
// Answers export
// ---------------------------------------------------------------------------

function answerText(row: ExportObject): CsvCell {
  return row.response_kind === "not_sure" ? "Not sure" : text(row.answer);
}

export const ANSWER_COLUMNS: readonly Column[] = [
  { header: "Test ref", value: testRef },
  { header: "Test type", value: (r) => text(r.test_type) },
  { header: "Trial", value: (r) => num(r.trial_index) },
  { header: "Practice", value: (r) => yesNo(r.is_practice) },
  { header: "Eye", value: (r) => eyeLabel(r.eye) },
  { header: "Format", value: (r) => text(r.format) },
  { header: "Size logMAR", value: (r) => num(r.logmar) },
  { header: "Distance set m", value: (r) => metresFromMm(r.distance_mm_requested) },
  { header: "Distance measured m", value: (r) => metresFromMm(r.distance_mm_observed) },
  { header: "Shown", value: (r) => text(r.shown) },
  { header: "Answer", value: answerText },
  { header: "Correct", value: (r) => yesNo(r.correct) },
  { header: "Answer time ms", value: (r) => num(r.latency_ms) },
  { header: "Answered date", value: (r) => ukIsoDate(r.responded_at) },
  { header: "Answered time (UK)", value: (r) => ukTimeWithSeconds(r.responded_at) },
  { header: "Answer number", value: (r) => num(r.answer_number) },
  { header: "Voided", value: (r) => yesNo(r.voided) },
];

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

export function headersOf(columns: readonly Column[]): string[] {
  return columns.map((column) => column.header);
}

export function rowOf(columns: readonly Column[], row: ExportObject): CsvCell[] {
  return columns.map((column) => column.value(row));
}

/** The page table's version of a cell. */
export function displayCell(column: Column, row: ExportObject): CsvCell {
  return (column.display ?? column.value)(row);
}

export function summaryLine(testsCount: number, answersCount: number): string {
  const tests = testsCount === 1 ? "test" : "tests";
  const answers = answersCount === 1 ? "answer" : "answers";
  return `${testsCount} ${tests} and ${answersCount} ${answers}. Times are UK time.`;
}

/** The columns named, in the order named. Throws on a name that is not a header. */
export function pickColumns(columns: readonly Column[], headers: readonly string[]): Column[] {
  return headers.map((header) => {
    const found = columns.find((column) => column.header === header);
    if (found === undefined) {
      throw new Error(`No column named ${header}`);
    }
    return found;
  });
}

/** Newest session first. Rows with the same time keep their order. */
export function newestFirst(rows: readonly ExportObject[]): ExportObject[] {
  const timeOf = (row: ExportObject): number => {
    const instant = parseInstant(row.session_created_at);
    return instant === null ? Number.NEGATIVE_INFINITY : instant.getTime();
  };
  return [...rows].sort((a, b) => {
    const timeA = timeOf(a);
    const timeB = timeOf(b);
    return timeA === timeB ? 0 : timeB > timeA ? 1 : -1;
  });
}
