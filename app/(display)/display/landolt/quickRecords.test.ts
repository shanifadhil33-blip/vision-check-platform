import { describe, expect, it } from "vitest";
import type { LandoltRunContext } from "@/lib/session/loopState";
import { landoltClientBuildOf, landoltTestStartedPayload } from "./landoltRecords";

const STAFF: LandoltRunContext = {
  correction: "none",
  stepIndices: [-1, 0, 1, 2, 3],
  finestLimitedBy: "requested-bound",
  coarsestLimitedBy: "viewport-size",
  voidedTrialIndices: [],
  testMode: "landolt",
  eye: "both",
  crowding: "crowded",
};

describe("test_started and client_build", () => {
  it("a quick run carries journey quick and its own build", () => {
    const run: LandoltRunContext = { ...STAFF, journey: "quick" };
    expect(landoltClientBuildOf(run)).toBe("m11-landolt-quick-1");
    expect(landoltTestStartedPayload({ run, distanceMm: 3000 })).toMatchObject({
      client_build: "m11-landolt-quick-1",
      journey: "quick",
      eye: "both",
      crowding: "crowded",
    });
  });

  it("a staff run keeps its build and has no journey key", () => {
    const payload = landoltTestStartedPayload({ run: STAFF, distanceMm: 3000 });
    expect(landoltClientBuildOf(STAFF)).toBe("m10-landolt-crowding-1");
    expect(payload).toMatchObject({ client_build: "m10-landolt-crowding-1" });
    expect(payload).not.toHaveProperty("journey");
  });
});
