import { describe, expect, it } from "vitest";
import type { LandoltRunContext } from "@/lib/session/loopState";
import {
  drawnCMatchesPlan,
  landoltPresentationPayload,
  landoltTestQualityPayload,
  landoltTestStartedPayload,
} from "./landoltRecords";

const BASE = {
  shown: { trialIndex: 3, stepIndex: -2, direction: "down" as const, practice: false },
  eye: "right" as const,
  distanceMm: 3000,
  cssPxPerMm: 4,
  devicePixelRatio: 2,
  actualLetterHeightDevicePx: 22,
  renderedAtIso: "2026-12-11T12:00:00.000Z",
  visibilityConfirmed: true,
};

const RUN: LandoltRunContext = {
  correction: "none",
  stepIndices: [-3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  finestLimitedBy: "requested-bound",
  coarsestLimitedBy: "viewport-size",
  voidedTrialIndices: [],
  testMode: "landolt",
  eye: "left",
};

describe("landoltPresentationPayload crowding_spec (E9)", () => {
  it("a crowded C sends exactly the agreed crowding_spec", () => {
    const payload = landoltPresentationPayload({ ...BASE, crowding: "crowded" });
    expect(payload.crowding_spec).toEqual({
      type: "landolt_bars",
      bar_count: 4,
      gap_strokes: 1,
      bar_thickness_strokes: 1,
      bar_length_strokes: 5,
    });
    expect(Object.keys(payload.crowding_spec!)).toEqual([
      "type",
      "bar_count",
      "gap_strokes",
      "bar_thickness_strokes",
      "bar_length_strokes",
    ]);
  });

  it("an isolated C sends no crowding_spec key", () => {
    expect("crowding_spec" in landoltPresentationPayload({ ...BASE, crowding: "isolated" })).toBe(false);
  });

  it("P1: the C type is required, so no caller can leave it out (checked by tsc --noEmit)", () => {
    // tsc fails on an unused @ts-expect-error, so this line fails the typecheck if crowding becomes optional again.
    // @ts-expect-error crowding is required
    const leftOut = (): unknown => landoltPresentationPayload(BASE);
    expect(typeof leftOut).toBe("function");
  });

  it("the crowded and isolated payloads differ only by crowding_spec, and pass the given C height through unchanged", () => {
    const { crowding_spec: _spec, ...crowded } = landoltPresentationPayload({ ...BASE, crowding: "crowded" });
    void _spec;
    expect(crowded).toEqual(landoltPresentationPayload({ ...BASE, crowding: "isolated" }));
    expect(crowded.actual_letter_height_device_px).toBe(22);
    expect(crowded.logmar_step_index).toBe(-2);
  });
});

describe("landoltTestStartedPayload crowding (E9)", () => {
  it("records crowded, and isolated for a run without the key", () => {
    expect(landoltTestStartedPayload({ run: { ...RUN, crowding: "crowded" }, distanceMm: 3000 }).crowding).toBe(
      "crowded",
    );
    expect(landoltTestStartedPayload({ run: RUN, distanceMm: 3000 }).crowding).toBe("isolated");
  });
});

describe("landoltTestQualityPayload labels the finer C steps", () => {
  it("measured -2 stores 6/3.8", () => {
    const payload = landoltTestQualityPayload({
      result: { kind: "measured", stepIndex: -2 },
      run: RUN,
      distanceMm: 3000,
      notSureCount: 0,
      practiceTrialIndices: [],
    });
    expect(payload.final_logmar_step_index).toBe(-2);
    expect(payload.final_snellen_label).toBe("6/3.8");
  });
});

describe("drawnCMatchesPlan: the bars drawn must match the run's C type (P2)", () => {
  const SHOWN = { trialIndex: 4, stepIndex: -2, direction: "up" as const, practice: false };
  const drawn = (drawnCrowded: boolean) => ({ drawnDirection: "up" as const, drawnStepIndex: -2, drawnCrowded });

  it("accepts a crowded drawing in a crowded run and a C alone in an isolated run", () => {
    expect(drawnCMatchesPlan(drawn(true), SHOWN, "crowded")).toBe(true);
    expect(drawnCMatchesPlan(drawn(false), SHOWN, "isolated")).toBe(true);
  });

  it("refuses a C drawn without bars in a crowded run", () => {
    expect(drawnCMatchesPlan(drawn(false), SHOWN, "crowded")).toBe(false);
  });

  it("refuses a C drawn with bars in an isolated run", () => {
    expect(drawnCMatchesPlan(drawn(true), SHOWN, "isolated")).toBe(false);
  });

  it("still refuses a different direction or size, as before", () => {
    expect(drawnCMatchesPlan({ ...drawn(false), drawnDirection: "down" }, SHOWN, "isolated")).toBe(false);
    expect(drawnCMatchesPlan({ ...drawn(true), drawnStepIndex: -1 }, SHOWN, "crowded")).toBe(false);
  });
});
