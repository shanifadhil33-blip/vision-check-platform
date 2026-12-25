/**
 * Whole C tests through the real controller, store, RPC wrappers and
 * supabase-js client, with fetch answered by the in-memory server: a C that
 * no longer fits is never put up, a stuck or failing final save never holds
 * up the result or goes unrecorded, and no single stuck request holds up a
 * test, the next test or the stopped screen.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Args = Record<string, unknown>;
/** savedNoReply: the server does the work, but its reply never comes back. */
type Outcome = "ok" | "hang" | "savedNoReply" | { status: number; code: string };

const hoisted = vi.hoisted(() => ({
  server: null as null | import("@/lib/session/fakeServer.testkit").FakeServer,
  nudges: [] as (() => void)[],
  outcome: (() => "ok") as (name: string, args: Args) => Outcome,
}));

vi.mock("@/lib/db/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  const client = createClient("https://db.example", "anon", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch: async (url, init) => {
        const name = String(url).split("/rpc/")[1] ?? "";
        const args = JSON.parse(String(init?.body)) as Args;
        const outcome = hoisted.outcome(name, args);
        if (outcome === "savedNoReply") {
          await hoisted.server!.rpc(name, args);
        } else if (outcome !== "ok") {
          hoisted.server!.calls.push([name, args]);
        }
        if (outcome === "hang" || outcome === "savedNoReply") {
          return new Promise((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => reject(init.signal?.reason as Error));
          });
        }
        if (outcome !== "ok") {
          return new Response(JSON.stringify({ code: outcome.code, message: outcome.code }), {
            status: outcome.status,
          });
        }
        const { data, error, status } = await hoisted.server!.rpc(name, args);
        const body = name === "vcp_set_test_mode" ? args.p_test_mode : (error ?? data);
        return new Response(JSON.stringify(body), { status });
      },
    },
  });
  return { getSupabaseBrowserClient: () => client };
});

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

import { LANDOLT_CROWDED_SIZE_MULTIPLE } from "@/lib/acuity/landoltShape";
import type { LandoltDirection } from "@/lib/acuity/landoltStaircase";
import {
  MSG_C_NOT_MEASURED,
  msgCNotMeasured,
  type LandoltJourney,
} from "@/lib/acuity/landoltWording";
import { letterHeightMmForLogMar } from "@/lib/acuity/logmar";
import { ARROW_ALLOWANCE_CSS_PX, VIEWPORT_MARGIN_CSS_PX } from "@/lib/acuity/testLevels";
import type { Calibration } from "@/lib/calibration";
import { landoltRespondedState, type LandoltRunContext } from "@/lib/session/loopState";
import { createFakeServer, installBrowserGlobals, seededRandom } from "@/lib/session/fakeServer.testkit";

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

const TURN: Record<LandoltDirection, LandoltDirection> = {
  up: "down",
  down: "up",
  left: "right",
  right: "left",
};

/** The smallest whole window height, in CSS px, that this size fits in at 3 metres. */
function heightThatFits(stepIndex: number, targetMultiple: number): number {
  const letterHeightCssPx = letterHeightMmForLogMar(stepIndex / 10, 3000) * CALIBRATION.cssPxPerMm;
  return Math.ceil(targetMultiple * letterHeightCssPx + ARROW_ALLOWANCE_CSS_PX + VIEWPORT_MARGIN_CSS_PX);
}

async function flush(): Promise<void> {
  // Several rounds: the real client takes more turns than a plain promise.
  for (let i = 0; i < 6; i += 1) {
    await vi.advanceTimersByTimeAsync(0);
  }
}

function callsTo(name: string): Args[] {
  return hoisted.server!.calls.filter(([called]) => called === name).map(([, args]) => args as Args);
}

function eventsOf(type: string): Args[] {
  return callsTo("vcp_append_event").filter((args) => args.p_type === type);
}

/** Every step index saved as a presentation, practice Cs included. */
function savedSteps(): unknown[] {
  return callsTo("vcp_record_presentation").map(
    (args) => (args.p_presentation as Args).logmar_step_index,
  );
}

const quality = (args: Args): Args => args.p_quality as Args;
const isFinalWrite = (name: string, args: Args): boolean =>
  name === "vcp_upsert_test_quality" && quality(args).stop_reason === null;
/** A size-close write: it has counts, but neither a result nor a stop reason. */
const isSizeCloseWrite = (name: string, args: Args): boolean =>
  name === "vcp_upsert_test_quality" &&
  "not_sure_count" in quality(args) &&
  !("stop_reason" in quality(args));

type Controller = typeof import("./landoltController");

type Started = {
  controller: Controller;
  sessionId: string;
  /** What the page is showing now; change it without a resize event. */
  probe: { heightCssPx: number; zoomState: "default" | "not-default"; validityOk: boolean };
  /** Every step index the page was ever told to draw. */
  drawnSteps: Set<number>;
  phases: string[];
};

let open: Controller | null = null;

/** Presses Start on the customer page. Not awaited: the start may be stuck. */
function pressStart(controller: Controller): void {
  void controller.start(
    { distanceMm: 3000, confirmed: true },
    CALIBRATION,
    1920,
    1080,
    "both",
    "glasses",
    "crowded",
    "quick",
  );
}

/** Starts a run and goes through the countdown, up to the first practice C. */
async function startRun(journey: LandoltJourney | null, beforeFirstC?: (run: Started) => void): Promise<Started> {
  const controller = await import("./landoltController");
  open = controller;
  const probe: Started["probe"] = { heightCssPx: 1080, zoomState: "default", validityOk: true };
  controller.setSetupProbe(() => ({
    validityOk: probe.validityOk,
    zoomState: probe.zoomState,
    viewportWidthCssPx: 1920,
    viewportHeightCssPx: probe.heightCssPx,
  }));
  const quick = journey === "quick";
  await controller.start(
    { distanceMm: 3000, confirmed: true },
    CALIBRATION,
    1920,
    1080,
    quick ? "both" : "right",
    "glasses",
    quick ? "crowded" : "isolated",
    journey,
  );
  const sessionId = controller.getSnapshot().sessionId!;
  const run: Started = { controller, sessionId, probe, drawnSteps: new Set(), phases: [] };
  controller.subscribe(() => {
    const snap = controller.getSnapshot();
    run.phases.push(snap.phase);
    if (snap.currentStepIndex !== null) {
      run.drawnSteps.add(snap.currentStepIndex);
    }
  });
  controller.watchSession(sessionId);
  const row = hoisted.server!.sessions.get(sessionId)!;
  hoisted.server!.write(sessionId, "paired", { ...(row.current_state as object), positionConfirmed: true });
  hoisted.nudges[0]!();
  await flush();
  expect(controller.getSnapshot().phase).toBe("countdown");
  beforeFirstC?.(run);
  await vi.advanceTimersByTimeAsync(3000);
  await flush();
  return run;
}

async function measure(run: Started, measured = true): Promise<void> {
  const snap = run.controller.getSnapshot();
  expect(snap.phase).toBe("presenting");
  const heightPx = Math.round(letterHeightMmForLogMar(snap.currentStepIndex! / 10, 3000) * 18);
  run.controller.handleCanvasMeasured({
    drawnTrialIndex: snap.currentTrialIndex!,
    drawnDirection: snap.currentDirection!,
    drawnStepIndex: snap.currentStepIndex!,
    drawnCrowded: snap.crowding === "crowded",
    inkBounds: measured
      ? { left: 0, right: heightPx, top: 0, bottom: heightPx, widthPx: heightPx, heightPx }
      : null,
    canvasWidthDevicePx: heightPx * 2,
    canvasHeightDevicePx: heightPx * 2,
  });
  await flush();
}

/** Measures the C on screen, saves it and answers it from the phone. */
async function answer(run: Started, correct: boolean): Promise<void> {
  await measure(run);
  const snap = run.controller.getSnapshot();
  expect(snap.phase).toBe("awaiting_response");
  const state = hoisted.server!.sessions.get(run.sessionId)!.current_state as {
    trialIndex: number;
    presentationId: string;
    run: LandoltRunContext;
  };
  const direction = snap.currentDirection!;
  hoisted.server!.write(
    run.sessionId,
    "running",
    landoltRespondedState({
      trialIndex: state.trialIndex,
      presentationId: state.presentationId,
      responseId: `r-${String(state.trialIndex)}`,
      responseKind: "direction",
      responseDirection: correct ? direction : TURN[direction],
      run: state.run,
    }),
  );
  hoisted.nudges[0]!();
  await flush();
}

async function answerTimes(run: Started, count: number, correct: boolean): Promise<void> {
  for (let i = 0; i < count; i += 1) {
    await answer(run, correct);
  }
}

/** Answers correctly while Cs are being shown, so a run ends at its floor. */
async function finishCorrectly(run: Started): Promise<void> {
  for (let i = 0; i < 60 && run.controller.getSnapshot().phase === "presenting"; i += 1) {
    await answer(run, true);
  }
}

function step(run: Started): number | null {
  return run.controller.getSnapshot().currentStepIndex;
}

/** The run ended for setup, saved as such, and nothing further happens. */
async function expectStopped(run: Started, reason: "window" | "zoom" | "calibration"): Promise<void> {
  expect(run.controller.getSnapshot()).toMatchObject({ phase: "stopped", stopReason: reason });
  expect(eventsOf("stopped_for_setup").map((args) => args.p_payload)).toEqual([{ reason }]);
  expect(quality(callsTo("vcp_upsert_test_quality").at(-1)!).stop_reason).toBe(`setup_${reason}`);
  expect(hoisted.server!.sessions.get(run.sessionId)!.status).toBe("abandoned");
  const callCount = hoisted.server!.calls.length;
  hoisted.nudges[0]!();
  await vi.advanceTimersByTimeAsync(30_000);
  expect(hoisted.server!.calls).toHaveLength(callCount);
  expect(run.controller.getSnapshot().phase).toBe("stopped");
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-24T12:00:00.000Z"));
  // The real AbortSignal.timeout does not follow the fake clock.
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    const limit = new AbortController();
    setTimeout(() => limit.abort(new DOMException("signal timed out", "TimeoutError")), ms);
    return limit.signal;
  });
  vi.spyOn(Math, "random").mockImplementation(seededRandom(20261224));
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.resetModules();
  installBrowserGlobals("", "/display/quick");
  hoisted.server = createFakeServer();
  hoisted.nudges.length = 0;
  hoisted.outcome = () => "ok";
});

afterEach(() => {
  open?.dispose();
  open = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe.each([
  { who: "customer", journey: "quick" as const, multiple: LANDOLT_CROWDED_SIZE_MULTIPLE },
  { who: "staff", journey: null, multiple: 1 },
])("$who: the next C no longer fits the window", ({ journey, multiple }) => {
  it("wrong answers need a larger C: it is never shown or saved, and the test stops", async () => {
    const run = await startRun(journey);
    await answerTimes(run, 2, true);
    expect(step(run)).toBe(3);
    run.probe.heightCssPx = heightThatFits(3, multiple);
    run.controller.checkSetupNow();
    expect(run.controller.getSnapshot().phase).toBe("presenting");

    run.drawnSteps.clear();
    await answerTimes(run, 2, false);
    expect([...run.drawnSteps]).toEqual([3]);
    expect(savedSteps()).toEqual([10, 10, 3, 3]);
    await expectStopped(run, "window");
  });

  it("correct answers need smaller Cs: the test carries on and finishes", async () => {
    const run = await startRun(journey);
    await answerTimes(run, 2, true);
    run.probe.heightCssPx = heightThatFits(3, multiple);
    run.controller.checkSetupNow();
    await finishCorrectly(run);
    expect(run.controller.getSnapshot()).toMatchObject({
      phase: "complete",
      result: { kind: "test-floor", stepIndex: journey === "quick" ? -1 : -3 },
    });
    expect(eventsOf("stopped_for_setup")).toEqual([]);
  });

  it("a window the next size only just fits carries on; one pixel less stops", async () => {
    // Two wrong at step 3 jump to step 6.
    const fits = await startRun(journey);
    await answerTimes(fits, 2, true);
    fits.probe.heightCssPx = heightThatFits(6, multiple);
    await answerTimes(fits, 2, false);
    expect(fits.controller.getSnapshot().phase).toBe("presenting");
    expect(step(fits)).toBe(6);
    fits.controller.dispose();

    vi.resetModules();
    hoisted.server = createFakeServer();
    hoisted.nudges.length = 0;
    const tooSmall = await startRun(journey);
    await answerTimes(tooSmall, 2, true);
    tooSmall.probe.heightCssPx = heightThatFits(6, multiple) - 1;
    await answerTimes(tooSmall, 2, false);
    expect(savedSteps()).not.toContain(6);
    await expectStopped(tooSmall, "window");
  });

  it("a practice C that no longer fits is not shown", async () => {
    const run = await startRun(journey);
    expect(run.controller.getSnapshot().currentPractice).toBe(true);
    run.probe.heightCssPx = heightThatFits(10, multiple) - 1;
    await answer(run, true);
    expect(savedSteps()).toEqual([10]);
    await expectStopped(run, "window");
  });
});

describe("the other ways to the next C", () => {
  it("first C: the window shrinks while the start is being saved", async () => {
    const run = await startRun("quick", ({ probe }) => {
      hoisted.outcome = (name, args) => {
        if (name === "vcp_set_session_state" && args.p_status === "running") {
          probe.heightCssPx = heightThatFits(3, LANDOLT_CROWDED_SIZE_MULTIPLE);
        }
        return "ok";
      };
    });
    expect([...run.drawnSteps]).toEqual([]);
    expect(savedSteps()).toEqual([]);
    await expectStopped(run, "window");
  });

  it("replacement for a trial index already used: stops, with nothing more saved", async () => {
    const run = await startRun("quick");
    run.probe.heightCssPx = heightThatFits(3, LANDOLT_CROWDED_SIZE_MULTIPLE);
    hoisted.outcome = (name) =>
      name === "vcp_record_presentation" ? { status: 409, code: "23505" } : "ok";
    await measure(run);
    expect(callsTo("vcp_record_presentation")).toHaveLength(1);
    await expectStopped(run, "window");
  });

  it.each(["zoom", "calibration"] as const)("%s has changed: stops for that reason", async (reason) => {
    const run = await startRun("quick");
    if (reason === "zoom") {
      run.probe.zoomState = "not-default";
    } else {
      run.probe.validityOk = false;
    }
    await answer(run, true);
    expect(savedSteps()).toEqual([10]);
    await expectStopped(run, reason);
  });

  it("no probe: logs it and carries on", async () => {
    const run = await startRun("quick");
    run.controller.setSetupProbe(null);
    await answer(run, true);
    expect(run.controller.getSnapshot().phase).toBe("presenting");
    expect(console.error).toHaveBeenCalledWith("setup probe is not registered");
  });
});

describe("saves that get stuck or fail", () => {
  const finalWrites = (): Args[] =>
    callsTo("vcp_upsert_test_quality").filter((args) => isFinalWrite("vcp_upsert_test_quality", args));

  async function finishedRun(): Promise<Started> {
    const run = await startRun("quick");
    await finishCorrectly(run);
    expect(run.controller.getSnapshot().phase).toBe("complete");
    run.phases.length = 0;
    return run;
  }

  /** Still on the result, and it never left it. */
  function expectResultOnScreen(run: Started): void {
    expect(run.controller.getSnapshot().phase).toBe("complete");
    expect(run.phases.filter((phase) => phase !== "complete")).toEqual([]);
  }

  it("answer times that never arrive: the final row is written without them", async () => {
    hoisted.outcome = (name, args) =>
      name === "vcp_get_answered_trials" &&
      hoisted.server!.sessions.get(args.p_session_id as string)?.status === "complete"
        ? "hang"
        : "ok";
    const run = await finishedRun();
    await vi.advanceTimersByTimeAsync(9_999);
    expect(finalWrites()).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    await flush();
    expect(finalWrites()).toHaveLength(1);
    expect(quality(finalWrites()[0]!)).toMatchObject({
      final_snellen_label: "6/5",
      bounded_result_reason: "test-floor",
    });
    expect(quality(finalWrites()[0]!)).not.toHaveProperty("median_latency_ms");
    expect(quality(finalWrites()[0]!)).not.toHaveProperty("slow_answer_count");
    expect(eventsOf("test_quality_write_failed")).toEqual([]);
    expectResultOnScreen(run);
  });

  it("the final save times out once, then works: the same payload twice, no failure event", async () => {
    hoisted.outcome = (name, args) =>
      isFinalWrite(name, args) && finalWrites().length === 0 ? "hang" : "ok";
    const run = await finishedRun();
    expect(finalWrites()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(15_000);
    await flush();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(finalWrites()).toHaveLength(2);
    expect(finalWrites()[1]).toEqual(finalWrites()[0]);
    expect(eventsOf("test_quality_write_failed")).toEqual([]);
    expectResultOnScreen(run);
  });

  it("the final save times out twice: one failure event, the result on screen throughout", async () => {
    hoisted.outcome = (name, args) => (isFinalWrite(name, args) ? "hang" : "ok");
    const run = await finishedRun();
    await vi.advanceTimersByTimeAsync(29_999);
    expect(eventsOf("test_quality_write_failed")).toEqual([]);
    expectResultOnScreen(run);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(finalWrites()).toHaveLength(2);
    expect(eventsOf("test_quality_write_failed")).toHaveLength(1);
    expectResultOnScreen(run);
  });

  it("the final save is refused: not sent again, one failure event", async () => {
    hoisted.outcome = (name, args) =>
      isFinalWrite(name, args) ? { status: 400, code: "23514" } : "ok";
    const run = await finishedRun();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(finalWrites()).toHaveLength(1);
    expect(eventsOf("test_quality_write_failed")).toHaveLength(1);
    expectResultOnScreen(run);
  });

  it("a size-close save times out: not sent again, and the saves after it still go", async () => {
    const sizeCloseWrites = (): Args[] =>
      callsTo("vcp_upsert_test_quality").filter((args) => isSizeCloseWrite("vcp_upsert_test_quality", args));
    hoisted.outcome = (name, args) =>
      isSizeCloseWrite(name, args) && sizeCloseWrites().length === 0 ? "hang" : "ok";
    const run = await startRun("quick");
    await answerTimes(run, 6, true);
    expect(sizeCloseWrites()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sizeCloseWrites()).toHaveLength(1);
    expect(eventsOf("test_quality_write_failed")).toHaveLength(1);
    await finishCorrectly(run);
    expect(sizeCloseWrites().length).toBeGreaterThan(1);
    expect(finalWrites()).toHaveLength(1);
  });
});

describe("a C that cannot be measured", () => {
  it.each([
    {
      journey: "quick" as const,
      message:
        "The test couldn’t continue on this screen. Make the browser window full size, then start a new test.",
    },
    { journey: null, message: "The C could not be measured on this screen." },
  ])("journey $journey shows its own message", async ({ journey, message }) => {
    const run = await startRun(journey);
    await measure(run, false);
    expect(run.controller.getSnapshot()).toMatchObject({ phase: "error", errorMessage: message });
    expect(msgCNotMeasured(journey)).toBe(message);
    expect(MSG_C_NOT_MEASURED).toBe("The C could not be measured on this screen.");
  });
});

/** Every distinct screen the page shows from now on. */
function watchScreens(controller: Controller): string[] {
  const screens: string[] = [];
  controller.subscribe(() => {
    const { phase, errorMessage } = controller.getSnapshot();
    const screen = errorMessage === null ? phase : `${phase}: ${errorMessage}`;
    if (screens.at(-1) !== screen) {
      screens.push(screen);
    }
  });
  return screens;
}

const CONNECTION_MESSAGE =
  "The test lost its connection, so it can’t continue. Check the connection, then start a new test.";

function newestSession(): { id: string; status: string } {
  return [...hoisted.server!.sessions.values()].at(-1)!;
}

describe("one stuck request does not hold up the next test", () => {
  it("state save, page left and opened again: the next test starts once the limit passes", async () => {
    const controller = await import("./landoltController");
    open = controller;
    let hung = false;
    hoisted.outcome = (name) => {
      if (name === "vcp_set_session_state" && !hung) {
        hung = true;
        return "hang";
      }
      return "ok";
    };
    pressStart(controller);
    await flush();
    expect(controller.getSnapshot().phase).toBe("creating");
    controller.dispose();
    controller.closeStraySession();
    const screens = watchScreens(controller);
    pressStart(controller);
    await vi.advanceTimersByTimeAsync(14_999);
    // The form is gone from the press on, although nothing can be sent yet.
    expect(screens).toEqual(["creating"]);
    await vi.advanceTimersByTimeAsync(1);
    await flush();
    // The start that was stuck ends quietly: its connection message never shows on the new test.
    expect(screens).toEqual(["creating", "waiting_for_phone"]);
    expect(hoisted.server!.sessions.size).toBe(2);
    expect(controller.getSnapshot().sessionId).toBe(newestSession().id);
    expect(newestSession().status).toBe("created");
  });

  it("state save, page not left: says so at 15 s, and pressing Start again works", async () => {
    const controller = await import("./landoltController");
    open = controller;
    let hung = false;
    hoisted.outcome = (name) => {
      if (name === "vcp_set_session_state" && !hung) {
        hung = true;
        return "hang";
      }
      return "ok";
    };
    pressStart(controller);
    await vi.advanceTimersByTimeAsync(15_000);
    await flush();
    expect(controller.getSnapshot()).toMatchObject({ phase: "error", errorMessage: CONNECTION_MESSAGE });
    pressStart(controller);
    await flush();
    expect(controller.getSnapshot().phase).toBe("waiting_for_phone");
  });

  it("event save during a close: the next test still starts", async () => {
    const run = await startRun("quick");
    hoisted.outcome = (name, args) =>
      name === "vcp_append_event" && args.p_type === "session_closed" ? "hang" : "ok";
    void run.controller.backToStart();
    await vi.advanceTimersByTimeAsync(15_000);
    await flush();
    expect(run.controller.getSnapshot().phase).toBe("idle");
    expect(hoisted.server!.sessions.get(run.sessionId)!.status).toBe("abandoned");
    pressStart(run.controller);
    await flush();
    expect(run.controller.getSnapshot().phase).toBe("waiting_for_phone");
  });

  it("a C still being saved when the test stops: the next test waits for it, then works", async () => {
    const run = await startRun("quick");
    hoisted.outcome = (name) => (name === "vcp_record_presentation" ? "hang" : "ok");
    await measure(run);
    run.probe.heightCssPx = 200;
    run.controller.checkSetupNow();
    void run.controller.backToStart();
    await flush();
    expect(run.controller.getSnapshot().phase).toBe("idle");
    hoisted.outcome = () => "ok";
    pressStart(run.controller);
    await flush();
    expect(hoisted.server!.sessions.size).toBe(1);
    const screens = watchScreens(run.controller);
    await vi.advanceTimersByTimeAsync(15_000);
    await flush();
    expect(screens).toEqual(["creating", "waiting_for_phone"]);
  });
});

describe("the stopped screen", () => {
  const everySave = (name: string): Outcome => (name === "vcp_get_session" ? "ok" : "hang");

  it("shows at once while every save hangs, with no C on screen, and stays", async () => {
    const run = await startRun("quick");
    hoisted.outcome = everySave;
    run.probe.heightCssPx = 200;
    run.controller.checkSetupNow();
    // No timer or promise has run yet.
    expect(run.controller.getSnapshot()).toEqual({
      ...run.controller.getSnapshot(),
      phase: "stopped",
      sessionId: null,
      errorMessage: "The test has stopped",
      errorDetail: "stopped_for_setup: window",
      currentTrialIndex: null,
      currentStepIndex: null,
      currentDirection: null,
      currentPractice: false,
      countdownValue: null,
      stopReason: "window",
    });
    const screens = watchScreens(run.controller);
    await vi.advanceTimersByTimeAsync(300_000);
    expect(screens).toEqual([]);
  });

  it("a C save already on its way does not bring the C back", async () => {
    const run = await startRun("quick");
    let released: (() => void) | null = null;
    const realRpc = hoisted.server!.rpc;
    hoisted.server!.rpc = async (name, args) => {
      if (name === "vcp_set_session_state" && args.p_status === "running") {
        await new Promise<void>((resolve) => {
          released = resolve;
        });
      }
      return realRpc(name, args);
    };
    await measure(run);
    run.probe.heightCssPx = 200;
    run.controller.checkSetupNow();
    const screens = watchScreens(run.controller);
    expect(released).not.toBeNull();
    released!();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(screens).toEqual([]);
    expect(run.controller.getSnapshot().phase).toBe("stopped");
    expect(hoisted.server!.sessions.get(run.sessionId)!.status).toBe("abandoned");
  });

  it("Start a new test pressed during the saves: the start screen comes and stays", async () => {
    const run = await startRun("quick");
    hoisted.outcome = everySave;
    run.probe.heightCssPx = 200;
    run.controller.checkSetupNow();
    const screens = watchScreens(run.controller);
    void run.controller.backToStart();
    // The event and the abandoned write, 15 s each.
    await vi.advanceTimersByTimeAsync(29_999);
    expect(screens).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    await flush();
    expect(screens).toEqual(["idle"]);
    await vi.advanceTimersByTimeAsync(300_000);
    expect(screens).toEqual(["idle"]);
    hoisted.outcome = () => "ok";
    pressStart(run.controller);
    await flush();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(screens).toEqual(["idle", "creating", "waiting_for_phone"]);
    expect(newestSession().status).toBe("created");
  });

  it("Set up your screen pressed during the saves: closed when the page is next opened", async () => {
    const run = await startRun("quick");
    hoisted.outcome = (name, args) =>
      name === "vcp_append_event" && args.p_type === "stopped_for_setup" ? "hang" : "ok";
    run.probe.validityOk = false;
    run.controller.checkSetupNow();
    expect(run.controller.getSnapshot()).toMatchObject({ phase: "stopped", stopReason: "calibration" });
    run.controller.dispose();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(hoisted.server!.sessions.get(run.sessionId)!.status).toBe("running");

    run.controller.closeStraySession();
    await flush();
    expect(hoisted.server!.sessions.get(run.sessionId)!.status).toBe("abandoned");
    expect(eventsOf("session_closed").map((args) => args.p_payload)).toEqual([
      { reason: "stray_session_on_open" },
    ]);
  });

  it("the same, back on the page before the stuck save ends: old work leaves the new test alone", async () => {
    const run = await startRun("quick");
    hoisted.outcome = (name, args) =>
      name === "vcp_append_event" && args.p_type === "stopped_for_setup" ? "hang" : "ok";
    run.probe.validityOk = false;
    run.controller.checkSetupNow();
    run.controller.dispose();
    run.controller.closeStraySession();
    pressStart(run.controller);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(run.controller.getSnapshot().phase).toBe("waiting_for_phone");
    expect(hoisted.server!.sessions.size).toBe(2);
    expect(hoisted.server!.sessions.get(run.sessionId)!.status).toBe("abandoned");
    expect(newestSession().status).toBe("created");
  });
});

describe("the complete write", () => {
  const completeWrites = (): Args[] =>
    callsTo("vcp_set_session_state").filter((args) => args.p_status === "complete");
  const isComplete = (name: string, args: Args): boolean =>
    name === "vcp_set_session_state" && args.p_status === "complete";

  /** Answers every C correctly, up to the complete write and whatever outcome gives it. */
  async function runToCompleteWrite(outcome: (name: string, args: Args) => Outcome): Promise<Started> {
    const run = await startRun("quick");
    hoisted.outcome = outcome;
    await finishCorrectly(run);
    expect(completeWrites()).toHaveLength(1);
    return run;
  }

  function expectResult(run: Started): void {
    expect(run.controller.getSnapshot()).toMatchObject({
      phase: "complete",
      errorMessage: null,
      result: { kind: "test-floor", stepIndex: -1 },
    });
    expect(hoisted.server!.sessions.get(run.sessionId)!.status).toBe("complete");
    expect(callsTo("vcp_upsert_test_quality").filter((args) => quality(args).stop_reason === null)).toHaveLength(1);
  }

  function expectNoResult(run: Started): void {
    expect(run.controller.getSnapshot()).toMatchObject({
      phase: "error",
      errorMessage: CONNECTION_MESSAGE,
      result: null,
    });
    expect(run.phases).not.toContain("complete");
    expect(callsTo("vcp_upsert_test_quality").filter((args) => quality(args).stop_reason === null)).toEqual([]);
  }

  it("network failure, then success: the same state is sent again and the result shows", async () => {
    const run = await runToCompleteWrite((name, args) =>
      isComplete(name, args) && completeWrites().length === 0 ? "hang" : "ok",
    );
    // 15 s for the first try, then 2 s before the second.
    await vi.advanceTimersByTimeAsync(16_999);
    expect(run.phases).not.toContain("complete");
    expect(completeWrites()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await flush();
    expect(completeWrites()).toHaveLength(2);
    expect(completeWrites()[1]).toEqual(completeWrites()[0]);
    expectResult(run);
  });

  it("network failure, then version conflict with the session complete: the result shows", async () => {
    // Reads are down until the second try, so the page cannot learn earlier that the first was saved.
    const run = await runToCompleteWrite((name, args) => {
      if (isComplete(name, args) && completeWrites().length === 0) {
        return "savedNoReply";
      }
      return name === "vcp_get_session" && completeWrites().length === 1 ? "hang" : "ok";
    });
    await vi.advanceTimersByTimeAsync(17_000);
    await flush();
    expect(completeWrites()).toHaveLength(2);
    expect(completeWrites()[1]).toEqual(completeWrites()[0]);
    expectResult(run);
  });

  it("the first try was saved and a poll has seen it: the result shows", async () => {
    const run = await runToCompleteWrite((name, args) =>
      isComplete(name, args) && completeWrites().length === 0 ? "savedNoReply" : "ok",
    );
    await vi.advanceTimersByTimeAsync(17_000);
    await flush();
    expectResult(run);
  });

  it("two network failures: the connection message and no result", async () => {
    const run = await runToCompleteWrite((name, args) => (isComplete(name, args) ? "hang" : "ok"));
    await vi.advanceTimersByTimeAsync(120_000);
    expect(completeWrites()).toHaveLength(2);
    expectNoResult(run);
  });

  it("version conflict with the session not complete: no result, and no second try", async () => {
    const run = await runToCompleteWrite((name, args) =>
      isComplete(name, args) ? { status: 400, code: "V0002" } : "ok",
    );
    await vi.advanceTimersByTimeAsync(60_000);
    expect(completeWrites()).toHaveLength(1);
    expectNoResult(run);
  });

  it("network failure, then version conflict with the session not complete: no result", async () => {
    const run = await runToCompleteWrite((name, args) => {
      if (!isComplete(name, args)) {
        return "ok";
      }
      return completeWrites().length === 0 ? "hang" : { status: 400, code: "V0002" };
    });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(completeWrites()).toHaveLength(2);
    expectNoResult(run);
  });

  it("Start a new test pressed during the first try: complete is not sent again", async () => {
    const run = await runToCompleteWrite((name, args) =>
      isComplete(name, args) || (name === "vcp_append_event" && args.p_type === "session_closed")
        ? "hang"
        : "ok",
    );
    void run.controller.backToStart();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(completeWrites()).toHaveLength(1);
    expect(hoisted.server!.sessions.get(run.sessionId)!.status).toBe("abandoned");
    expect(run.controller.getSnapshot().phase).toBe("idle");
    expect(run.phases).not.toContain("complete");
  });

  it("the session is ended elsewhere during the first try: it is not turned into a finished test", async () => {
    const run = await runToCompleteWrite((name, args) => (isComplete(name, args) ? "hang" : "ok"));
    hoisted.server!.write(run.sessionId, "abandoned", {});
    await vi.advanceTimersByTimeAsync(60_000);
    expect(completeWrites()).toHaveLength(1);
    expect(hoisted.server!.sessions.get(run.sessionId)!.status).toBe("abandoned");
    expect(run.phases).not.toContain("complete");
    expect(run.controller.getSnapshot().errorMessage).toBe(
      "This test has ended. Start a new test to continue.",
    );
  });
});
