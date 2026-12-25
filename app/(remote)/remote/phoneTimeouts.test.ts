/**
 * The computer and the phone together, each with its own copy of the app,
 * against one in-memory server and the real supabase-js client. An answer the
 * server saved but never confirmed is sent again with the same request id and
 * is scored once.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Args = Record<string, unknown>;

const hoisted = vi.hoisted(() => ({
  server: null as null | import("@/lib/session/fakeServer.testkit").FakeServer,
  nudges: new Set<() => void>(),
  /** True: the server does the work, but its reply never comes back. */
  loseReply: (() => false) as (name: string, args: Args) => boolean,
}));

vi.mock("@/lib/db/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  const client = createClient("https://db.example", "anon", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch: async (url, init) => {
        const name = String(url).split("/rpc/")[1] ?? "";
        const args = JSON.parse(String(init?.body)) as Args;
        const lost = hoisted.loseReply(name, args);
        const { data, error, status } = await hoisted.server!.rpc(name, args);
        if (lost) {
          return new Promise((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => reject(init.signal?.reason as Error));
          });
        }
        return new Response(JSON.stringify(error ?? data), { status });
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
      hoisted.nudges.add(onNudge);
      return {
        sendNudge: async () => {
          for (const nudge of hoisted.nudges) {
            if (nudge !== onNudge) {
              nudge();
            }
          }
          return true;
        },
        leave: () => hoisted.nudges.delete(onNudge),
      };
    },
  };
});

vi.mock("qrcode", () => ({
  default: { toDataURL: async (url: string) => `data:qr,${url}` },
  toDataURL: async (url: string) => `data:qr,${url}`,
}));

import type { Calibration } from "@/lib/calibration";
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

/** Saved answers, one per presentation and request id, as in vcp_submit_direction_response. */
let saved: Map<string, { id: string; args: Args }>;

function serverWithAnswers(): import("@/lib/session/fakeServer.testkit").FakeServer {
  const server = createFakeServer();
  const base = server.rpc;
  server.rpc = async (name, args) => {
    if (name === "vcp_set_test_mode") {
      server.calls.push([name, args]);
      return { data: args.p_test_mode, error: null, status: 200 };
    }
    if (name === "vcp_submit_direction_response") {
      server.calls.push([name, args]);
      const key = `${String(args.p_presentation_id)} ${String(args.p_client_request_id)}`;
      const duplicate = saved.has(key);
      if (!duplicate) {
        saved.set(key, { id: `answer-${String(saved.size)}`, args });
      }
      const row = saved.get(key)!;
      return {
        data: {
          id: row.id,
          response_kind: row.args.p_response_kind,
          response_direction: row.args.p_response_direction,
          duplicate,
        },
        error: null,
        status: 200,
      };
    }
    return base(name, args);
  };
  return server;
}

async function flush(): Promise<void> {
  for (let i = 0; i < 12; i += 1) {
    await vi.advanceTimersByTimeAsync(0);
  }
}

type Display = typeof import("@/app/(display)/display/landolt/landoltController");
type Phone = typeof import("./remoteController");

let display: Display;
let phone: Phone;

function measureC(): void {
  const snap = display.getSnapshot();
  expect(snap.phase).toBe("presenting");
  display.handleCanvasMeasured({
    drawnTrialIndex: snap.currentTrialIndex!,
    drawnDirection: snap.currentDirection!,
    drawnStepIndex: snap.currentStepIndex!,
    drawnCrowded: true,
    inkBounds: { left: 0, right: 9, top: 0, bottom: 9, widthPx: 9, heightPx: 9 },
    canvasWidthDevicePx: 20,
    canvasHeightDevicePx: 20,
  });
}

/** Puts the C on both screens and taps the right answer. Not awaited: the send may be stuck. */
async function tapCorrect(): Promise<void> {
  measureC();
  await flush();
  expect(phone.getSnapshot().phase).toBe("choosing");
  void phone.answer({ kind: "direction", direction: display.getSnapshot().currentDirection! });
  await flush();
}

beforeEach(async () => {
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
  installBrowserGlobals("", "/display/quick");
  saved = new Map();
  hoisted.server = serverWithAnswers();
  hoisted.nudges.clear();
  hoisted.loseReply = () => false;

  // Two copies of the app: the computer and the phone never share a session store.
  vi.resetModules();
  display = await import("@/app/(display)/display/landolt/landoltController");
  vi.resetModules();
  phone = await import("./remoteController");

  display.setSetupProbe(() => ({
    validityOk: true,
    zoomState: "default",
    viewportWidthCssPx: 1920,
    viewportHeightCssPx: 1080,
  }));
  await display.start(
    { distanceMm: 3000, confirmed: true },
    CALIBRATION,
    1920,
    1080,
    "both",
    "glasses",
    "crowded",
    "quick",
  );
  const sessionId = display.getSnapshot().sessionId!;
  display.watchSession(sessionId);
  await phone.bootstrap(sessionId);
  phone.watchRemote(sessionId);
  await flush();
  await phone.confirmPosition();
  await flush();
  await vi.advanceTimersByTimeAsync(3000);
  await flush();
  // Two practice Cs, so the next answer is scored.
  await tapCorrect();
  await tapCorrect();
  expect(display.getSnapshot()).toMatchObject({ phase: "presenting", scoredCount: 0 });
  saved.clear();
});

afterEach(() => {
  phone.disposeRemote();
  display.dispose();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function submitCalls(): Args[] {
  return hoisted.server!.calls
    .filter(([name]) => name === "vcp_submit_direction_response")
    .map(([, args]) => args as Args)
    .slice(2);
}

describe("an answer the server saved but never confirmed", () => {
  it("is sent again with the same request id and counts once", async () => {
    let lost = 0;
    hoisted.loseReply = (name) => name === "vcp_submit_direction_response" && (lost += 1) === 1;
    await tapCorrect();
    expect(submitCalls()).toHaveLength(1);
    expect(display.getSnapshot().scoredCount).toBe(0);
    await vi.advanceTimersByTimeAsync(16_000);
    await flush();
    expect(submitCalls()).toHaveLength(2);
    expect(submitCalls()[1]).toEqual(submitCalls()[0]);
    expect(saved.size).toBe(1);
    expect(display.getSnapshot()).toMatchObject({ phase: "presenting", scoredCount: 1 });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(display.getSnapshot().scoredCount).toBe(1);
  });

  it("three tries lost: the phone offers a retry, which sends the same answer and counts once", async () => {
    hoisted.loseReply = (name) => name === "vcp_submit_direction_response";
    await tapCorrect();
    await vi.advanceTimersByTimeAsync(60_000);
    await flush();
    expect(phone.getSnapshot()).toMatchObject({
      phase: "send_failed",
      errorMessage: "Couldn’t send your answer. Check your connection and tap to try again.",
    });
    expect(display.getSnapshot()).toMatchObject({ phase: "awaiting_response", scoredCount: 0 });
    hoisted.loseReply = () => false;
    void phone.retryFailed();
    await flush();
    expect(new Set(submitCalls().map((args) => args.p_client_request_id)).size).toBe(1);
    expect(submitCalls()).toHaveLength(4);
    expect(saved.size).toBe(1);
    expect(display.getSnapshot()).toMatchObject({ phase: "presenting", scoredCount: 1 });
  });

  it("the phone's answered state saved without a reply: scored once, and the phone moves on", async () => {
    let lost = 0;
    hoisted.loseReply = (name, args) =>
      name === "vcp_set_session_state" &&
      (args.p_current_state as Args).phase === "responded" &&
      (lost += 1) === 1;
    await tapCorrect();
    await vi.advanceTimersByTimeAsync(3_000);
    await flush();
    expect(display.getSnapshot()).toMatchObject({ phase: "presenting", scoredCount: 1 });
    measureC();
    await vi.advanceTimersByTimeAsync(20_000);
    await flush();
    expect(phone.getSnapshot()).toMatchObject({ phase: "choosing", choiceLocked: false });
    expect(saved.size).toBe(1);
    expect(display.getSnapshot()).toMatchObject({ phase: "awaiting_response", scoredCount: 1 });
  });
});
