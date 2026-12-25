import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { RemoteSnapshot } from "@/app/(remote)/remote/remoteController";
import type { Calibration } from "@/lib/calibration";
import type { LandoltSnapshot } from "./landoltController";

/**
 * The staff C page and the staff C phone screens render exactly the markup
 * they rendered at c573ade, before the customer quick check was added. The
 * fixture was recorded from that code by running this file once with
 * RECORD_STAFF_C=1 and is never rewritten by a normal run.
 */

let pageSnapshot: LandoltSnapshot | null = null;
vi.mock("./landoltController", async (importOriginal) => {
  const original = await importOriginal<typeof import("./landoltController")>();
  return { ...original, getServerSnapshot: () => pageSnapshot ?? original.getServerSnapshot() };
});

const CALIBRATION: Calibration = {
  cssPxPerMm: 4,
  cardWidthCssPx: 342.4,
  devicePixelRatio: 1,
  viewportWidthCssPx: 1280,
  viewportHeightCssPx: 800,
  screenWidthCssPx: 1280,
  screenHeightCssPx: 800,
  userAgent: "test",
  createdAtIso: "2026-12-24T09:00:00.000Z",
  method: "card-id1",
  verifications: [],
};

vi.mock("@/app/(display)/display/calibrate/useCalibration", () => ({
  useCalibration: () => ({
    ready: true,
    calibration: CALIBRATION,
    validity: { ok: true, reason: "" },
  }),
}));

const FIXTURE_PATH = fileURLToPath(new URL("./staffUnchanged.fixture.json", import.meta.url));
const SESSION_ID = "0d7c3f9e-1b2a-4c3d-8e4f-5a6b7c8d9e0f";

async function renders(): Promise<Record<string, string>> {
  const controller = await import("./landoltController");
  const LandoltClient = (await import("./LandoltClient")).default;
  const page = (patch: Partial<LandoltSnapshot>): string => {
    pageSnapshot = { ...controller.getServerSnapshot(), ...patch };
    const markup = renderToStaticMarkup(createElement(LandoltClient));
    pageSnapshot = null;
    return markup;
  };
  const running = {
    sessionId: SESSION_ID,
    distanceMm: 3000,
    cssPxPerMm: 4,
    devicePixelRatio: 1,
    eye: "both",
    correction: "glasses",
    crowding: "crowded",
    qrDataUrl: "data:image/png;base64,AA==",
  } as const;

  const { RemoteScreen } = await import("@/app/(remote)/remote/RemoteClient");
  const remote = await import("@/app/(remote)/remote/remoteController");
  const phone = (patch: Partial<RemoteSnapshot>): string =>
    renderToStaticMarkup(
      createElement(RemoteScreen, {
        sessionId: SESSION_ID,
        snap: {
          ...remote.getServerSnapshot(),
          sessionId: SESSION_ID,
          testMode: "landolt",
          presentationId: "p-1",
          ...patch,
        },
      }),
    );

  return {
    start: page({}),
    startError: page({ phase: "error", errorMessage: "An error." }),
    waitingForPhone: page({ ...running, phase: "waiting_for_phone" }),
    ready: page({ ...running, phase: "ready" }),
    countdown: page({ ...running, phase: "countdown", countdownValue: 3 }),
    scoredC: page({
      ...running,
      phase: "presenting",
      currentTrialIndex: 2,
      currentStepIndex: 3,
      currentDirection: "up",
    }),
    practiceC: page({
      ...running,
      phase: "presenting",
      currentTrialIndex: 0,
      currentStepIndex: 10,
      currentDirection: "up",
      currentPractice: true,
    }),
    stopped: page({ phase: "stopped", stopReason: "window" }),
    interrupted: page({ phase: "interrupted" }),
    result: page({
      ...running,
      phase: "complete",
      result: { kind: "test-floor", stepIndex: -3 },
      scoredCount: 28,
      notSureCount: 1,
      sizeRows: [{ stepIndex: 3, size: "6/12", cs: 4, correct: 4, wrong: 0, outcome: "Passed" }],
    }),
    phoneAtMark: phone({ phase: "at_mark", eyeLine: "Keep both eyes open." }),
    phoneIsolatedPractice: phone({ phase: "choosing", practice: true }),
    phoneIsolatedScored: phone({ phase: "choosing" }),
    phoneIsolatedWaiting: phone({ phase: "waiting", everSawTrial: true, lastSentLabel: "Up" }),
    phoneCrowdedPractice: phone({ phase: "choosing", practice: true, crowded: true }),
    phoneCrowdedScored: phone({ phase: "choosing", crowded: true }),
    phoneCrowdedWaiting: phone({
      phase: "waiting",
      crowded: true,
      everSawTrial: true,
      lastSentLabel: "Not sure",
    }),
  };
}

describe("staff C test: screens unchanged by the quick check", () => {
  // The two pages are imported inside the test, which can pass 5 s on a busy computer.
  it("the staff page and the staff phone screens render exactly the recorded markup", { timeout: 30_000 }, async () => {
    const actual = await renders();
    if (process.env.RECORD_STAFF_C === "1" && !existsSync(FIXTURE_PATH)) {
      writeFileSync(FIXTURE_PATH, `${JSON.stringify(actual, null, 2)}\n`);
    }
    const recorded = JSON.parse(readFileSync(FIXTURE_PATH, "utf8")) as Record<string, string>;
    expect(Object.keys(actual)).toEqual(Object.keys(recorded));
    for (const key of Object.keys(recorded)) {
      expect(actual[key], key).toBe(recorded[key]);
    }
  });
});
