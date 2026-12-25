import { describe, expect, it } from "vitest";
import {
  landoltCompleteState,
  landoltFloorOf,
  parseAnyLoopState,
  parseCResult,
  parseLandoltRunContext,
  readyState,
  type LandoltRunContext,
} from "./loopState";

const STAFF: LandoltRunContext = {
  correction: "glasses",
  stepIndices: [-3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  finestLimitedBy: "requested-bound",
  coarsestLimitedBy: "requested-bound",
  voidedTrialIndices: [],
  testMode: "landolt",
  eye: "both",
  crowding: "crowded",
};
const QUICK: LandoltRunContext = {
  ...STAFF,
  stepIndices: [-1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  journey: "quick",
};

const roundTrip = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

describe("landoltFloorOf", () => {
  it("is -1 for a quick run and -3 for staff or no run", () => {
    expect(landoltFloorOf(QUICK)).toBe(-1);
    expect(landoltFloorOf(STAFF)).toBe(-3);
    expect(landoltFloorOf(null)).toBe(-3);
  });
});

describe("parseLandoltRunContext journey", () => {
  it("a quick run round trips through the saved ready state", () => {
    const saved = roundTrip(readyState(QUICK)) as { run: unknown };
    expect(parseLandoltRunContext(saved.run)).toEqual(QUICK);
  });

  it("refuses any other journey", () => {
    for (const journey of ["other", "", null, true, 1]) {
      expect(parseLandoltRunContext({ ...QUICK, journey })).toBeNull();
    }
  });

  it("refuses a quick run with -2 among its sizes; the same sizes are fine for staff", () => {
    const stepIndices = [-2, -1, 0, 1, 2, 3];
    expect(parseLandoltRunContext({ ...QUICK, stepIndices })).toBeNull();
    expect(parseLandoltRunContext({ ...STAFF, stepIndices })).toEqual({ ...STAFF, stepIndices });
  });

  it("a staff run gains no journey key, and its saved JSON is byte for byte as before", () => {
    expect(parseLandoltRunContext(roundTrip(STAFF))).not.toHaveProperty("journey");
    expect(JSON.stringify(readyState(STAFF))).toBe(
      '{"phase":"ready","run":{"correction":"glasses","stepIndices":[-3,-2,-1,0,1,2,3,4,5,6,7,8,9,10],"finestLimitedBy":"requested-bound","coarsestLimitedBy":"requested-bound","voidedTrialIndices":[],"testMode":"landolt","eye":"both","crowding":"crowded"}}',
    );
  });
});

describe("test-floor in the saved complete state", () => {
  const complete = (run: LandoltRunContext, stepIndex: -1 | -3) =>
    parseAnyLoopState(
      roundTrip(
        landoltCompleteState(24, { result: { kind: "test-floor", stepIndex }, run }),
      ),
    );

  it("quick: -1 is accepted, -3 is refused", () => {
    expect(complete(QUICK, -1)).toMatchObject({ result: { kind: "test-floor", stepIndex: -1 } });
    expect(complete(QUICK, -3)).toMatchObject({ result: null });
  });

  it("staff: -3 is accepted, -1 is still refused", () => {
    expect(complete(STAFF, -3)).toMatchObject({ result: { kind: "test-floor", stepIndex: -3 } });
    expect(complete(STAFF, -1)).toMatchObject({ result: null });
  });

  it("parseCResult without a floor behaves as for staff", () => {
    expect(parseCResult({ kind: "test-floor", stepIndex: -1 })).toBeNull();
    expect(parseCResult({ kind: "test-floor", stepIndex: -1 }, -1)).toEqual({
      kind: "test-floor",
      stepIndex: -1,
    });
    expect(parseCResult({ kind: "measured", stepIndex: -2 }, -1)).toBeNull();
  });
});
