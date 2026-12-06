import { describe, expect, it } from "vitest";
import type { RunContext } from "@/lib/session/loopState";
import { answerC, planNextC, startLandoltPlan } from "./landoltRun";
import type { CAttempt } from "./landoltStaircase";
import {
  answerTimeSummary,
  closedByIdStopFields,
  closedLevelCount,
  distanceAndRangeFields,
  landoltBorderlinePassCount,
  letterBorderlinePassCount,
  MARKER_CAMERA_MODE,
  monitoringModesActive,
  qualityCountFields,
  qualityStartFields,
  scoredLatencies,
  SLOW_ANSWER_MS,
  stopReason,
  stopWriteAllowed,
} from "./qualityRecord";
import type { LevelRecord } from "./staircase";

function level(stepIndex: number, correct: number, passed: boolean | null): LevelRecord {
  return { stepIndex, letters: [], outcomes: [], scored: 5, correct, passed };
}

function attempt(stepIndex: number, wrong: number, passed: boolean | null): CAttempt {
  return { stepIndex, outcomes: [], correct: passed === true ? 4 : 0, wrong, notSure: 0, voids: 0, passed };
}

const RUN: RunContext = {
  correction: "glasses",
  stepIndices: [-1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  finestLimitedBy: "requested-bound",
  coarsestLimitedBy: "viewport-size",
  voidedTrialIndices: [],
};

describe("answerTimeSummary", () => {
  it("the slow limit is 10000 ms", () => {
    expect(SLOW_ANSWER_MS).toBe(10000);
  });

  it("[1200, 15000, 900, null, 10000]: 1 slow, median 5600 (mean of 1200 and 10000)", () => {
    expect(answerTimeSummary([1200, 15000, 900, null, 10000])).toEqual({
      slow_answer_count: 1,
      slow_answer_threshold_ms: 10000,
      median_latency_ms: 5600,
    });
  });

  it("10001 ms is slow; exactly 10000 ms is not", () => {
    expect(answerTimeSummary([10001])).toEqual({
      slow_answer_count: 1,
      slow_answer_threshold_ms: 10000,
      median_latency_ms: 10001,
    });
    expect(answerTimeSummary([10000])).toEqual({
      slow_answer_count: 0,
      slow_answer_threshold_ms: 10000,
      median_latency_ms: 10000,
    });
  });

  it("no answers, or only null latencies: no slow answers and no median", () => {
    expect(answerTimeSummary([])).toEqual({ slow_answer_count: 0, slow_answer_threshold_ms: 10000, median_latency_ms: null });
    expect(answerTimeSummary([null])).toEqual({
      slow_answer_count: 0,
      slow_answer_threshold_ms: 10000,
      median_latency_ms: null,
    });
  });

  it("odd count: the middle value after sorting; even count: the rounded mean of the middle two", () => {
    expect(answerTimeSummary([3000, 1000, 2000]).median_latency_ms).toBe(2000);
    expect(answerTimeSummary([1, 2]).median_latency_ms).toBe(2);
  });
});

describe("scoredLatencies", () => {
  it("leaves out the excluded trials (voided or practice) and keeps null latencies", () => {
    expect(
      scoredLatencies(
        [
          { trialIndex: 0, latencyMs: 900 },
          { trialIndex: 1, latencyMs: 20000 },
          { trialIndex: 2, latencyMs: null },
          { trialIndex: 3, latencyMs: 1500 },
        ],
        [1, 3],
      ),
    ).toEqual([900, null]);
  });
});

describe("letterBorderlinePassCount", () => {
  it("levels passed with 5, 3, 4, 3 correct and one failed with 2: 2 borderline", () => {
    expect(
      letterBorderlinePassCount([level(3, 5, true), level(2, 3, true), level(1, 4, true), level(0, 3, true), level(-1, 2, false)]),
    ).toBe(2);
  });

  it("an open level is never borderline, even with 3 correct so far", () => {
    expect(letterBorderlinePassCount([level(3, 3, null)])).toBe(0);
  });
});

describe("landoltBorderlinePassCount", () => {
  it("sizes passed with 0, 1, 1 wrong and one failed with 2 wrong: 2 borderline", () => {
    expect(
      landoltBorderlinePassCount([attempt(3, 0, true), attempt(2, 1, true), attempt(1, 1, true), attempt(0, 2, false)]),
    ).toBe(2);
  });
});

describe("landoltBorderlinePassCount with practice", () => {
  it("two practice Cs, one wrong and one right, never reach the attempts, so nothing is counted", () => {
    const fixed = () => 0;
    let plan = startLandoltPlan(RUN.stepIndices, fixed)!;
    const first = planNextC(plan, fixed)!;
    expect(first.practice).toBe(true);
    const wrongAnswer = first.direction === "up" ? "down" : "up";
    plan = answerC(plan, first, wrongAnswer).plan;
    const second = planNextC(plan, fixed)!;
    expect(second.practice).toBe(true);
    plan = answerC(plan, second, second.direction).plan;
    expect(plan.staircase.attempts).toEqual([]);
    expect(landoltBorderlinePassCount(plan.staircase.attempts)).toBe(0);
  });
});

describe("closedLevelCount", () => {
  it("counts passed and failed levels, not the open one", () => {
    expect(closedLevelCount([level(3, 5, true), level(2, 2, false), level(3, 1, null)])).toBe(2);
  });
});

describe("qualityStartFields", () => {
  it("letters: distance, screen limit and the calibration id, no test_mode", () => {
    expect(qualityStartFields({ run: RUN, distanceMm: 3000, calibrationId: "cal-1", testMode: "letters" })).toEqual({
      ...distanceAndRangeFields(RUN, 3000),
      calibration_id: "cal-1",
    });
  });

  it("Landolt C: test_mode landolt; no calibration_id key while the id is unknown", () => {
    const fields = qualityStartFields({ run: RUN, distanceMm: 2000, calibrationId: null, testMode: "landolt" });
    expect(fields.test_mode).toBe("landolt");
    expect(Object.hasOwn(fields, "calibration_id")).toBe(false);
  });

  it("the distance and range values are those the end write uses", () => {
    expect(distanceAndRangeFields(RUN, 2000)).toEqual({
      distance_requested_mm: 2000,
      distance_recommended_mm: 3000,
      distance_chosen_mm: 2000,
      renderable_finest_logmar: -0.1,
      renderable_coarsest_logmar: 1,
      finest_limited_by: "requested-bound",
      coarsest_limited_by: "viewport-size",
    });
  });
});

describe("qualityCountFields", () => {
  it("leaves out the answer-time keys when they could not be read", () => {
    expect(qualityCountFields({ notSureCount: 2, interruptions: 1, borderlinePassCount: 1, answerTimes: null })).toEqual({
      not_sure_count: 2,
      interruptions: 1,
      borderline_pass_count: 1,
    });
  });

  it("adds the answer-time summary when there is one", () => {
    expect(
      qualityCountFields({
        notSureCount: 0,
        interruptions: 0,
        borderlinePassCount: 0,
        answerTimes: answerTimeSummary([900]),
      }),
    ).toEqual({
      not_sure_count: 0,
      interruptions: 0,
      borderline_pass_count: 0,
      slow_answer_count: 0,
      slow_answer_threshold_ms: 10000,
      median_latency_ms: 900,
    });
  });
});

describe("monitoringModesActive", () => {
  it("marker-camera, spelled as the distance_events method list, only when movement recorded a reading", () => {
    expect(MARKER_CAMERA_MODE).toBe("marker-camera");
    expect(monitoringModesActive(true)).toEqual(["marker-camera"]);
    expect(monitoringModesActive(false)).toEqual([]);
  });
});

describe("stop writes", () => {
  it("stop_reason is the close reason as given, or setup_ plus the setup problem", () => {
    expect(stopReason({ kind: "closed", reason: "back_to_start" })).toBe("back_to_start");
    expect(stopReason({ kind: "setup", reason: "calibration" })).toBe("setup_calibration");
    expect(stopReason({ kind: "setup", reason: "zoom" })).toBe("setup_zoom");
    expect(stopReason({ kind: "setup", reason: "window" })).toBe("setup_window");
  });

  it("is never sent for a complete session, for any other status it is", () => {
    expect(stopWriteAllowed("complete")).toBe(false);
    for (const status of ["created", "paired", "running", "paused", "abandoned", null]) {
      expect(stopWriteAllowed(status)).toBe(true);
    }
  });
});

describe("closedByIdStopFields", () => {
  it("letters with distance: the start fields from the saved run plus stop_reason, no test_mode", () => {
    expect(
      closedByIdStopFields({ run: RUN, distanceMm: 3000, testMode: "letters", reason: "stray_session_on_open" }),
    ).toEqual({
      distance_requested_mm: 3000,
      distance_recommended_mm: 3000,
      distance_chosen_mm: 3000,
      renderable_finest_logmar: -0.1,
      renderable_coarsest_logmar: 1,
      finest_limited_by: "requested-bound",
      coarsest_limited_by: "viewport-size",
      stop_reason: "stray_session_on_open",
    });
  });

  it("Landolt C with distance: the same start fields plus test_mode landolt and stop_reason", () => {
    expect(
      closedByIdStopFields({ run: RUN, distanceMm: 2000, testMode: "landolt", reason: "stray_session_on_open" }),
    ).toEqual({
      ...distanceAndRangeFields(RUN, 2000),
      test_mode: "landolt",
      stop_reason: "stray_session_on_open",
    });
  });

  it("no distance: stop_reason only for letters, plus test_mode for the Landolt C", () => {
    expect(
      closedByIdStopFields({ run: RUN, distanceMm: null, testMode: "letters", reason: "resume_distance" }),
    ).toEqual({ stop_reason: "resume_distance" });
    expect(
      closedByIdStopFields({ run: RUN, distanceMm: null, testMode: "landolt", reason: "landolt_reload" }),
    ).toEqual({ test_mode: "landolt", stop_reason: "landolt_reload" });
  });

  it("no saved run: stop_reason only, even with a distance", () => {
    expect(
      closedByIdStopFields({ run: null, distanceMm: 3000, testMode: "letters", reason: "calibration_invalid_on_reload" }),
    ).toEqual({ stop_reason: "calibration_invalid_on_reload" });
  });

  it("passes the reason through unchanged (landolt_reload)", () => {
    const fields = closedByIdStopFields({ run: RUN, distanceMm: 3000, testMode: "landolt", reason: "landolt_reload" });
    expect(fields.stop_reason).toBe("landolt_reload");
    expect(Object.hasOwn(fields, "calibration_id")).toBe(false);
    expect(Object.hasOwn(fields, "not_sure_count")).toBe(false);
  });
});
