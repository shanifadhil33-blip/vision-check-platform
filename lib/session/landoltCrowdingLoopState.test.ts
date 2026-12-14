import { describe, expect, it } from "vitest";
import {
  landoltCrowdingOf,
  parseAnyLoopState,
  parseCResult,
  parseLandoltRunContext,
  parseLoopState,
  parseRunContext,
  readyState,
  type LandoltRunContext,
} from "./loopState";

const C_RUN_RAW = {
  correction: "none",
  stepIndices: [-3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  finestLimitedBy: "requested-bound",
  coarsestLimitedBy: "requested-bound",
  voidedTrialIndices: [],
  testMode: "landolt",
  eye: "both",
};

describe("parseLandoltRunContext with the C floor and the C type (E8)", () => {
  it("parses step indices from -3 to 10", () => {
    expect(parseLandoltRunContext({ ...C_RUN_RAW, crowding: "isolated" })?.stepIndices).toEqual(
      C_RUN_RAW.stepIndices,
    );
  });

  it("refuses -4", () => {
    expect(parseLandoltRunContext({ ...C_RUN_RAW, stepIndices: [-4, -3] })).toBeNull();
  });

  it("a state saved before the C type existed reads as isolated and writes back unchanged", () => {
    const parsed = parseLandoltRunContext(C_RUN_RAW);
    expect(parsed).not.toBeNull();
    expect(landoltCrowdingOf(parsed!)).toBe("isolated");
    expect(JSON.stringify(readyState(parsed))).toBe(JSON.stringify({ phase: "ready", run: C_RUN_RAW }));
  });

  it("keeps crowded and isolated", () => {
    expect(parseLandoltRunContext({ ...C_RUN_RAW, crowding: "crowded" })?.crowding).toBe("crowded");
    expect(parseLandoltRunContext({ ...C_RUN_RAW, crowding: "isolated" })?.crowding).toBe("isolated");
  });

  it.each(["both", "", null, 1, true])("refuses crowding %j", (crowding) => {
    expect(parseLandoltRunContext({ ...C_RUN_RAW, crowding })).toBeNull();
  });

  it("a crowded run round-trips through the ready state with crowding after eye", () => {
    const run: LandoltRunContext = {
      ...(C_RUN_RAW as Omit<LandoltRunContext, "crowding">),
      correction: "none",
      testMode: "landolt",
      eye: "both",
      crowding: "crowded",
    };
    const json = JSON.stringify(readyState(run));
    expect(json.endsWith('"testMode":"landolt","eye":"both","crowding":"crowded"}}')).toBe(true);
    expect(parseAnyLoopState(JSON.parse(json))).toEqual({ phase: "ready", run });
  });
});

describe("parseCResult at the C floor (E8)", () => {
  it("test-floor parses only at -3", () => {
    expect(parseCResult({ kind: "test-floor", stepIndex: -3 })).toEqual({ kind: "test-floor", stepIndex: -3 });
    expect(parseCResult({ kind: "test-floor", stepIndex: -1 })).toBeNull();
  });

  it("measured and screen-limited accept -3 and -2, refuse -4", () => {
    expect(parseCResult({ kind: "measured", stepIndex: -2 })).toEqual({ kind: "measured", stepIndex: -2 });
    expect(parseCResult({ kind: "screen-limited", stepIndex: -3 })).toEqual({
      kind: "screen-limited",
      stepIndex: -3,
    });
    expect(parseCResult({ kind: "measured", stepIndex: -4 })).toBeNull();
  });
});

describe("letter runs keep the letter floor", () => {
  const letterRun = {
    correction: "none",
    stepIndices: [-2, -1, 0],
    finestLimitedBy: "requested-bound",
    coarsestLimitedBy: "requested-bound",
    voidedTrialIndices: [],
  };

  it("parseRunContext with no bound refuses step -2", () => {
    expect(parseRunContext(letterRun)).toBeNull();
    expect(parseRunContext({ ...letterRun, stepIndices: [-1, 0] })).not.toBeNull();
  });

  it("a letter ready state with step -2 parses with no run", () => {
    expect(parseLoopState({ phase: "ready", run: letterRun })).toEqual({ phase: "ready", run: null });
  });
});
