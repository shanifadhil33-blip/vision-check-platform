/**
 * The phone between an answer and the next choices. Drives the real phone
 * controller, session store and RPC wrappers against the in-memory server,
 * as movementOff.test.ts does, with the "responded" nudge held open so the
 * display can put up its next C or letter while the phone is still sending.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({
  server: null as null | import("@/lib/session/fakeServer.testkit").FakeServer,
  nudges: [] as (() => void)[],
  sentNudges: [] as string[],
  holdNudges: false,
  heldNudges: [] as (() => void)[],
  holdWrites: false,
  heldWrites: [] as (() => void)[],
  holdSubmits: false,
  heldSubmits: [] as (() => void)[],
  failSubmits: false,
  rejectNudges: false,
}));

/** The reply a fetch failure gives (status 0), which the RPC layer reads as a network error. */
const NETWORK_FAILURE = {
  data: null,
  error: { message: "FetchError: connection lost", code: "", details: "", hint: "" },
  status: 0,
};

vi.mock("@/lib/db/client", () => ({
  getSupabaseBrowserClient: () => ({
    rpc: (name: string, args: Record<string, unknown>) => {
      const isSubmit = name === "vcp_submit_direction_response" || name === "vcp_submit_response";
      if (isSubmit && hoisted.holdSubmits) {
        // The answer's submit is held until the test releases it, then succeeds or fails as set.
        hoisted.server!.calls.push([name, JSON.parse(JSON.stringify(args)) as unknown]);
        return new Promise((resolve) => {
          hoisted.heldSubmits.push(() => {
            if (hoisted.failSubmits) {
              resolve(NETWORK_FAILURE);
              return;
            }
            const id = `held-${String(hoisted.server!.calls.length)}`;
            resolve({
              data:
                name === "vcp_submit_direction_response"
                  ? { id, response_kind: args.p_response_kind, response_direction: args.p_response_direction, duplicate: false }
                  : { id, response_kind: args.p_response_kind, response_letter: args.p_response_letter, duplicate: false },
              error: null,
              status: 200,
            });
          });
        });
      }
      if (name === "vcp_submit_direction_response") {
        // The shared fake server has no direction answer; log it the same way and answer it here.
        hoisted.server!.calls.push([name, JSON.parse(JSON.stringify(args)) as unknown]);
        return Promise.resolve({
          data: {
            id: `dir-${String(hoisted.server!.calls.length)}`,
            response_kind: args.p_response_kind,
            response_direction: args.p_response_direction,
            duplicate: false,
          },
          error: null,
          status: 200,
        });
      }
      if (name === "vcp_set_session_state" && hoisted.holdWrites) {
        // The write lands on the server at once; only its reply to the phone is held.
        const reply = hoisted.server!.rpc(name, args);
        return new Promise((resolve) => {
          hoisted.heldWrites.push(() => {
            resolve(reply);
          });
        });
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
      return {
        sendNudge: (kind: string): Promise<boolean> => {
          hoisted.sentNudges.push(kind);
          if (hoisted.rejectNudges) {
            return Promise.reject(new Error("broadcast failed"));
          }
          if (!hoisted.holdNudges) {
            return Promise.resolve(true);
          }
          return new Promise<boolean>((resolve) => {
            hoisted.heldNudges.push(() => {
              resolve(true);
            });
          });
        },
        leave: () => undefined,
      };
    },
  };
});

import type { LandoltRunContext, RunContext } from "@/lib/session/loopState";
import {
  awaitingResponseState,
  landoltAwaitingResponseState,
} from "@/lib/session/loopState";
import { createFakeServer, installBrowserGlobals } from "@/lib/session/fakeServer.testkit";
import type { RemoteSnapshot } from "./remoteController";

const SESSION_ID = "0d7c3f9e-1b2a-4c3d-8e4f-5a6b7c8d9e0f";
const FIRST_ID = "00000000-0000-4000-8000-000000000100";
const NEXT_ID = "00000000-0000-4000-8000-000000000110";
const FIRST_CHOICES = ["C", "D", "H", "K", "N"] as const;
const NEXT_CHOICES = ["H", "K", "N", "R", "S"] as const;
const RUN: RunContext = {
  correction: "glasses",
  stepIndices: [-1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  finestLimitedBy: "requested-bound",
  coarsestLimitedBy: "requested-bound",
  voidedTrialIndices: [],
};
const C_RUN: LandoltRunContext = { ...RUN, testMode: "landolt", eye: "both" };

async function flush(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
  await vi.advanceTimersByTimeAsync(0);
}

function releaseHeldWrites(): void {
  for (const release of hoisted.heldWrites.splice(0)) {
    release();
  }
}

function releaseHeldSubmits(): void {
  for (const release of hoisted.heldSubmits.splice(0)) {
    release();
  }
}

/** The store retries a network failure after 300 ms and 1000 ms (sessionStore RETRY_WAITS_MS); each attempt is held, then fails. */
async function failEverySubmitAttempt(): Promise<void> {
  for (const waitMs of [0, 300, 1000]) {
    await vi.advanceTimersByTimeAsync(waitMs);
    await flush();
    expect(hoisted.heldSubmits).toHaveLength(1);
    releaseHeldSubmits();
    await flush();
  }
}

function releaseHeldNudges(): void {
  for (const release of hoisted.heldNudges.splice(0)) {
    release();
  }
}

function lettersAwaiting(trialIndex: number, presentationId: string, choices: readonly string[]) {
  return awaitingResponseState({
    trialIndex,
    presentationId,
    choices: [...choices] as never,
    run: RUN,
  });
}

function cAwaiting(trialIndex: number, presentationId: string) {
  return landoltAwaitingResponseState({ trialIndex, presentationId, practice: false, run: C_RUN });
}

function submitsFor(presentationId: string): number {
  return hoisted.server!.calls.filter(
    ([name, args]) =>
      (name === "vcp_submit_response" || name === "vcp_submit_direction_response") &&
      (args as { p_presentation_id: string }).p_presentation_id === presentationId,
  ).length;
}

/** A running session already showing the first choices, with the channel joined. */
async function phoneOnFirstChoices(firstState: unknown) {
  installBrowserGlobals(`?session=${SESSION_ID}`, "/remote");
  hoisted.server!.sessions.set(SESSION_ID, {
    id: SESSION_ID,
    status: "running",
    version: 5,
    current_state: firstState,
    distance_mm_requested: 3000,
  });
  const phone = await import("./remoteController");
  await phone.bootstrap(SESSION_ID);
  phone.watchRemote(SESSION_ID);
  await flush();
  expect(phone.getSnapshot().phase).toBe("choosing");
  expect(phone.getSnapshot().presentationId).toBe(FIRST_ID);
  return phone;
}

/** The display shows its next C or letter while the phone's "responded" nudge is still being sent. */
async function nextArrivesDuringNudge(nextState: unknown): Promise<void> {
  await flush();
  expect(hoisted.heldNudges).toHaveLength(1);
  hoisted.server!.write(SESSION_ID, "running", nextState);
  hoisted.nudges[0]!();
  await flush();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-01T12:00:00.000Z"));
  hoisted.server = createFakeServer();
  hoisted.nudges.length = 0;
  hoisted.sentNudges.length = 0;
  hoisted.holdNudges = false;
  hoisted.heldNudges.length = 0;
  hoisted.holdWrites = false;
  hoisted.heldWrites.length = 0;
  hoisted.holdSubmits = false;
  hoisted.heldSubmits.length = 0;
  hoisted.failSubmits = false;
  hoisted.rejectNudges = false;
});

afterEach(async () => {
  releaseHeldSubmits();
  releaseHeldWrites();
  releaseHeldNudges();
  const phone = await import("./remoteController");
  phone.disposeRemote();
  vi.useRealTimers();
});

describe("phone gap: next choices arrive while the responded nudge is being sent", () => {
  it("T1 letters: the new choices stay live once the answer resolves", async () => {
    const phone = await phoneOnFirstChoices(lettersAwaiting(0, FIRST_ID, FIRST_CHOICES));
    hoisted.holdNudges = true;
    const answering = phone.answer({ kind: "letter", letter: "D" });
    await nextArrivesDuringNudge(lettersAwaiting(1, NEXT_ID, NEXT_CHOICES));
    releaseHeldNudges();
    await answering;
    await flush();

    const snap = phone.getSnapshot();
    expect(snap.phase).toBe("choosing");
    expect(snap.presentationId).toBe(NEXT_ID);
    expect(snap.choiceLocked).toBe(false);
    expect(snap.choices).toEqual(NEXT_CHOICES);
  });

  it("T2 letters: a tap on the new choices before the nudge resolves is submitted", async () => {
    const phone = await phoneOnFirstChoices(lettersAwaiting(0, FIRST_ID, FIRST_CHOICES));
    hoisted.holdNudges = true;
    const answering = phone.answer({ kind: "letter", letter: "D" });
    await nextArrivesDuringNudge(lettersAwaiting(1, NEXT_ID, NEXT_CHOICES));
    expect(phone.getSnapshot().presentationId).toBe(NEXT_ID);

    const second = phone.answer({ kind: "letter", letter: "K" });
    await flush();
    expect(submitsFor(NEXT_ID)).toBe(1);

    releaseHeldNudges();
    await answering;
    await flush();
    releaseHeldNudges();
    await second;
    expect(submitsFor(FIRST_ID)).toBe(1);
    expect(submitsFor(NEXT_ID)).toBe(1);
    expect(hoisted.sentNudges).toEqual(["responded", "responded"]);
  });

  it("T5 Landolt: the new C's direction pad stays live once the answer resolves", async () => {
    const phone = await phoneOnFirstChoices(cAwaiting(0, FIRST_ID));
    expect(phone.getSnapshot().testMode).toBe("landolt");
    hoisted.holdNudges = true;
    const answering = phone.answer({ kind: "direction", direction: "up" });
    await nextArrivesDuringNudge(cAwaiting(1, NEXT_ID));
    releaseHeldNudges();
    await answering;
    await flush();

    const snap = phone.getSnapshot();
    expect(submitsFor(FIRST_ID)).toBe(1);
    expect(snap.phase).toBe("choosing");
    expect(snap.presentationId).toBe(NEXT_ID);
    expect(snap.choiceLocked).toBe(false);
    expect(snap.practice).toBe(false);
    expect(snap.choices).toEqual([]);
  });
});

describe("phone gap: next choices arrive while the responded write is still in flight", () => {
  it("T7 the sent screen never replaces newer choices", async () => {
    const phone = await phoneOnFirstChoices(lettersAwaiting(0, FIRST_ID, FIRST_CHOICES));
    hoisted.holdWrites = true;
    const answering = phone.answer({ kind: "letter", letter: "D" });
    await flush();
    expect(hoisted.heldWrites).toHaveLength(1);
    hoisted.server!.write(SESSION_ID, "running", lettersAwaiting(1, NEXT_ID, NEXT_CHOICES));
    hoisted.nudges[0]!();
    await flush();
    expect(phone.getSnapshot().presentationId).toBe(NEXT_ID);

    hoisted.holdWrites = false;
    releaseHeldWrites();
    await answering;
    await flush();
    const snap = phone.getSnapshot();
    expect(snap.phase).toBe("choosing");
    expect(snap.presentationId).toBe(NEXT_ID);
    expect(snap.choiceLocked).toBe(false);
    expect(snap.choices).toEqual(NEXT_CHOICES);
  });

  it("T8 an earlier answer finishing never frees the phone while a later answer is still writing", async () => {
    const phone = await phoneOnFirstChoices(lettersAwaiting(0, FIRST_ID, FIRST_CHOICES));
    hoisted.holdNudges = true;
    const first = phone.answer({ kind: "letter", letter: "D" });
    await nextArrivesDuringNudge(lettersAwaiting(1, NEXT_ID, NEXT_CHOICES));

    hoisted.holdWrites = true;
    const second = phone.answer({ kind: "letter", letter: "K" });
    await flush();
    expect(hoisted.heldWrites).toHaveLength(1);

    // The first answer ends while the second is still writing its responded state.
    releaseHeldNudges();
    await first;
    await flush();

    const callsBefore = hoisted.server!.calls.length;
    await phone.answer({ kind: "not_sure" });
    await flush();
    expect(hoisted.server!.calls.slice(callsBefore)).toEqual([]);

    hoisted.holdWrites = false;
    releaseHeldWrites();
    await flush();
    releaseHeldNudges();
    await second;
    expect(submitsFor(NEXT_ID)).toBe(1);
  });
});

describe("phone gap: normal order", () => {
  it("T3 after the answer the phone shows sent with the answered letter set kept, then waiting keeps it too", async () => {
    const phone = await phoneOnFirstChoices(lettersAwaiting(0, FIRST_ID, FIRST_CHOICES));
    await phone.answer({ kind: "letter", letter: "D" });

    let snap = phone.getSnapshot();
    expect(snap.phase).toBe("sent");
    expect(snap.lastSentLabel).toBe("D");
    expect(snap.choiceLocked).toBe(true);
    expect(snap.choices).toEqual(FIRST_CHOICES);

    // The phone's own responded state comes back on the next refresh.
    hoisted.nudges[0]!();
    await flush();
    snap = phone.getSnapshot();
    expect(snap.phase).toBe("waiting");
    expect(snap.choices).toEqual(FIRST_CHOICES);
    expect(snap.lastSentLabel).toBe("D");
  });

  it("T4 a second answer for a presentation whose responded state is written sends nothing", async () => {
    const phone = await phoneOnFirstChoices(lettersAwaiting(0, FIRST_ID, FIRST_CHOICES));
    await phone.answer({ kind: "letter", letter: "D" });
    expect(phone.getSnapshot().phase).toBe("sent");

    // A late read puts the same presentation back on screen.
    hoisted.server!.write(SESSION_ID, "running", lettersAwaiting(0, FIRST_ID, FIRST_CHOICES));
    hoisted.nudges[0]!();
    await flush();
    expect(phone.getSnapshot().phase).toBe("choosing");
    expect(phone.getSnapshot().presentationId).toBe(FIRST_ID);

    const callsBefore = hoisted.server!.calls.length;
    await phone.answer({ kind: "not_sure" });
    await flush();
    expect(hoisted.server!.calls.slice(callsBefore)).toEqual([]);
    expect(hoisted.sentNudges).toEqual(["responded"]);
  });
});

describe("phone gap: the waiting screen", () => {
  const FIXTURE_PATH = fileURLToPath(new URL("./switchOffMarkup.fixture.json", import.meta.url));

  async function render(patch: Partial<RemoteSnapshot>): Promise<string> {
    const { RemoteScreen, MovementStatus } = await import("./RemoteClient");
    const { getServerSnapshot } = await import("./remoteController");
    const snap: RemoteSnapshot = { ...getServerSnapshot(), sessionId: SESSION_ID, movement: null, ...patch };
    return renderToStaticMarkup(
      createElement(
        "div",
        null,
        createElement(MovementStatus, { snap }),
        createElement(RemoteScreen, { sessionId: SESSION_ID, snap }),
      ) as ReactElement,
    );
  }

  function buttons(markup: string): string[] {
    return markup.match(/<button[^>]*>/g) ?? [];
  }

  it("T6 letters with choices: every button disabled and dimmed, status lines below", async () => {
    const waiting = await render({
      phase: "waiting",
      choices: [...FIRST_CHOICES],
      everSawTrial: true,
      lastSentLabel: "D",
    });
    const shown = buttons(waiting);
    expect(shown).toHaveLength(6);
    for (const button of shown) {
      expect(button).toContain('disabled=""');
      expect(button).toContain("opacity-40");
      expect(button).toContain("min-h-16");
    }
    expect(waiting).toContain("Answer sent: D");
    expect(waiting).toContain("Waiting for the next letter…");
    expect(waiting.indexOf("Not sure")).toBeLessThan(waiting.indexOf("Answer sent: D"));
    expect(waiting.indexOf("Answer sent: D")).toBeLessThan(waiting.indexOf("Waiting for the next letter…"));

    // Same buttons, in the same place, as the answer screen for these choices.
    // Everything above the first button is the answer screen's own markup, so the buttons do not move.
    const choosing = await render({ phase: "choosing", choices: [...FIRST_CHOICES], presentationId: "p-1" });
    expect(buttons(choosing)).toHaveLength(6);
    expect(waiting.slice(0, waiting.indexOf("<button"))).toBe(choosing.slice(0, choosing.indexOf("<button")));
  });

  it("T6 Landolt waiting: the direction pad and Not sure, all disabled, with the C waiting line", async () => {
    const waiting = await render({ phase: "sent", testMode: "landolt", everSawTrial: true, lastSentLabel: "Up" });
    const shown = buttons(waiting);
    expect(shown).toHaveLength(5);
    for (const button of shown) {
      expect(button).toContain('disabled=""');
      expect(button).toContain("opacity-40");
    }
    expect(waiting).toContain("Answer sent: Up");
    expect(waiting).toContain("Waiting for the next C…");
  });

  it("T6 letters with no choices: exactly today's text-only waiting screen", async () => {
    const waiting = await render({ phase: "waiting" });
    const recorded = JSON.parse(readFileSync(FIXTURE_PATH, "utf8")) as Record<string, string>;
    expect(buttons(waiting)).toHaveLength(0);
    expect(waiting).toBe(recorded.phoneWaiting);
  });
});

/** The phone screen for a snapshot, as the waiting-screen tests render it. */
async function renderPhone(snap: RemoteSnapshot): Promise<string> {
  const { RemoteScreen } = await import("./RemoteClient");
  return renderToStaticMarkup(
    createElement(RemoteScreen, { sessionId: SESSION_ID, snap }) as ReactElement,
  );
}

function buttonTags(markup: string): string[] {
  return markup.match(/<button[^>]*>/g) ?? [];
}

const CROWDED_C_RUN: LandoltRunContext = { ...C_RUN, crowding: "crowded" };

describe("P3: choices that arrive while an earlier answer is still sending", () => {
  it("P3 new C choices arriving during submitResponse render disabled, are enabled when the first answer finishes, and a tap after that is submitted", async () => {
    const phone = await phoneOnFirstChoices(cAwaiting(0, FIRST_ID));
    hoisted.holdSubmits = true;
    const answering = phone.answer({ kind: "direction", direction: "up" });
    await flush();
    expect(hoisted.heldSubmits).toHaveLength(1);

    // The display voids the first C and puts up the next while the phone is still submitting.
    hoisted.server!.write(SESSION_ID, "running", cAwaiting(1, NEXT_ID));
    hoisted.nudges[0]!();
    await flush();
    let snap = phone.getSnapshot();
    expect(snap.phase).toBe("choosing");
    expect(snap.presentationId).toBe(NEXT_ID);
    expect(snap.choiceLocked).toBe(true);
    const locked = await renderPhone(snap);
    const lockedButtons = buttonTags(locked);
    expect(lockedButtons).toHaveLength(5);
    for (const button of lockedButtons) {
      // Disabled, and visibly so: dimmed like every other button that cannot be tapped.
      expect(button).toContain('disabled=""');
      expect(button).toContain("opacity-40");
    }
    expect(locked).toContain("Sending your answer…");

    hoisted.holdSubmits = false;
    releaseHeldSubmits();
    await answering;
    await flush();
    snap = phone.getSnapshot();
    expect(snap.phase).toBe("choosing");
    expect(snap.presentationId).toBe(NEXT_ID);
    expect(snap.choiceLocked).toBe(false);
    expect(snap.errorMessage).toBeNull();
    const live = await renderPhone(snap);
    for (const button of buttonTags(live)) {
      expect(button).not.toContain('disabled=""');
      expect(button).not.toContain("opacity-40");
    }
    expect(live).not.toContain("Sending your answer…");

    await phone.answer({ kind: "direction", direction: "left" });
    await flush();
    expect(submitsFor(NEXT_ID)).toBe(1);
    expect(phone.getSnapshot().phase).toBe("sent");
  });

  it("P3 letters arriving while the responded write is in flight are locked, then freed when it returns", async () => {
    const phone = await phoneOnFirstChoices(lettersAwaiting(0, FIRST_ID, FIRST_CHOICES));
    hoisted.holdWrites = true;
    const answering = phone.answer({ kind: "letter", letter: "D" });
    await flush();
    expect(hoisted.heldWrites).toHaveLength(1);
    hoisted.server!.write(SESSION_ID, "running", lettersAwaiting(1, NEXT_ID, NEXT_CHOICES));
    hoisted.nudges[0]!();
    await flush();
    expect(phone.getSnapshot().presentationId).toBe(NEXT_ID);
    expect(phone.getSnapshot().choiceLocked).toBe(true);
    expect(phone.getSnapshot().selectedChoice).toBeNull();

    hoisted.holdWrites = false;
    releaseHeldWrites();
    await answering;
    await flush();
    expect(phone.getSnapshot().choiceLocked).toBe(false);
    await phone.answer({ kind: "letter", letter: "K" });
    await flush();
    expect(submitsFor(NEXT_ID)).toBe(1);
  });

  it("P3 choices that arrive after the answer has handed back are live at once", async () => {
    const phone = await phoneOnFirstChoices(cAwaiting(0, FIRST_ID));
    hoisted.holdNudges = true;
    const answering = phone.answer({ kind: "direction", direction: "up" });
    await nextArrivesDuringNudge(cAwaiting(1, NEXT_ID));
    expect(phone.getSnapshot().choiceLocked).toBe(false);
    releaseHeldNudges();
    await answering;
  });

  it("a nudge that fails after the answer is written leaves the sent screen, and answer() does not reject", async () => {
    const phone = await phoneOnFirstChoices(cAwaiting(0, FIRST_ID));
    hoisted.rejectNudges = true;
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(phone.answer({ kind: "direction", direction: "up" })).resolves.toBeUndefined();
    expect(phone.getSnapshot().phase).toBe("sent");
    expect(phone.getSnapshot().lastSentLabel).toBe("Up");
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});

describe("M1: a failed answer never covers newer choices", () => {
  it("M1 a submit that fails after the next C arrived leaves the new choices live", async () => {
    const phone = await phoneOnFirstChoices(cAwaiting(0, FIRST_ID));
    hoisted.holdSubmits = true;
    hoisted.failSubmits = true;
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const answering = phone.answer({ kind: "direction", direction: "up" });
    await flush();
    hoisted.server!.write(SESSION_ID, "running", cAwaiting(1, NEXT_ID));
    hoisted.nudges[0]!();
    await flush();
    expect(phone.getSnapshot().presentationId).toBe(NEXT_ID);

    await failEverySubmitAttempt();
    await answering;
    await flush();
    const snap = phone.getSnapshot();
    expect(snap.phase).toBe("choosing");
    expect(snap.presentationId).toBe(NEXT_ID);
    expect(snap.choiceLocked).toBe(false);
    expect(snap.errorMessage).toBeNull();
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it("M1 a submit that fails on the same C still shows send_failed", async () => {
    const phone = await phoneOnFirstChoices(cAwaiting(0, FIRST_ID));
    hoisted.holdSubmits = true;
    hoisted.failSubmits = true;
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const answering = phone.answer({ kind: "direction", direction: "up" });
    await failEverySubmitAttempt();
    await answering;
    await flush();
    const snap = phone.getSnapshot();
    expect(snap.phase).toBe("send_failed");
    expect(snap.presentationId).toBe(FIRST_ID);
    expect(snap.choiceLocked).toBe(false);
    expect(snap.errorMessage).toBe(
      "Couldn’t send your answer. Check your connection and tap to try again.",
    );
    errorSpy.mockRestore();
  });

  it("M1 a responded write that fails while the same C is still on the phone shows send_failed", async () => {
    const phone = await phoneOnFirstChoices(cAwaiting(0, FIRST_ID));
    hoisted.holdSubmits = true;
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const answering = phone.answer({ kind: "direction", direction: "up" });
    await flush();
    // The display moves on, but the phone has not heard yet: its screen is still on the first C.
    hoisted.server!.write(SESSION_ID, "running", cAwaiting(1, NEXT_ID));
    hoisted.holdSubmits = false;
    releaseHeldSubmits();
    await answering;
    await flush();
    const snap = phone.getSnapshot();
    expect(snap.phase).toBe("send_failed");
    expect(snap.presentationId).toBe(FIRST_ID);
    expect(snap.errorMessage).toBe("Something went wrong sending your answer. Tap to try again.");
    errorSpy.mockRestore();
  });
});

describe("U7: crowded runs tell the patient to ignore the bars", () => {
  it("U7 the controller reads crowding from the run: crowded shows the line on the answer pad and the greyed pad", async () => {
    const phone = await phoneOnFirstChoices(
      landoltAwaitingResponseState({ trialIndex: 0, presentationId: FIRST_ID, practice: true, run: CROWDED_C_RUN }),
    );
    const snap = phone.getSnapshot();
    expect(snap.crowded).toBe(true);
    const choosing = await renderPhone(snap);
    expect(choosing).toContain("Ignore the bars around the C.");
    // Straight under the prompt, above the buttons.
    expect(choosing.indexOf("Practice: which way is the gap?")).toBeLessThan(
      choosing.indexOf("Ignore the bars around the C."),
    );
    expect(choosing.indexOf("Ignore the bars around the C.")).toBeLessThan(choosing.indexOf("<button"));

    const waiting = await renderPhone({ ...snap, phase: "sent", lastSentLabel: "Up" });
    expect(waiting).toContain("Ignore the bars around the C.");
    // The greyed pad keeps the same markup above the buttons, so nothing moves.
    expect(waiting.slice(0, waiting.indexOf("<button"))).toBe(choosing.slice(0, choosing.indexOf("<button")));
  });

  it("U7 an isolated run, and a run saved before the C type existed, show no line", async () => {
    const phone = await phoneOnFirstChoices(cAwaiting(0, FIRST_ID));
    expect(phone.getSnapshot().crowded).toBe(false);
    expect(await renderPhone(phone.getSnapshot())).not.toContain("Ignore the bars");
    const isolated = await renderPhone({ ...phone.getSnapshot(), crowded: false, phase: "sent" });
    expect(isolated).not.toContain("Ignore the bars");
  });

  it("U7 letters never show the line", async () => {
    const phone = await phoneOnFirstChoices(lettersAwaiting(0, FIRST_ID, FIRST_CHOICES));
    expect(phone.getSnapshot().crowded).toBe(false);
    expect(await renderPhone(phone.getSnapshot())).not.toContain("Ignore the bars");
  });
});

describe("U6: the waiting status is announced", () => {
  it("U6 the status lines under the greyed buttons sit in a role=status region", async () => {
    const { getServerSnapshot } = await import("./remoteController");
    const waiting = await renderPhone({
      ...getServerSnapshot(),
      sessionId: SESSION_ID,
      phase: "sent",
      testMode: "landolt",
      everSawTrial: true,
      lastSentLabel: "Up",
    });
    const statusAt = waiting.indexOf('role="status"');
    expect(statusAt).toBeGreaterThan(-1);
    expect(statusAt).toBeLessThan(waiting.indexOf("Answer sent: Up"));
    expect(waiting.lastIndexOf("<button")).toBeLessThan(statusAt);
  });
});
