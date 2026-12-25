/**
 * Whole quick checks through the real controller, store and RPC wrappers with
 * the real supabase-js client, against the in-memory server: a tab switched
 * during a save, a short internet drop on each save of a C, a QR code that
 * cannot be made, and what a press does while earlier work is still ending.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Args = Record<string, unknown>;
/** drop: never reaches the server, fails at once. lost: the server does it, the reply never comes. */
type Outcome = "ok" | "drop" | "hang" | "lost" | Promise<void>;

const hoisted = vi.hoisted(() => ({
  server: null as null | import("@/lib/session/fakeServer.testkit").FakeServer,
  nudges: [] as (() => void)[],
  outcome: (() => "ok") as (name: string, args: Args) => Outcome,
  trials: new Set<string>(),
  qr: (async () => "data:qr") as () => Promise<string>,
  sendNudge: (async () => true) as (kind: string) => Promise<boolean>,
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
        const noReply = () =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => reject(init.signal?.reason as Error));
          });
        if (outcome === "drop" || outcome === "hang") {
          hoisted.server!.calls.push([`${name} (not received)`, args]);
          if (outcome === "drop") {
            throw new TypeError("Failed to fetch");
          }
          return noReply();
        }
        if (outcome instanceof Promise) {
          await outcome;
        }
        if (name === "vcp_record_presentation") {
          // presentations_session_id_trial_index_key
          const presentation = args.p_presentation as Args;
          const key = `${String(args.p_session_id)} ${String(presentation.trial_index)}`;
          if (hoisted.trials.has(key)) {
            hoisted.server!.calls.push([`${name} (duplicate)`, args]);
            return new Response(JSON.stringify({ code: "23505", message: "duplicate" }), { status: 409 });
          }
          hoisted.trials.add(key);
        }
        const { data, error, status } = await hoisted.server!.rpc(name, args);
        if (outcome === "lost") {
          return noReply();
        }
        const body = name === "vcp_set_test_mode" ? args.p_test_mode : (error ?? data);
        return new Response(JSON.stringify(body), { status });
      },
    },
  });
  return { getSupabaseBrowserClient: () => client };
});

vi.mock("@/lib/session/channel", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  joinSessionChannel: (_sessionId: string, onNudge: () => void) => {
    hoisted.nudges.push(onNudge);
    return { sendNudge: (kind: string) => hoisted.sendNudge(kind), leave: () => undefined };
  },
}));

vi.mock("qrcode", () => ({ default: { toDataURL: () => hoisted.qr() } }));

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

const CONNECTION_MESSAGE =
  "The test lost its connection, so it can’t continue. Check the connection, then start a new test.";

type Controller = typeof import("./landoltController");
type CState = { phase: string; trialIndex: number; presentationId: string; run: LandoltRunContext };

let controller: Controller;
let browser: ReturnType<typeof installBrowserGlobals>;
let sessionId = "";
/** The trials already answered by the phone, so no C is ever answered twice by mistake. */
let answered: Set<string>;

async function flush(): Promise<void> {
  for (let i = 0; i < 10; i += 1) {
    await vi.advanceTimersByTimeAsync(0);
  }
}

const snap = () => controller.getSnapshot();
const phase = () => snap().phase;
const row = () => hoisted.server!.sessions.get(sessionId)!;
const saved = () => row().current_state as CState;
const nudge = () => hoisted.nudges.at(-1)!();

function callsTo(name: string): Args[] {
  return hoisted.server!.calls.filter(([called]) => called === name).map(([, args]) => args as Args);
}

/** Trial indices the server holds a presentation row for, in order. */
function savedTrials(): unknown[] {
  return callsTo("vcp_record_presentation").map((args) => (args.p_presentation as Args).trial_index);
}

function pressStart(correction: "none" | "glasses" | "contacts" = "glasses", distanceMm = 3000): void {
  void controller.start(
    { distanceMm, confirmed: true },
    CALIBRATION,
    1920,
    1080,
    "both",
    correction,
    "crowded",
    "quick",
  );
}

function phoneAtMark(): void {
  hoisted.server!.write(sessionId, "paired", { ...(row().current_state as object), positionConfirmed: true });
  nudge();
}

/** Start, phone connected and at the mark, up to the end of the countdown. */
async function startRun(): Promise<void> {
  pressStart();
  await flush();
  sessionId = snap().sessionId!;
  controller.watchSession(sessionId);
  phoneAtMark();
  await flush();
  expect(phase()).toBe("countdown");
  await vi.advanceTimersByTimeAsync(3000);
  await flush();
}

/** Session and trial of every C drawn so far. */
let drawn: Set<string>;
const onScreen = () => `${sessionId} ${String(snap().currentTrialIndex)}`;

/** What the canvas reports when the C on screen is drawn. Each C is drawn and reported once only. */
async function draw(): Promise<void> {
  expect(phase()).toBe("presenting");
  expect(drawn.has(onScreen()), "a C is never drawn twice").toBe(false);
  drawn.add(onScreen());
  const s = snap();
  controller.handleCanvasMeasured({
    drawnTrialIndex: s.currentTrialIndex!,
    drawnDirection: s.currentDirection!,
    drawnStepIndex: s.currentStepIndex!,
    drawnCrowded: true,
    inkBounds: { left: 0, right: 9, top: 0, bottom: 9, widthPx: 9, heightPx: 9 },
    canvasWidthDevicePx: 20,
    canvasHeightDevicePx: 20,
  });
  await flush();
}

function writeCorrectAnswer(): void {
  const state = saved();
  expect(state.phase).toBe("awaiting_response");
  expect(answered.has(state.presentationId)).toBe(false);
  answered.add(state.presentationId);
  hoisted.server!.write(
    sessionId,
    "running",
    landoltRespondedState({
      trialIndex: state.trialIndex,
      presentationId: state.presentationId,
      responseId: `r-${String(state.trialIndex)}`,
      responseKind: "direction",
      responseDirection: snap().currentDirection!,
      run: state.run,
    }),
  );
}

/** The phone can answer exactly the C on screen; its one answer brings the next screen. */
async function answerFromPhone(): Promise<void> {
  expect(phase()).toBe("awaiting_response");
  expect(saved().trialIndex).toBe(snap().currentTrialIndex);
  writeCorrectAnswer();
  nudge();
  await flush();
}

async function finishCorrectly(): Promise<void> {
  if (phase() === "awaiting_response") {
    await answerFromPhone();
  }
  for (let i = 0; i < 60 && phase() === "presenting"; i += 1) {
    await draw();
    await answerFromPhone();
  }
  expect(snap()).toMatchObject({ phase: "complete", result: { kind: "test-floor", stepIndex: -1 } });
  // Correct answers all the way: every size to 6/5, each C scored once and none twice.
  expect(snap().scoredCount).toBe(CORRECT_RUN_SCORED_COUNT);
  expect(snap().sizeRows.every((size) => size.wrong === 0 && size.cs === size.correct)).toBe(true);
}

/** Set by the first test: how many Cs an undisturbed run scores. */
let CORRECT_RUN_SCORED_COUNT = 0;

function setTab(state: "hidden" | "visible"): void {
  browser.setVisibility(state);
  for (const listener of browser.documentListeners.get("visibilitychange") ?? []) {
    listener();
  }
}

async function switchTabAndBack(): Promise<void> {
  setTab("hidden");
  await flush();
  setTab("visible");
  await flush();
}

const isRecord = (name: string): boolean => name === "vcp_record_presentation";
const isAwaiting = (name: string, args: Args): boolean =>
  name === "vcp_set_session_state" && (args.p_current_state as Args).phase === "awaiting_response";
const isRunning = (name: string, args: Args): boolean =>
  name === "vcp_set_session_state" &&
  args.p_status === "running" &&
  (args.p_current_state as Args).phase === "ready";

type Save = (name: string, args: Args) => boolean;

/** Gives the first matching call this outcome, and lets every other call through. */
function firstCall(matches: Save, outcome: Outcome): void {
  let used = false;
  hoisted.outcome = (name, args) => {
    if (!used && matches(name, args)) {
      used = true;
      return outcome;
    }
    return "ok";
  };
}

/** The internet is off for this long from the first matching call: every request fails at once. */
function dropFrom(matches: Save, ms: number): void {
  let offUntil: number | null = null;
  hoisted.outcome = (name, args) => {
    if (offUntil === null && matches(name, args)) {
      offUntil = Date.now() + ms;
    }
    return offUntil !== null && Date.now() < offUntil ? "drop" : "ok";
  };
}

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-24T12:00:00.000Z"));
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    const limit = new AbortController();
    setTimeout(() => limit.abort(new DOMException("signal timed out", "TimeoutError")), ms);
    return limit.signal;
  });
  vi.spyOn(Math, "random").mockImplementation(seededRandom(20261224));
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.resetModules();
  browser = installBrowserGlobals("", "/display/quick");
  hoisted.server = createFakeServer();
  hoisted.nudges.length = 0;
  hoisted.trials.clear();
  hoisted.outcome = () => "ok";
  hoisted.qr = async () => "data:qr";
  hoisted.sendNudge = async () => true;
  answered = new Set();
  drawn = new Set();
  controller = await import("./landoltController");
  controller.setSetupProbe(() => ({
    validityOk: true,
    zoomState: "default",
    viewportWidthCssPx: 1920,
    viewportHeightCssPx: 1080,
  }));
  if (CORRECT_RUN_SCORED_COUNT === 0) {
    CORRECT_RUN_SCORED_COUNT = await undisturbedScoredCount();
  }
});

/** One undisturbed run, for comparison; then everything is fresh again. */
async function undisturbedScoredCount(): Promise<number> {
  await startRun();
  for (let i = 0; i < 60 && phase() === "presenting"; i += 1) {
    await draw();
    await answerFromPhone();
  }
  expect(phase()).toBe("complete");
  const count = snap().scoredCount;
  expect(count).toBeGreaterThan(10);
  controller.dispose();
  await vi.advanceTimersByTimeAsync(60_000);
  hoisted.server = createFakeServer();
  hoisted.trials.clear();
  hoisted.nudges.length = 0;
  answered = new Set();
  drawn = new Set();
  return count;
}

afterEach(() => {
  controller.dispose();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("switching tab and back while a C is being saved", () => {
  /** The third C, the first scored one, is on screen. */
  async function atFirstScoredC(): Promise<void> {
    await startRun();
    for (let i = 0; i < 2; i += 1) {
      await draw();
      await answerFromPhone();
    }
    expect(snap().currentPractice).toBe(false);
  }

  it.each([
    { save: "the C save", matches: isRecord as Save },
    { save: "the state write after it", matches: isAwaiting as Save },
  ])("during $save: the new C is saved, answered once, and the test finishes", async ({ matches }) => {
    await atFirstScoredC();
    let release: () => void = () => undefined;
    firstCall(matches, new Promise<void>((resolve) => (release = resolve)));
    await draw();
    const cutOff = snap().currentTrialIndex!;
    if (matches === (isRecord as Save)) {
      // Not saved yet, so the new C comes as soon as the tab is back, with the save still going.
      await switchTabAndBack();
      expect(snap().currentTrialIndex).toBe(cutOff + 1);
      await draw();
    } else {
      // The new C comes once the cancelled one's state is saved, right behind the write held here.
      await switchTabAndBack();
    }
    release();
    await flush();
    if (!drawn.has(onScreen())) {
      await draw();
    }
    expect(savedTrials().slice(-2)).toEqual([cutOff, cutOff + 1]);
    expect(snap().currentTrialIndex).toBe(cutOff + 1);
    const scoredBefore = snap().scoredCount;
    await answerFromPhone();
    expect(snap().scoredCount).toBe(scoredBefore + 1);
    await finishCorrectly();
  });

  it("during the message to the phone after both saves", async () => {
    await atFirstScoredC();
    let release: () => void = () => undefined;
    let held = false;
    hoisted.sendNudge = async (kind) => {
      if (kind === "awaiting_response" && !held) {
        held = true;
        await new Promise<void>((resolve) => (release = resolve));
      }
      return true;
    };
    await draw();
    const cutOff = snap().currentTrialIndex!;
    await switchTabAndBack();
    expect(snap().currentTrialIndex).toBe(cutOff + 1);
    await draw();
    release();
    await flush();
    await finishCorrectly();
  });

  it("two switches during one save: only the newest C goes on", async () => {
    await atFirstScoredC();
    let release: () => void = () => undefined;
    firstCall(isRecord, new Promise<void>((resolve) => (release = resolve)));
    await draw();
    const cutOff = snap().currentTrialIndex!;
    await switchTabAndBack();
    await draw();
    await switchTabAndBack();
    await draw();
    release();
    await flush();
    expect(savedTrials().slice(-2)).toEqual([cutOff, cutOff + 2]);
    await finishCorrectly();
  });

  it("stopped during the save: the kept C is forgotten and the next test works", async () => {
    await atFirstScoredC();
    let release: () => void = () => undefined;
    firstCall(isRecord, new Promise<void>((resolve) => (release = resolve)));
    await draw();
    await switchTabAndBack();
    await draw();
    const count = savedTrials().length;
    void controller.backToStart();
    release();
    await flush();
    expect(phase()).toBe("idle");
    expect(savedTrials()).toHaveLength(count + 1);
    await startRun();
    await finishCorrectly();
  });
});

const SAVES: { save: string; matches: Save; call: string }[] = [
  { save: "the running write", matches: isRunning, call: "vcp_set_session_state" },
  { save: "the C save", matches: isRecord, call: "vcp_record_presentation" },
  { save: "the awaiting write", matches: isAwaiting, call: "vcp_set_session_state" },
];

describe("a short internet drop", () => {
  /** Up to the moment the first of these saves has just been sent. */
  async function runInto(matches: Save, outcome: Outcome | { dropMs: number }): Promise<void> {
    if (typeof outcome === "object" && "dropMs" in outcome) {
      dropFrom(matches, outcome.dropMs);
    } else {
      firstCall(matches, outcome);
    }
    await startRun();
    if (matches !== isRunning) {
      await draw();
    }
  }

  it.each(SAVES)("1 second on $save: sent again after 2 seconds, and the result is right", async ({ matches, call }) => {
    await runInto(matches, { dropMs: 1000 });
    expect(callsTo(`${call} (not received)`)).toHaveLength(1);
    const before = callsTo(call).length;
    await vi.advanceTimersByTimeAsync(1999);
    expect(callsTo(call)).toHaveLength(before);
    await vi.advanceTimersByTimeAsync(1);
    await flush();
    expect(callsTo(call).length).toBeGreaterThan(before);
    expect(callsTo(call)[before]).toEqual(callsTo(`${call} (not received)`)[0]);
    await finishCorrectly();
  });

  it.each(SAVES)("$save arrived but its reply did not: the test finishes with the right result", async ({ save, matches }) => {
    await runInto(matches, "lost");
    await vi.advanceTimersByTimeAsync(17_000);
    await flush();
    if (save === "the C save") {
      // The first try is in the database: that C is skipped and a new one is up.
      expect(callsTo("vcp_record_presentation (duplicate)")).toHaveLength(1);
      expect(snap()).toMatchObject({ phase: "presenting", currentTrialIndex: 1 });
    }
    await finishCorrectly();
  });

  it("the awaiting write arrived, and nothing was read until the second try: the conflict is settled by a read", async () => {
    let lost = false;
    let conflicted = false;
    hoisted.outcome = (name, args) => {
      if (isAwaiting(name, args)) {
        if (!lost) {
          lost = true;
          return "lost";
        }
        conflicted = true;
      }
      return name === "vcp_get_session" && lost && !conflicted ? "drop" : "ok";
    };
    await startRun();
    await draw();
    await vi.advanceTimersByTimeAsync(17_000);
    await flush();
    expect(conflicted).toBe(true);
    expect(phase()).toBe("awaiting_response");
    await finishCorrectly();
  });

  it("the phone answered while the reply was missing: the answer is kept and scored once", async () => {
    await runInto(isAwaiting, "lost");
    writeCorrectAnswer();
    const version = row().version;
    await vi.advanceTimersByTimeAsync(17_000);
    // The second try is not sent over the answer.
    expect(saved().phase).toBe("responded");
    expect(row().version).toBe(version);
    await vi.advanceTimersByTimeAsync(3000);
    await flush();
    expect(snap()).toMatchObject({ phase: "presenting", currentTrialIndex: 1 });
    await finishCorrectly();
  });

  it("a conflict that is not this C's own save: the connection message, as for two failures", async () => {
    await runInto(isAwaiting, { dropMs: 500 });
    // Something else was written meanwhile, and the first try never arrived.
    hoisted.server!.write(sessionId, "running", { ...saved(), note: "other" });
    await vi.advanceTimersByTimeAsync(2000);
    await flush();
    expect(snap()).toMatchObject({ phase: "error", errorMessage: CONNECTION_MESSAGE });
    expect((row().current_state as Args).note).toBe("other");
  });

  it.each(SAVES)("two failures on $save: the connection message, and no third try", async ({ matches, call }) => {
    hoisted.outcome = (name, args) => (matches(name, args) ? "drop" : "ok");
    await startRun();
    if (matches !== isRunning) {
      await draw();
    }
    await vi.advanceTimersByTimeAsync(60_000);
    expect(snap()).toMatchObject({ phase: "error", errorMessage: CONNECTION_MESSAGE });
    expect(callsTo(`${call} (not received)`)).toHaveLength(2);
  });

  it.each(SAVES.slice(1))("tab hidden during the 2 second wait of $save: not sent again, and the new C works", async ({ matches, call }) => {
    await runInto(matches, { dropMs: 500 });
    await vi.advanceTimersByTimeAsync(1000);
    setTab("hidden");
    await flush();
    await vi.advanceTimersByTimeAsync(5000);
    // The cancelled C is not saved again as a C to answer by the second try.
    const recordsOfFirst = savedTrials().filter((trial) => trial === 0);
    expect(recordsOfFirst).toHaveLength(call === "vcp_record_presentation" ? 0 : 1);
    setTab("visible");
    await flush();
    expect(snap()).toMatchObject({ phase: "presenting", currentTrialIndex: 1 });
    await finishCorrectly();
  });

  it.each(SAVES)("a stop during the 2 second wait of $save: nothing more is sent, and the next test works", async ({ matches, call }) => {
    await runInto(matches, { dropMs: 500 });
    await vi.advanceTimersByTimeAsync(1000);
    const runningWrites = () =>
      callsTo("vcp_set_session_state").filter((args) => args.p_status === "running").length;
    const before = [runningWrites(), savedTrials().length];
    void controller.backToStart();
    await flush();
    expect(phase()).toBe("idle");
    pressStart();
    await vi.advanceTimersByTimeAsync(1000);
    await flush();
    expect(phase()).toBe("waiting_for_phone");
    await vi.advanceTimersByTimeAsync(5000);
    expect([runningWrites(), savedTrials().length], call).toEqual(before);
    expect(row().status).toBe("abandoned");
  });
});

describe("leaving the page and coming back during the 2 second wait", () => {
  it.each(SAVES)("$save is not sent again, the old test is closed and the next one works", async ({ matches }) => {
    dropFrom(matches, 500);
    await startRun();
    if (matches !== isRunning) {
      await draw();
    }
    await vi.advanceTimersByTimeAsync(1000);
    const old = row();
    const calls = () =>
      hoisted.server!.calls.filter(([name, args]) => matches(name, args as Args)).length;
    const before = calls();
    controller.dispose();
    controller.closeStraySession();
    pressStart();
    await vi.advanceTimersByTimeAsync(5000);
    await flush();
    expect(phase()).toBe("waiting_for_phone");
    expect(calls()).toBe(before);
    expect(old.status).toBe("abandoned");
    expect(hoisted.server!.sessions.size).toBe(2);
    controller.dispose();
    await startRun();
    await finishCorrectly();
  });
});

describe("a stop whose own save hangs, during the 2 second wait", () => {
  it.each(SAVES)("$save is not sent again while the test is being closed", async ({ matches }) => {
    let dropped = false;
    hoisted.outcome = (name, args) => {
      if (!dropped && matches(name, args)) {
        dropped = true;
        return "drop";
      }
      return name === "vcp_append_event" && args.p_type === "session_closed" ? "hang" : "ok";
    };
    await startRun();
    if (matches !== isRunning) {
      await draw();
    }
    const calls = () =>
      hoisted.server!.calls.filter(([name, args]) => matches(name, args as Args)).length;
    const before = calls();
    void controller.backToStart();
    await vi.advanceTimersByTimeAsync(14_000);
    expect(calls()).toBe(before);
    await vi.advanceTimersByTimeAsync(2000);
    await flush();
    expect(phase()).toBe("idle");
    expect(row().status).toBe("abandoned");
  });
});

describe("Start", () => {
  it("a QR code that cannot be made: a message instead of Setting up…, and Start works again", async () => {
    hoisted.qr = async () => {
      throw new Error("no canvas");
    };
    pressStart();
    await flush();
    expect(snap()).toMatchObject({
      phase: "error",
      sessionId: null,
      errorMessage: "The test couldn’t be set up. Refresh the page and try again.",
      errorDetail: "start_unexpected: no canvas",
    });
    hoisted.qr = async () => "data:qr";
    pressStart();
    await flush();
    expect(phase()).toBe("waiting_for_phone");
    expect([...hoisted.server!.sessions.values()].map((session) => session.status)).toEqual(["abandoned", "created"]);
  });

  it("an unexpected error after the page was left shows nothing on the page", async () => {
    let failQr: (error: Error) => void = () => undefined;
    hoisted.qr = () => new Promise((_resolve, reject) => (failQr = reject));
    pressStart();
    await flush();
    controller.dispose();
    failQr(new Error("late"));
    await flush();
    expect(phase()).toBe("idle");
  });

  it("pressed while earlier work is ending: the form goes at once, and the first choices are used", async () => {
    await startRun();
    firstCall(isRecord, "hang");
    await draw();
    void controller.backToStart();
    await flush();
    const before = snap();
    expect(before.phase).toBe("idle");
    pressStart("glasses", 3000);
    // No timer or promise has run yet, and nothing but the phase has changed.
    expect(snap()).toEqual({ ...before, phase: "creating" });
    pressStart("contacts", 2000);
    await vi.advanceTimersByTimeAsync(20_000);
    await flush();
    expect(snap()).toMatchObject({ phase: "waiting_for_phone", correction: "glasses", distanceMm: 3000 });
    expect(hoisted.server!.sessions.size).toBe(2);
  });
});

describe("browser Back", () => {
  it("on a result: it stays. On a waiting screen: back to the start", async () => {
    pressStart();
    await flush();
    window.history.replaceState(null, "", "/display/quick");
    expect(controller.addressPopped()).toBe("back-to-start");
    controller.dispose();
    await startRun();
    await finishCorrectly();
    expect(controller.addressPopped()).toBe("none");
    expect(phase()).toBe("complete");
  });
});
