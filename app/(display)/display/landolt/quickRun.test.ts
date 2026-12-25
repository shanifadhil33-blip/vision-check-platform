/**
 * Whole C tests through the real controller, session store and RPC wrappers
 * against the in-memory server, with every C answered correctly: the staff
 * test exactly as it was at c573ade, and the customer quick check, which must
 * stop at 6/5.
 */
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({
  server: null as null | import("@/lib/session/fakeServer.testkit").FakeServer,
  nudges: [] as (() => void)[],
}));

vi.mock("@/lib/db/client", () => ({
  getSupabaseBrowserClient: () => ({
    rpc: (name: string, args: Record<string, unknown>) => {
      if (name === "vcp_set_test_mode") {
        hoisted.server!.calls.push([name, JSON.parse(JSON.stringify(args)) as unknown]);
        return Promise.resolve({ data: args.p_test_mode, error: null, status: 200 });
      }
      return hoisted.server!.rpc(name, args);
    },
  }),
}));

vi.mock("@/lib/session/clientRequestId", () => ({
  newClientRequestId: () => "11111111-2222-4333-8444-555555555555",
}));

vi.mock("@/lib/session/channel", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    joinSessionChannel: (_sessionId: string, onNudge: () => void) => {
      hoisted.nudges.push(onNudge);
      return { sendNudge: async () => true, leave: () => undefined };
    },
  };
});

vi.mock("qrcode", () => ({
  default: { toDataURL: async (url: string) => `data:qr,${url}` },
  toDataURL: async (url: string) => `data:qr,${url}`,
}));

import { letterHeightMmForLogMar } from "@/lib/acuity/logmar";
import type { Calibration } from "@/lib/calibration";
import { landoltRespondedState, type LandoltRunContext } from "@/lib/session/loopState";
import {
  createFakeServer,
  installBrowserGlobals,
  seededRandom,
} from "@/lib/session/fakeServer.testkit";

/** A fine screen: 6/3 is drawable at 3 metres, so only the floor can stop a run at 6/5. */
const CALIBRATION: Calibration = {
  cssPxPerMm: 6,
  cardWidthCssPx: 513.6,
  devicePixelRatio: 3,
  viewportWidthCssPx: 1920,
  viewportHeightCssPx: 1080,
  screenWidthCssPx: 1920,
  screenHeightCssPx: 1080,
  userAgent: "test",
  createdAtIso: "2026-11-01T11:00:00.000Z",
  method: "card-id1",
  verifications: [],
};

async function flush(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
  await vi.advanceTimersByTimeAsync(0);
}

type Finished = {
  calls: [string, unknown][];
  shownStepIndices: number[];
  scoredStepIndices: number[];
  snapshot: import("./landoltController").LandoltSnapshot;
};

type Journey = Parameters<typeof import("./landoltController").start>[7];

async function runAllCorrect(pathname: string, journey?: Journey): Promise<Finished> {
  installBrowserGlobals("", pathname);
  vi.spyOn(Math, "random").mockImplementation(seededRandom(20261224));
  const controller = await import("./landoltController");
  controller.setSetupProbe(() => ({
    validityOk: true,
    zoomState: "default",
    viewportWidthCssPx: 1920,
    viewportHeightCssPx: 1080,
  }));
  const server = hoisted.server!;
  await controller.start(
    { distanceMm: 3000, confirmed: true },
    CALIBRATION,
    1920,
    1080,
    "both",
    "glasses",
    "crowded",
    ...(journey === undefined ? ([] as const) : ([journey] as const)),
  );
  const sessionId = controller.getSnapshot().sessionId!;
  controller.watchSession(sessionId);
  const row = server.sessions.get(sessionId)!;
  server.write(sessionId, "paired", { ...(row.current_state as object), positionConfirmed: true });
  hoisted.nudges[0]!();
  await flush();
  await vi.advanceTimersByTimeAsync(3000);
  await flush();

  const shownStepIndices: number[] = [];
  const scoredStepIndices: number[] = [];
  for (let guard = 0; guard < 400 && controller.getSnapshot().phase !== "complete"; guard += 1) {
    const snap = controller.getSnapshot();
    if (snap.phase === "presenting") {
      shownStepIndices.push(snap.currentStepIndex!);
      if (!snap.currentPractice) {
        scoredStepIndices.push(snap.currentStepIndex!);
      }
      const heightPx = Math.round(letterHeightMmForLogMar(snap.currentStepIndex! / 10, 3000) * 18);
      controller.handleCanvasMeasured({
        drawnTrialIndex: snap.currentTrialIndex!,
        drawnDirection: snap.currentDirection!,
        drawnStepIndex: snap.currentStepIndex!,
        drawnCrowded: true,
        inkBounds: { left: 0, right: heightPx, top: 0, bottom: heightPx, widthPx: heightPx, heightPx },
        canvasWidthDevicePx: heightPx * 2,
        canvasHeightDevicePx: heightPx * 2,
      });
      await flush();
      continue;
    }
    if (snap.phase === "awaiting_response") {
      const state = server.sessions.get(sessionId)!.current_state as {
        trialIndex: number;
        presentationId: string;
        run: LandoltRunContext;
      };
      server.write(
        sessionId,
        "running",
        landoltRespondedState({
          trialIndex: state.trialIndex,
          presentationId: state.presentationId,
          responseId: `r-${String(state.trialIndex)}`,
          responseKind: "direction",
          responseDirection: snap.currentDirection,
          run: state.run,
        }),
      );
      hoisted.nudges[0]!();
      await flush();
      continue;
    }
    await vi.advanceTimersByTimeAsync(100);
  }
  await flush();
  const snapshot = controller.getSnapshot();
  const calls = [...server.calls];
  controller.dispose();
  return { calls, shownStepIndices, scoredStepIndices, snapshot };
}

function lastArgs(calls: [string, unknown][], name: string): Record<string, unknown> {
  const found = calls.filter(([called]) => called === name).at(-1);
  if (found === undefined) {
    throw new Error(`${name} was never called`);
  }
  return found[1] as Record<string, unknown>;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-24T12:00:00.000Z"));
  vi.resetModules();
  hoisted.server = createFakeServer();
  hoisted.nudges.length = 0;
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("staff C test, every answer correct", () => {
  it("makes exactly the database calls it made at c573ade and ends test-floor at 6/3", async () => {
    const run = await runAllCorrect("/display/landolt");
    expect(run.snapshot.result).toEqual({ kind: "test-floor", stepIndex: -3 });
    expect(run.calls.length).toBeGreaterThan(100);
    // Recorded from the c573ade code by this same test, before the quick check was written.
    expect(createHash("sha256").update(JSON.stringify(run.calls)).digest("hex")).toBe(
      "179286f151f8e8d1a6606b24cc1c01a6c9c2e74ab521255ab277984c16ec569e",
    );
  });
});

describe("customer quick check, every answer correct, on a screen that could draw 6/3", () => {
  it("never shows anything finer than 6/5 and saves 6/5 as the test floor", async () => {
    const run = await runAllCorrect("/display/quick", "quick");
    expect(run.snapshot.result).toEqual({ kind: "test-floor", stepIndex: -1 });
    expect(Math.min(...run.shownStepIndices)).toBe(-1);
    // Four correct answers close each size.
    expect(run.scoredStepIndices.filter((_, index) => index % 4 === 0)).toEqual([3, 2, 1, 0, -1, -1]);

    expect(lastArgs(run.calls, "vcp_create_session")).toMatchObject({
      p_client_build: "m11-landolt-quick-1",
    });
    expect(lastArgs(run.calls, "vcp_upsert_test_quality").p_quality).toMatchObject({
      final_snellen_label: "6/5",
      final_logmar_step_index: -1,
      screen_limited: false,
      bounded_result_reason: "test-floor",
    });
    const started = run.calls.filter(
      ([, args]) => (args as Record<string, unknown>).p_type === "test_started",
    );
    expect(started).toHaveLength(1);
    expect(started[0]![1]).toMatchObject({
      p_payload: { client_build: "m11-landolt-quick-1", journey: "quick" },
    });
    const saved = lastArgs(run.calls, "vcp_set_session_state").p_current_state;
    expect(saved).toMatchObject({
      phase: "complete",
      result: { kind: "test-floor", stepIndex: -1 },
      run: { journey: "quick", eye: "both", crowding: "crowded" },
    });
  });

  it("a window too small for any C gives the customer message", async () => {
    installBrowserGlobals("", "/display/quick");
    const controller = await import("./landoltController");
    await controller.start(
      { distanceMm: 3000, confirmed: true },
      CALIBRATION,
      20,
      20,
      "both",
      "none",
      "crowded",
      "quick",
    );
    const { phase, errorMessage } = controller.getSnapshot();
    controller.dispose();
    expect(phase).toBe("error");
    expect(errorMessage).toBe(
      "This screen can't show the test at 3 metres. Make the browser window full size, then press Start again. If it's already full size, use a larger screen.",
    );
  });
});
