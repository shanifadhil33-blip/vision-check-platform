import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  ANSWER_COLUMNS,
  TEST_COLUMNS,
  calibrationMethodLabel,
  correctionLabel,
  displayCell,
  exportFileName,
  eyeLabel,
  headersOf,
  isFinished,
  metresFromMm,
  newestFirst,
  pickColumns,
  resultTypeLabel,
  rowOf,
  summaryLine,
  ukDate,
  ukFileDate,
  ukIsoDate,
  ukTime,
  ukTimeWithSeconds,
  type ExportObject,
} from "./columns";
import { toCsv, type CsvCell } from "./csv";

const NULL_CALIBRATION = {
  calibration_method: null,
  calibrated_at: null,
  css_px_per_mm: null,
  card_width_css_px: null,
  device_pixel_ratio: null,
  viewport_width_css_px: null,
  viewport_height_css_px: null,
  screen_width_css_px: null,
  screen_height_css_px: null,
  user_agent: null,
  card_match_attempt_count: null,
  card_match_disagreement_percent: null,
  ruler_bar_measured_mm: null,
};

const FULL_TEST: ExportObject = {
  test_ref: "3f2a9c1b",
  session_created_at: "2026-12-16T05:57:58.123+00:00",
  session_status: "complete",
  client_build: "m10-landolt-crowding-1",
  test_type: "crowded C",
  eye: "right",
  correction: "contacts",
  distance_requested_mm: 3000,
  distance_chosen_mm: 2950,
  distance_observed_min_mm: 2955,
  distance_observed_max_mm: 3012.4,
  distance_confidence: 0.82,
  final_logmar_step_index: -1,
  final_logmar: -0.1,
  final_snellen_label: "6/5",
  bounded_result_reason: "measured",
  stop_reason: null,
  not_sure_count: 2,
  interruptions: 0,
  borderline_pass_count: 1,
  slow_answer_count: 3,
  slow_answer_threshold_ms: 8000,
  median_latency_ms: 2140,
  monitoring_modes_active: ["marker-camera", "motion-sensor"],
  screen_limited: false,
  renderable_finest_logmar: -0.3,
  renderable_coarsest_logmar: 1,
  finest_limited_by: "requested-bound",
  coarsest_limited_by: "viewport-size",
  answers_count: 24,
  calibration: {
    calibration_method: "card-id1",
    calibrated_at: "2026-07-01T12:00:00Z",
    css_px_per_mm: 3.7795,
    card_width_css_px: 323.5,
    device_pixel_ratio: 1.25,
    viewport_width_css_px: 1536,
    viewport_height_css_px: 730,
    screen_width_css_px: 1536,
    screen_height_css_px: 864,
    user_agent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
    card_match_attempt_count: 2,
    card_match_disagreement_percent: 0.8,
    ruler_bar_measured_mm: null,
  },
};

const NULL_CALIBRATION_TEST: ExportObject = {
  ...FULL_TEST,
  test_ref: "aa11bb22",
  calibration: NULL_CALIBRATION,
};

/** The four rows of the finished rule. Counts sit at the database defaults unless real. */
const UNFINISHED_TEST: ExportObject = {
  ...FULL_TEST,
  test_ref: "aaaa0001",
  session_status: "abandoned",
  final_logmar_step_index: null,
  final_logmar: null,
  final_snellen_label: null,
  bounded_result_reason: null,
  not_sure_count: 0,
  interruptions: 0,
  screen_limited: false,
};

const COMPLETE_WITHOUT_RESULT_TEST: ExportObject = {
  ...UNFINISHED_TEST,
  test_ref: "aaaa0002",
  session_status: "complete",
};

const FINISHED_ZERO_COUNTS_TEST: ExportObject = {
  ...FULL_TEST,
  test_ref: "aaaa0003",
  bounded_result_reason: "measured",
  not_sure_count: 0,
  screen_limited: false,
};

const FINISHED_WITHOUT_REASON_TEST: ExportObject = {
  ...FULL_TEST,
  test_ref: "aaaa0004",
  final_logmar_step_index: 0,
  final_logmar: 0,
  final_snellen_label: "6/6",
  bounded_result_reason: null,
  not_sure_count: 2,
};

const SPARSE_TEST: ExportObject = { test_ref: "00000000" };

const FORMULA_TEST: ExportObject = {
  ...FULL_TEST,
  test_ref: "=cmd|x",
  stop_reason: "-moved, again",
  monitoring_modes_active: [],
  calibration: null,
};

const LETTER_ANSWER: ExportObject = {
  test_ref: "3f2a9c1b",
  test_type: "letters",
  trial_index: 4,
  is_practice: false,
  eye: "both",
  format: "flanked-triplet",
  logmar_step_index: 2,
  logmar: 0.2,
  distance_mm_requested: 3000,
  distance_mm_observed: 2955,
  shown: "K",
  response_kind: "letter",
  answer: "K",
  correct: true,
  latency_ms: 1830,
  responded_at: "2026-07-01T12:00:05.500Z",
  answer_number: 1,
  voided: false,
};

const NOT_SURE_ANSWER: ExportObject = {
  ...LETTER_ANSWER,
  response_kind: "not_sure",
  answer: null,
  correct: null,
  voided: true,
};

const PRACTICE_C_ANSWER: ExportObject = {
  ...LETTER_ANSWER,
  test_type: "isolated C",
  format: "landolt",
  is_practice: true,
  eye: "left",
  logmar: -0.1,
  shown: "up",
  response_kind: "direction",
  answer: "down",
  correct: false,
  distance_mm_observed: null,
};

const SPARSE_ANSWER: ExportObject = {};

function cellOf(
  columns: typeof TEST_COLUMNS,
  row: ExportObject,
  header: string,
): CsvCell {
  const [column] = pickColumns(columns, [header]);
  if (column === undefined) {
    throw new Error(`no column ${header}`);
  }
  return column.value(row);
}

describe("ukDate and ukTime", () => {
  it("worked example 3: 2026-12-16T05:57:58Z is 16/12/2026 05:57 (winter, UTC+0)", () => {
    expect(ukDate("2026-12-16T05:57:58Z")).toBe("16/12/2026");
    expect(ukTime("2026-12-16T05:57:58Z")).toBe("05:57");
  });

  it("worked example 3: 2026-07-01T12:00:00Z is 01/07/2026 13:00 (summer time, UTC+1)", () => {
    expect(ukDate("2026-07-01T12:00:00Z")).toBe("01/07/2026");
    expect(ukTime("2026-07-01T12:00:00Z")).toBe("13:00");
  });

  it("rolls the date over at UK midnight in summer, not UTC midnight", () => {
    expect(ukDate("2026-07-01T23:30:00Z")).toBe("02/07/2026");
    expect(ukTime("2026-07-01T23:30:00Z")).toBe("00:30");
  });

  it("reads a Postgres timestamptz with an offset", () => {
    expect(ukTime("2026-12-16T05:57:58.123456+00:00")).toBe("05:57");
  });

  it("gives null for null, missing, empty and unparseable values", () => {
    expect(ukDate(null)).toBeNull();
    expect(ukDate(undefined)).toBeNull();
    expect(ukTime("")).toBeNull();
    expect(ukTime("not a date")).toBeNull();
  });
});

describe("ukTimeWithSeconds", () => {
  it("gives HH:mm:ss in UK time", () => {
    expect(ukTimeWithSeconds("2026-07-01T12:00:05.500Z")).toBe("13:00:05");
    expect(ukTimeWithSeconds("2026-12-16T05:57:58Z")).toBe("05:57:58");
  });
});

describe("ukFileDate and exportFileName", () => {
  it("uses the UK date, which is a day ahead of UTC late on a summer evening", () => {
    expect(ukFileDate(new Date("2026-07-01T23:30:00Z"))).toBe("2026-07-02");
  });

  it("names both files with the UK date", () => {
    const now = new Date("2026-12-22T10:00:00Z");
    expect(exportFileName("tests", now)).toBe("vision-check-tests-2026-12-22.csv");
    expect(exportFileName("answers", now)).toBe("vision-check-answers-2026-12-22.csv");
  });
});

describe("metresFromMm", () => {
  it("worked example 4: 3000 is 3, 2950 is 2.95, 2955 is 2.96, null is empty", () => {
    expect(metresFromMm(3000)).toBe(3);
    expect(metresFromMm(2950)).toBe(2.95);
    expect(metresFromMm(2955)).toBe(2.96);
    expect(metresFromMm(null)).toBeNull();
  });

  it("writes as 3 and 2.95 in a CSV, with no trailing zeros", () => {
    expect(toCsv(["m", "m"], [[metresFromMm(3000), metresFromMm(2950)]])).toBe(
      "\uFEFFm,m\r\n3,2.95\r\n",
    );
  });

  it("rounds just under a half down: 2954.9 is 2.95", () => {
    expect(metresFromMm(2954.9)).toBe(2.95);
  });

  it("gives null for missing and for text", () => {
    expect(metresFromMm(undefined)).toBeNull();
    expect(metresFromMm("3000")).toBeNull();
  });
});

describe("label mappings", () => {
  it("worked example 5: not-measurable is Below range, an unknown xyz stays xyz", () => {
    expect(resultTypeLabel("not-measurable")).toBe("Below range");
    expect(resultTypeLabel("xyz")).toBe("xyz");
  });

  it.each([
    ["measured", "Measured"],
    ["test-floor", "Smallest size reached"],
    ["screen-limited", "Screen limit"],
    ["inconsistent", "Inconsistent"],
  ])("result type %s is %s", (stored, label) => {
    expect(resultTypeLabel(stored)).toBe(label);
  });

  it("maps eye values and keeps an unknown one", () => {
    expect(eyeLabel("right")).toBe("Right");
    expect(eyeLabel("left")).toBe("Left");
    expect(eyeLabel("both")).toBe("Both");
    expect(eyeLabel("other")).toBe("other");
  });

  it("maps correction values and keeps an unknown one", () => {
    expect(correctionLabel("none")).toBe("None");
    expect(correctionLabel("glasses")).toBe("Glasses");
    expect(correctionLabel("contacts")).toBe("Contact lenses");
    expect(correctionLabel("monocle")).toBe("monocle");
  });

  it("maps calibration methods and keeps an unknown one", () => {
    expect(calibrationMethodLabel("card-id1")).toBe("Bank card");
    expect(calibrationMethodLabel("ruler-bar")).toBe("Ruler");
    expect(calibrationMethodLabel("tape")).toBe("tape");
  });

  it("does not treat an inherited object key as a known value", () => {
    expect(eyeLabel("toString")).toBe("toString");
  });

  it("gives null for null and missing", () => {
    expect(resultTypeLabel(null)).toBeNull();
    expect(eyeLabel(undefined)).toBeNull();
  });
});

describe("TEST_COLUMNS", () => {
  it("has the 42 headers in the agreed order", () => {
    expect(headersOf(TEST_COLUMNS)).toEqual([
      "Test ref",
      "Date",
      "Time (UK)",
      "Test type",
      "Eye",
      "Correction",
      "Result",
      "Result logMAR",
      "Result type",
      "Stopped early",
      "Session status",
      "Distance set m",
      "Distance chosen m",
      "Distance measured min m",
      "Distance measured max m",
      "Distance confidence",
      "Answers (including voided)",
      "Not sure",
      "Interruptions",
      "Borderline passes",
      "Slow answers",
      "Slow answer limit ms",
      "Median answer time ms",
      "Movement monitoring",
      "Screen limited",
      "Finest size screen can show logMAR",
      "Largest size screen can show logMAR",
      "Finest limited by",
      "Largest limited by",
      "Calibration method",
      "Pixels per mm",
      "Card width px",
      "Device pixel ratio",
      "Window width px",
      "Window height px",
      "Screen width px",
      "Screen height px",
      "Card match attempts",
      "Card match disagreement %",
      "Ruler bar measured mm",
      "Browser",
      "App version",
    ]);
  });

  it("has no Calibrated date or time: calibrated_at is when the test attached the calibration", () => {
    expect(headersOf(TEST_COLUMNS).filter((header) => /calibrated/i.test(header))).toEqual([]);
    expect(headersOf(TEST_COLUMNS)).toContain("Calibration method");
  });

  it("maps a full tests object cell by cell", () => {
    expect(rowOf(TEST_COLUMNS, FULL_TEST)).toEqual([
      "VC-3f2a9c1b",
      "2026-12-16",
      "05:57",
      "crowded C",
      "Right",
      "Contact lenses",
      "Snellen 6/5",
      -0.1,
      "Measured",
      null,
      "complete",
      3,
      2.95,
      2.96,
      3.01,
      0.82,
      24,
      2,
      0,
      1,
      3,
      8000,
      2140,
      "marker-camera; motion-sensor",
      "No",
      -0.3,
      1,
      "requested-bound",
      "viewport-size",
      "Bank card",
      3.7795,
      323.5,
      1.25,
      1536,
      730,
      1536,
      864,
      2,
      0.8,
      null,
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
      "m10-landolt-crowding-1",
    ]);
  });

  it("worked example 6: all-null calibration gives empty calibration cells and the header's column count", () => {
    const row = rowOf(TEST_COLUMNS, NULL_CALIBRATION_TEST);
    expect(row).toHaveLength(headersOf(TEST_COLUMNS).length);
    const calibrationHeaders = headersOf(TEST_COLUMNS).slice(
      headersOf(TEST_COLUMNS).indexOf("Calibration method"),
      headersOf(TEST_COLUMNS).indexOf("Browser") + 1,
    );
    expect(calibrationHeaders).toHaveLength(12);
    for (const header of calibrationHeaders) {
      expect(cellOf(TEST_COLUMNS, NULL_CALIBRATION_TEST, header)).toBeNull();
    }
    const csvLine = toCsv(headersOf(TEST_COLUMNS), [row]).split("\r\n")[1];
    expect(csvLine).toContain(`viewport-size${",".repeat(13)}m10-landolt-crowding-1`);
  });

  it("treats a missing or null calibration object like an all-null one", () => {
    expect(cellOf(TEST_COLUMNS, SPARSE_TEST, "Pixels per mm")).toBeNull();
    expect(cellOf(TEST_COLUMNS, FORMULA_TEST, "Browser")).toBeNull();
  });

  it("shows screen_limited true as Yes and an empty monitoring list as empty text", () => {
    const row = { ...FULL_TEST, screen_limited: true, monitoring_modes_active: [] };
    expect(cellOf(TEST_COLUMNS, row, "Screen limited")).toBe("Yes");
    expect(cellOf(TEST_COLUMNS, row, "Movement monitoring")).toBe("");
  });
});

describe("finished rule", () => {
  const FINISHED_ONLY_HEADERS = [
    "Not sure",
    "Interruptions",
    "Borderline passes",
    "Slow answers",
    "Slow answer limit ms",
    "Median answer time ms",
    "Screen limited",
  ];

  it.each([
    ["a reason and no logMAR", true, { bounded_result_reason: "not-measurable", final_logmar: null }],
    ["logMAR 0 and no reason", true, { bounded_result_reason: null, final_logmar: 0 }],
    ["neither", false, { bounded_result_reason: null, final_logmar: null }],
    ["an empty reason", false, { bounded_result_reason: "", final_logmar: null }],
    ["no keys at all", false, {}],
  ])("with %s, finished is %s", (_name, expected, row) => {
    expect(isFinished(row)).toBe(expected);
  });

  it.each(FINISHED_ONLY_HEADERS)("unfinished: %s is empty", (header) => {
    expect(cellOf(TEST_COLUMNS, UNFINISHED_TEST, header)).toBeNull();
    expect(cellOf(TEST_COLUMNS, COMPLETE_WITHOUT_RESULT_TEST, header)).toBeNull();
  });

  it("unfinished: Result type is Not finished, in the CSV and the page table", () => {
    const [column] = pickColumns(TEST_COLUMNS, ["Result type"]);
    expect(column?.value(UNFINISHED_TEST)).toBe("Not finished");
    expect(column && displayCell(column, UNFINISHED_TEST)).toBe("Not finished");
  });

  it("unfinished with session status complete: Result type is No result saved, in both", () => {
    const [column] = pickColumns(TEST_COLUMNS, ["Result type"]);
    expect(column?.value(COMPLETE_WITHOUT_RESULT_TEST)).toBe("No result saved");
    expect(column && displayCell(column, COMPLETE_WITHOUT_RESULT_TEST)).toBe("No result saved");
  });

  it("finished: a real 0 stays 0 and Screen limited stays No", () => {
    expect(cellOf(TEST_COLUMNS, FINISHED_ZERO_COUNTS_TEST, "Not sure")).toBe(0);
    expect(cellOf(TEST_COLUMNS, FINISHED_ZERO_COUNTS_TEST, "Interruptions")).toBe(0);
    expect(cellOf(TEST_COLUMNS, FINISHED_ZERO_COUNTS_TEST, "Screen limited")).toBe("No");
    expect(cellOf(TEST_COLUMNS, FINISHED_ZERO_COUNTS_TEST, "Result type")).toBe("Measured");
  });

  it("finished without a reason: logMAR 0 counts as a result, so Not sure is 2 and Result type is empty", () => {
    expect(cellOf(TEST_COLUMNS, FINISHED_WITHOUT_REASON_TEST, "Not sure")).toBe(2);
    expect(cellOf(TEST_COLUMNS, FINISHED_WITHOUT_REASON_TEST, "Result type")).toBeNull();
    expect(cellOf(TEST_COLUMNS, FINISHED_WITHOUT_REASON_TEST, "Result logMAR")).toBe(0);
  });
});

describe("keys read from the export SQL", () => {
  const sql = readFileSync(
    fileURLToPath(
      new URL("../../supabase/migrations/20261221120000_vcp_results_export.sql", import.meta.url),
    ),
    "utf8",
  );

  /** Keys of the jsonb objects between two markers: a quoted name and a comma at the start of a line. */
  function sqlKeys(from: string, to: string): string[] {
    const start = sql.indexOf(from);
    const end = sql.indexOf(to, start);
    if (start < 0 || end < 0) {
      throw new Error(`Not found in the migration: ${from} or ${to}`);
    }
    return [...sql.slice(start, end).matchAll(/^\s*'([a-z_]+)',/gm)].map((match) => match[1] ?? "");
  }

  /** The row, noting every key a column reads. */
  function recording(row: ExportObject, read: Set<string>): ExportObject {
    return new Proxy(row, {
      get(target, key) {
        read.add(String(key));
        return target[String(key)];
      },
    });
  }

  const testsStart = "function public.vcp_export_tests(";
  const calibrationStart = "'calibration', pg_catalog.jsonb_build_object(";

  it("every key the tests columns read exists in vcp_export_tests", () => {
    const topRead = new Set<string>();
    const calibrationRead = new Set<string>();
    for (const row of [FULL_TEST, UNFINISHED_TEST, FINISHED_WITHOUT_REASON_TEST]) {
      const calibration = recording(row.calibration as ExportObject, calibrationRead);
      rowOf(TEST_COLUMNS, recording({ ...row, calibration }, topRead));
    }
    topRead.delete("calibration");
    const topKeys = sqlKeys(testsStart, calibrationStart);
    const calibrationKeys = sqlKeys(calibrationStart, ") as obj");
    expect(sql).toContain(calibrationStart);
    expect([...topRead].filter((key) => !topKeys.includes(key))).toEqual([]);
    expect([...calibrationRead].filter((key) => !calibrationKeys.includes(key))).toEqual([]);
    expect(topRead.size).toBe(29);
    expect(calibrationRead.size).toBe(12);
  });

  it("every key the answers columns read exists in vcp_export_answers", () => {
    const read = new Set<string>();
    for (const row of [LETTER_ANSWER, NOT_SURE_ANSWER, PRACTICE_C_ANSWER]) {
      rowOf(ANSWER_COLUMNS, recording(row, read));
    }
    const keys = sqlKeys("function public.vcp_export_answers(", "into v_result");
    expect([...read].filter((key) => !keys.includes(key))).toEqual([]);
    expect(read.size).toBe(17);
  });
});

describe("ANSWER_COLUMNS", () => {
  it("has the 17 headers in the agreed order", () => {
    expect(headersOf(ANSWER_COLUMNS)).toEqual([
      "Test ref",
      "Test type",
      "Trial",
      "Practice",
      "Eye",
      "Format",
      "Size logMAR",
      "Distance set m",
      "Distance measured m",
      "Shown",
      "Answer",
      "Correct",
      "Answer time ms",
      "Answered date",
      "Answered time (UK)",
      "Answer number",
      "Voided",
    ]);
  });

  it("maps a letter answer cell by cell", () => {
    expect(rowOf(ANSWER_COLUMNS, LETTER_ANSWER)).toEqual([
      "VC-3f2a9c1b",
      "letters",
      4,
      "No",
      "Both",
      "flanked-triplet",
      0.2,
      3,
      2.96,
      "K",
      "K",
      "Yes",
      1830,
      "2026-07-01",
      "13:00:05",
      1,
      "No",
    ]);
  });

  it("writes Not sure for a not_sure answer, with Correct empty, and Voided Yes", () => {
    const row = rowOf(ANSWER_COLUMNS, NOT_SURE_ANSWER);
    const headers = headersOf(ANSWER_COLUMNS);
    expect(row[headers.indexOf("Answer")]).toBe("Not sure");
    expect(row[headers.indexOf("Correct")]).toBeNull();
    expect(row[headers.indexOf("Voided")]).toBe("Yes");
  });

  it("writes a wrong practice C answer as Practice Yes and Correct No", () => {
    const row = rowOf(ANSWER_COLUMNS, PRACTICE_C_ANSWER);
    const headers = headersOf(ANSWER_COLUMNS);
    expect(row[headers.indexOf("Practice")]).toBe("Yes");
    expect(row[headers.indexOf("Correct")]).toBe("No");
    expect(row[headers.indexOf("Answer")]).toBe("down");
    expect(row[headers.indexOf("Size logMAR")]).toBe(-0.1);
    expect(row[headers.indexOf("Distance measured m")]).toBeNull();
  });
});

describe("built files (worked example 7)", () => {
  const testSamples = [FULL_TEST, NULL_CALIBRATION_TEST, SPARSE_TEST, FORMULA_TEST];
  const answerSamples = [LETTER_ANSWER, NOT_SURE_ANSWER, PRACTICE_C_ANSWER, SPARSE_ANSWER];

  it("both files build without the length check throwing, one CSV line per row plus the header", () => {
    const testsCsv = toCsv(
      headersOf(TEST_COLUMNS),
      testSamples.map((row) => rowOf(TEST_COLUMNS, row)),
    );
    const answersCsv = toCsv(
      headersOf(ANSWER_COLUMNS),
      answerSamples.map((row) => rowOf(ANSWER_COLUMNS, row)),
    );
    expect(testsCsv.split("\r\n")).toHaveLength(testSamples.length + 2);
    expect(answersCsv.split("\r\n")).toHaveLength(answerSamples.length + 2);
  });

  it("guards formula-looking text in a mapped row and leaves the numeric logMAR alone", () => {
    const line = toCsv(headersOf(TEST_COLUMNS), [rowOf(TEST_COLUMNS, FORMULA_TEST)]).split(
      "\r\n",
    )[1];
    expect(line?.startsWith("VC-=cmd|x,")).toBe(true);
    expect(line).toContain(",Snellen 6/5,-0.1,Measured,\"'-moved, again\",complete,");
  });
});

describe("Excel-safe values", () => {
  const testsWith = (fields: ExportObject): ExportObject => ({ ...FULL_TEST, ...fields });

  /** One data row as fields, read back from the built CSV text. */
  function builtFields(columns: typeof TEST_COLUMNS, row: ExportObject): string[] {
    const line = toCsv(headersOf(columns), [rowOf(columns, row)]).split("\r\n")[1] ?? "";
    return [...`,${line}`.matchAll(/,("(?:[^"]|"")*"|[^,]*)/g)].map((match) => {
      const field = match[1] ?? "";
      return field.startsWith('"') ? field.slice(1, -1).replaceAll('""', '"') : field;
    });
  }

  it.each([
    ["6/6", "Snellen 6/6"],
    ["6/12", "Snellen 6/12"],
    [null, null],
    ["", null],
  ])("result %j is %j in the CSV", (stored, expected) => {
    expect(cellOf(TEST_COLUMNS, testsWith({ final_snellen_label: stored }), "Result")).toBe(
      expected,
    );
  });

  it("shows 6/6 as 6/6 in the page table", () => {
    const [column] = pickColumns(TEST_COLUMNS, ["Result"]);
    expect(column && displayCell(column, testsWith({ final_snellen_label: "6/6" }))).toBe("6/6");
  });

  it.each([
    ["01234567", "VC-01234567"],
    ["12345e10", "VC-12345e10"],
    [null, null],
    ["", null],
  ])("test ref %j is %j in both exports and the page table", (stored, expected) => {
    const row = { test_ref: stored };
    expect(cellOf(TEST_COLUMNS, row, "Test ref")).toBe(expected);
    expect(cellOf(ANSWER_COLUMNS, row, "Test ref")).toBe(expected);
    const [column] = pickColumns(TEST_COLUMNS, ["Test ref"]);
    expect(column && displayCell(column, row)).toBe(expected);
  });

  it("writes 2026-12-16 in the CSV and 16/12/2026 in the page table", () => {
    const row = { session_created_at: "2026-12-16T05:57:58Z" };
    const [column] = pickColumns(TEST_COLUMNS, ["Date"]);
    expect(column?.value(row)).toBe("2026-12-16");
    expect(column && displayCell(column, row)).toBe("16/12/2026");
  });

  it("uses the UK day in both date columns when summer time crosses midnight", () => {
    const at = "2026-07-01T23:30:00Z";
    const test = { session_created_at: at };
    expect(cellOf(TEST_COLUMNS, test, "Date")).toBe("2026-07-02");
    expect(cellOf(TEST_COLUMNS, test, "Time (UK)")).toBe("00:30");
    expect(cellOf(ANSWER_COLUMNS, { responded_at: at }, "Answered date")).toBe("2026-07-02");
  });

  it("gives null for a missing or unparseable CSV date", () => {
    expect(ukIsoDate(null)).toBeNull();
    expect(ukIsoDate("not a date")).toBeNull();
  });

  it("no text cell in either built file looks like a fraction, a whole number or an exponent", () => {
    const tests = [
      FULL_TEST,
      NULL_CALIBRATION_TEST,
      SPARSE_TEST,
      FORMULA_TEST,
      testsWith({ test_ref: "01234567", final_snellen_label: "6/6" }),
      testsWith({ test_ref: "12345e10", final_snellen_label: "6/12" }),
      testsWith({ test_ref: "12345678", final_snellen_label: "6/7.5" }),
    ];
    const answers = [
      LETTER_ANSWER,
      NOT_SURE_ANSWER,
      PRACTICE_C_ANSWER,
      SPARSE_ANSWER,
      { ...LETTER_ANSWER, test_ref: "01234567" },
      { ...LETTER_ANSWER, test_ref: "12345e10" },
    ];
    const risky: string[] = [];
    let textCells = 0;
    for (const [columns, rows] of [
      [TEST_COLUMNS, tests],
      [ANSWER_COLUMNS, answers],
    ] as const) {
      for (const row of rows) {
        const cells = rowOf(columns, row);
        const fields = builtFields(columns, row);
        expect(fields).toHaveLength(columns.length);
        cells.forEach((cell, index) => {
          if (typeof cell !== "string") {
            return;
          }
          textCells += 1;
          const field = fields[index] ?? "";
          if (/^\d+\/\d+$|^\d+$|^\d+e\d+$/i.test(field)) {
            risky.push(`${columns[index]?.header}: ${field}`);
          }
        });
      }
    }
    expect(textCells).toBeGreaterThan(100);
    expect(risky).toEqual([]);
  });
});

describe("summaryLine", () => {
  it.each([
    [1, 1, "1 test and 1 answer. Times are UK time."],
    [0, 0, "0 tests and 0 answers. Times are UK time."],
    [59, 1207, "59 tests and 1207 answers. Times are UK time."],
  ])("%i and %i", (testsCount, answersCount, expected) => {
    expect(summaryLine(testsCount, answersCount)).toBe(expected);
  });
});

describe("newestFirst", () => {
  it("orders by session time, newest first, keeping order within the same time", () => {
    const rows: ExportObject[] = [
      { test_ref: "old", session_created_at: "2026-12-01T09:00:00Z" },
      { test_ref: "new-right", session_created_at: "2026-12-20T09:00:00Z", eye: "right" },
      { test_ref: "missing" },
      { test_ref: "new-left", session_created_at: "2026-12-20T09:00:00Z", eye: "left" },
    ];
    expect(newestFirst(rows).map((row) => row.test_ref)).toEqual([
      "new-right",
      "new-left",
      "old",
      "missing",
    ]);
  });

  it("does not change the array it was given", () => {
    const rows: ExportObject[] = [
      { session_created_at: "2026-12-01T09:00:00Z" },
      { session_created_at: "2026-12-20T09:00:00Z" },
    ];
    newestFirst(rows);
    expect(rows[0]?.session_created_at).toBe("2026-12-01T09:00:00Z");
  });
});

describe("pickColumns", () => {
  it("throws on a header that does not exist", () => {
    expect(() => pickColumns(TEST_COLUMNS, ["Nope"])).toThrow("No column named Nope");
  });
});

describe("Test type of a quick check", () => {
  const row = (client_build: unknown) => ({ test_type: "crowded C", client_build });
  const testType = pickColumns(TEST_COLUMNS, ["Test type"])[0]!;

  it.each(["m11-landolt-quick-1", "m11-landolt-quick-2"])("%s is named, in the CSV and the table", (build) => {
    expect(testType.value(row(build))).toBe("Quick Vision Check (crowded C)");
    expect(displayCell(testType, row(build))).toBe("Quick Vision Check (crowded C)");
  });

  it.each(["m10-landolt-crowding-1", "x-m11-landolt-quick-1", null, undefined])("%s keeps its stored type", (build) => {
    expect(testType.value(row(build))).toBe("crowded C");
  });

  it("the answers file has no App version, so it keeps the stored type", () => {
    const answerType = pickColumns(ANSWER_COLUMNS, ["Test type"])[0]!;
    expect(answerType.value({ test_type: "crowded C" })).toBe("crowded C");
  });
});
