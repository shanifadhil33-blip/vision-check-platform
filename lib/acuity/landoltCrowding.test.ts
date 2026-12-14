import { describe, expect, it } from "vitest";
import { landoltLabelForStep } from "./landoltLabel";
import { computeTestLevels, type TestFormat } from "./testLevels";
import {
  C_FINEST_STEP_INDEX,
  recordCTrial,
  startCStaircase,
  type CStaircaseState,
  type CTrialOutcome,
} from "./landoltStaircase";
import {
  LANDOLT_BOX_UNITS,
  LANDOLT_CROWDED_BOX_UNITS,
  LANDOLT_CROWDED_C_OFFSET_UNITS,
  LANDOLT_CROWDING_GAP_UNITS,
  landoltCrowdedBars,
} from "./landoltShape";
import { cTypeLine, landoltDetailLines, landoltResultLine, landoltStartHint, landoltStartMessage } from "./landoltRun";
import { logMarToSnellenLabel } from "./logmar";

const range = (from: number, to: number): number[] =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

describe("landoltLabelForStep (E1)", () => {
  it("labels -3 as 6/3 and -2 as 6/3.8", () => {
    expect(landoltLabelForStep(-3)).toBe("6/3");
    expect(landoltLabelForStep(-2)).toBe("6/3.8");
  });

  it("uses the customer labels from -1 to 10", () => {
    expect(landoltLabelForStep(-1)).toBe("6/5");
    expect(landoltLabelForStep(0)).toBe("6/6");
    expect(landoltLabelForStep(10)).toBe("6/60");
  });

  it("throws RangeError for -4, 11 and a fraction", () => {
    expect(() => landoltLabelForStep(-4)).toThrow(RangeError);
    expect(() => landoltLabelForStep(11)).toThrow(RangeError);
    expect(() => landoltLabelForStep(-2.5)).toThrow(RangeError);
  });
});

const E2 = {
  distanceMm: 3000,
  pixelPitchMm: 0.1,
  cssPxPerMm: 4,
  viewportWidthCssPx: 1280,
  viewportHeightCssPx: 400,
  finestStepIndex: C_FINEST_STEP_INDEX,
};

describe("computeTestLevels with the C floor (E2, E3, E4)", () => {
  it("single: -3 to 10, both ends at the requested bound (E2)", () => {
    expect(computeTestLevels({ ...E2, format: "single" })).toEqual({
      stepIndices: range(-3, 10),
      finestLimitedBy: "requested-bound",
      coarsestLimitedBy: "requested-bound",
    });
  });

  it("landolt-crowded: drops step 10 (1.8 x 174.5 + 48 > 336), keeps 9, limited by the viewport (E2)", () => {
    expect(computeTestLevels({ ...E2, format: "landolt-crowded" })).toEqual({
      stepIndices: range(-3, 9),
      finestLimitedBy: "requested-bound",
      coarsestLimitedBy: "viewport-size",
    });
  });

  it("landolt-crowded is also limited by width at 9/5 of the C", () => {
    // Step 10 C is 174.53 CSS px; 1.8 x that is 314.2. 314 + 64 = 378 is just too narrow.
    const narrow = { ...E2, viewportHeightCssPx: 2000, format: "landolt-crowded" as const };
    expect(computeTestLevels({ ...narrow, viewportWidthCssPx: 379 }).stepIndices).toEqual(range(-3, 10));
    expect(computeTestLevels({ ...narrow, viewportWidthCssPx: 378 }).stepIndices).toEqual(range(-3, 9));
  });

  it("single at 0.3 mm pitch starts at -2, limited by screen resolution (E3)", () => {
    const levels = computeTestLevels({ ...E2, pixelPitchMm: 0.3, format: "single" });
    expect(levels.stepIndices).toEqual(range(-2, 10));
    expect(levels.finestLimitedBy).toBe("screen-resolution");
  });

  it.each<TestFormat>(["single", "flanked-triplet", "landolt-crowded"])(
    "no finestStepIndex gives the same as passing the letter floor -1 (%s, E4)",
    (format) => {
      const inputs = [
        { ...E2, format },
        { ...E2, pixelPitchMm: 0.3, format },
        { ...E2, viewportWidthCssPx: 700, format },
      ];
      for (const input of inputs) {
        const { finestStepIndex: _unused, ...withoutBound } = input;
        void _unused;
        expect(computeTestLevels(withoutBound)).toEqual(
          computeTestLevels({ ...withoutBound, finestStepIndex: -1 }),
        );
        expect(computeTestLevels(withoutBound).stepIndices[0]).toBe(-1);
      }
    },
  );

  it("refuses a fractional or too-coarse finest step", () => {
    expect(() => computeTestLevels({ ...E2, format: "single", finestStepIndex: -2.5 })).toThrow(RangeError);
    expect(() => computeTestLevels({ ...E2, format: "single", finestStepIndex: 11 })).toThrow(RangeError);
  });
});

const P: readonly CTrialOutcome[] = ["correct", "correct", "correct", "correct"];
const F: readonly CTrialOutcome[] = ["incorrect", "incorrect"];

function runTo(stepIndices: number[], blocks: readonly (readonly CTrialOutcome[])[]): CStaircaseState {
  const started = startCStaircase(stepIndices);
  if (started.status !== "running") throw new Error("cannot start");
  let state: CStaircaseState = started;
  for (const outcome of blocks.flat()) {
    if (state.status !== "running") throw new Error("finished early");
    state = recordCTrial(state, outcome);
  }
  if (state.status !== "finished") throw new Error("not finished");
  return state;
}

describe("C staircase at the new floor (E5)", () => {
  it("range -3..10, two passes at -3 is test-floor -3", () => {
    const state = runTo(range(-3, 10), [P, P, P, P, P, P, P, P]);
    expect(state.status === "finished" && state.result).toEqual({ kind: "test-floor", stepIndex: -3 });
  });

  it("range -2..10, two passes at -2 is screen-limited -2", () => {
    const state = runTo(range(-2, 10), [P, P, P, P, P, P, P]);
    expect(state.status === "finished" && state.result).toEqual({ kind: "screen-limited", stepIndex: -2 });
  });

  it("range -3..10, two passes at -1 is measured -1", () => {
    const state = runTo(range(-3, 10), [P, P, P, P, P, F, P]);
    expect(state.status === "finished" && state.result).toEqual({ kind: "measured", stepIndex: -1 });
  });

  it("starts with -3 in range and refuses -4", () => {
    expect(startCStaircase(range(-3, 10)).status).toBe("running");
    expect(startCStaircase(range(-4, 10)).status).toBe("cannot-start");
  });
});

describe("landoltCrowdedBars (E6)", () => {
  it("returns the four agreed rectangles in a 9-unit box with the C at 2..7", () => {
    expect(LANDOLT_CROWDED_BOX_UNITS).toBe(9);
    expect(LANDOLT_CROWDED_C_OFFSET_UNITS).toBe(2);
    expect(landoltCrowdedBars()).toEqual([
      { side: "top", xUnits: 2, yUnits: 0, widthUnits: 5, heightUnits: 1 },
      { side: "bottom", xUnits: 2, yUnits: 8, widthUnits: 5, heightUnits: 1 },
      { side: "left", xUnits: 0, yUnits: 2, widthUnits: 1, heightUnits: 5 },
      { side: "right", xUnits: 8, yUnits: 2, widthUnits: 1, heightUnits: 5 },
    ]);
  });

  it("leaves exactly 1 unit between the C's outer edge and each bar's inner edge", () => {
    const cStart = LANDOLT_CROWDED_C_OFFSET_UNITS;
    const cEnd = cStart + LANDOLT_BOX_UNITS;
    const gaps = landoltCrowdedBars().map((bar) => {
      switch (bar.side) {
        case "top":
          return cStart - (bar.yUnits + bar.heightUnits);
        case "bottom":
          return bar.yUnits - cEnd;
        case "left":
          return cStart - (bar.xUnits + bar.widthUnits);
        case "right":
          return bar.xUnits - cEnd;
      }
    });
    expect(gaps).toEqual([1, 1, 1, 1]);
    expect(LANDOLT_CROWDING_GAP_UNITS).toBe(1);
  });
});

describe("landoltResultLine at the new floor (E10)", () => {
  it("test-floor reads 6/3 or better", () => {
    expect(landoltResultLine({ kind: "test-floor", stepIndex: -3 })).toBe("6/3 or better");
  });

  it("measured -2 reads Approximately 6/3.8", () => {
    expect(landoltResultLine({ kind: "measured", stepIndex: -2 })).toBe("Approximately 6/3.8");
  });

  it("screen-limited -1 keeps its wording", () => {
    expect(landoltResultLine({ kind: "screen-limited", stepIndex: -1 })).toBe(
      "6/5 or better. This screen can’t show smaller sizes reliably.",
    );
  });
});

describe("C type on the start and result screens", () => {
  const chosen = { eye: "right", correction: "none", distanceConfirmed: true } as const;

  it("asks for the C type after the wearing hint and before the distance hint", () => {
    expect(landoltStartHint({ ...chosen, correction: null, crowding: null })).toBe("wearing");
    expect(landoltStartHint({ ...chosen, crowding: null, distanceConfirmed: false })).toBe("crowding");
    expect(landoltStartHint({ ...chosen, crowding: "crowded", distanceConfirmed: false })).toBe("distance");
    expect(landoltStartHint({ ...chosen, crowding: "isolated" })).toBeNull();
    expect(landoltStartMessage("crowding", 3000)).toBe("Choose isolated or crowded C.");
  });

  it("puts C type straight after the wearing line", () => {
    expect(cTypeLine("isolated")).toBe("C type: Isolated");
    const lines = landoltDetailLines({
      eye: "left",
      correction: "glasses",
      crowding: "crowded",
      distanceMm: 3000,
      scoredCount: 4,
      notSureCount: 0,
    });
    expect(lines[1]?.startsWith("Wearing: ")).toBe(true);
    expect(lines[2]).toBe("C type: Crowded");
    expect(lines).toHaveLength(6);
  });
});

describe("logMarToSnellenLabel agrees with the customer labels", () => {
  it.each([
    [-0.3, "6/3"],
    [-0.2, "6/3.8"],
    [-0.1, "6/5"],
    [0.2, "6/9"],
    [0.5, "6/18"],
    [0.8, "6/36"],
    [1, "6/60"],
  ])("%s is %s", (logMar, label) => {
    expect(logMarToSnellenLabel(logMar)).toBe(label);
  });
});
