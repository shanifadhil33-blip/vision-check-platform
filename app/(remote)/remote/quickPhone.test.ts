import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({
  server: null as null | import("@/lib/session/fakeServer.testkit").FakeServer,
  nudges: [] as (() => void)[],
}));

vi.mock("@/lib/db/client", () => ({
  getSupabaseBrowserClient: () => ({
    rpc: (name: string, args: Record<string, unknown>) => hoisted.server!.rpc(name, args),
  }),
}));

vi.mock("@/lib/session/channel", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  joinSessionChannel: (_sessionId: string, onNudge: () => void) => {
    hoisted.nudges.push(onNudge);
    return { sendNudge: async () => true, leave: () => undefined };
  },
}));

import { createFakeServer, installBrowserGlobals } from "@/lib/session/fakeServer.testkit";
import {
  landoltAwaitingResponseState,
  parseAnyLoopState,
  readyState,
  type LandoltRunContext,
} from "@/lib/session/loopState";
import { RemoteScreen } from "./RemoteClient";
import { getServerSnapshot, type RemoteSnapshot } from "./remoteController";
import { phoneJourney } from "./remoteView";

/** Staff phone markup is pinned separately, in landolt/staffUnchanged.test.ts. */

const SESSION_ID = "0d7c3f9e-1b2a-4c3d-8e4f-5a6b7c8d9e0f";

function render(patch: Partial<RemoteSnapshot>): string {
  return renderToStaticMarkup(
    createElement(RemoteScreen, {
      sessionId: SESSION_ID,
      snap: {
        ...getServerSnapshot(),
        sessionId: SESSION_ID,
        testMode: "landolt",
        presentationId: "p-1",
        crowded: true,
        ...patch,
      },
    }),
  ).replaceAll("&#x27;", "'");
}

const INSTRUCTIONS =
  'font-bold text-neutral-100">Which way is the gap facing?</p>' +
  "<p>Select the direction of the opening in the circle. Ignore the bars surrounding it.</p>" +
  '<p class="font-bold text-neutral-100">Please don\'t guess. If you\'re unsure, select ‘Not sure’.</p>';

const STATES: Record<string, Partial<RemoteSnapshot>> = {
  practice: { phase: "choosing", practice: true },
  scored: { phase: "choosing" },
  waiting: { phase: "waiting", everSawTrial: true, lastSentLabel: "Up" },
};

describe("quick check phone answer screen", () => {
  it.each(Object.keys(STATES))("shows the client's three lines and all five answers: %s", (name) => {
    const markup = render({ ...STATES[name], journey: "quick" });
    expect(markup).toContain(INSTRUCTIONS);
    expect(markup).not.toContain("Which way is the gap?");
    expect(markup).not.toContain("Ignore the bars around the C.");
    for (const label of ["↑ Up", "← Left", "→ Right", "↓ Down", "Not sure"]) {
      expect(markup).toContain(`>${label}</button>`);
    }
  });

  it("the Practice label is on practice only", () => {
    expect(render({ ...STATES.practice, journey: "quick" })).toContain(">Practice</p>");
    expect(render({ ...STATES.scored, journey: "quick" })).not.toContain("Practice");
  });
});

const STAFF_RUN: LandoltRunContext = {
  correction: "none",
  stepIndices: [-1, 0, 1, 2, 3],
  finestLimitedBy: "requested-bound",
  coarsestLimitedBy: "requested-bound",
  voidedTrialIndices: [],
  testMode: "landolt",
  eye: "both",
  crowding: "crowded",
};

describe("phoneJourney", () => {
  const state = (forRun: LandoltRunContext) =>
    parseAnyLoopState(
      landoltAwaitingResponseState({
        trialIndex: 0,
        presentationId: "p-1",
        practice: true,
        run: forRun,
      }),
    )!;

  it("is quick for a quick run and null for staff", () => {
    expect(phoneJourney(state({ ...STAFF_RUN, journey: "quick" }))).toBe("quick");
    expect(phoneJourney(state(STAFF_RUN))).toBeNull();
  });
});

describe("the phone learns the journey from the saved session", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    hoisted.server = createFakeServer();
    hoisted.nudges.length = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  async function openPhone(status: string, currentState: unknown) {
    installBrowserGlobals(`?session=${SESSION_ID}`, "/remote");
    hoisted.server!.sessions.set(SESSION_ID, {
      id: SESSION_ID,
      status,
      version: 3,
      current_state: currentState,
      distance_mm_requested: 3000,
    });
    const phone = await import("./remoteController");
    await phone.bootstrap(SESSION_ID);
    return phone;
  }

  it("before the first C, and still quick on the next C", async () => {
    const run: LandoltRunContext = { ...STAFF_RUN, journey: "quick" };
    const phone = await openPhone("paired", readyState(run));
    expect(phone.getSnapshot().journey).toBe("quick");
    phone.watchRemote(SESSION_ID);
    hoisted.server!.write(
      SESSION_ID,
      "running",
      landoltAwaitingResponseState({ trialIndex: 0, presentationId: "p-1", practice: true, run }),
    );
    hoisted.nudges[0]!();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(0);
    expect(phone.getSnapshot()).toMatchObject({ phase: "choosing", journey: "quick", practice: true });
  });

  it("a staff session leaves it null", async () => {
    const phone = await openPhone("paired", readyState(STAFF_RUN));
    expect(phone.getSnapshot().journey).toBeNull();
  });
});

describe("button colours", () => {
  const BUTTONS: { button: string; patch: Partial<RemoteSnapshot>; dark: string; today: string }[] = [
    { button: "I’m at my mark", patch: { phase: "go_to_mark" }, dark: "bg-sky-700", today: "bg-sky-600" },
    { button: "Tap to retry", patch: { phase: "send_failed" }, dark: "bg-amber-700", today: "bg-amber-600" },
  ];

  it.each(BUTTONS)("$button is darker for customers only", ({ button, patch, dark, today }) => {
    const quick = render({ ...patch, journey: "quick" });
    expect(quick).toContain(button);
    expect(quick).toContain(` ${dark} `);
    expect(quick).not.toContain(today);
    expect(render({ ...patch, journey: null })).toContain(` ${today} `);
  });

  it("Try again is darker for everyone: before connecting, the phone cannot know whose test it is", () => {
    expect(render({ phase: "error" })).toContain(" bg-sky-700 ");
  });
});
