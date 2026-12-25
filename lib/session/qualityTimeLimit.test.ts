/**
 * Time limits and the retry on the quality chain, through the real store, the
 * real RPC wrappers and the real supabase-js client. Only fetch is fake: a
 * hanging request never settles by itself and ends only through its signal.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Outcome = "ok" | "hang" | "offline" | "refused";
type Sent = { name: string; args: Record<string, unknown>; signal: AbortSignal | null };

const net = vi.hoisted(() => ({
  sent: [] as Sent[],
  outcome: (() => "ok") as (sent: Sent) => Outcome,
}));

const SAVED_ID = "00000000-0000-4000-8000-000000000009";

function reply(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status });
}

vi.mock("@/lib/db/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  const client = createClient("https://db.example", "anon", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch: (url, init) => {
        const sent: Sent = {
          name: String(url).split("/rpc/")[1] ?? "",
          args: JSON.parse(String(init?.body)) as Record<string, unknown>,
          signal: init?.signal ?? null,
        };
        net.sent.push(sent);
        const outcome = net.outcome(sent);
        if (outcome === "hang") {
          return new Promise((_resolve, reject) => {
            sent.signal?.addEventListener("abort", () => reject(sent.signal?.reason as Error));
          });
        }
        if (outcome === "offline") {
          return Promise.reject(new TypeError("Failed to fetch"));
        }
        if (outcome === "refused") {
          return Promise.resolve(reply(400, { code: "23514", message: "check failed" }));
        }
        if (sent.name === "vcp_get_session") {
          return Promise.resolve(
            reply(200, {
              id: sent.args.p_session_id,
              status: "running",
              version: 1,
              current_state: {},
              distance_mm_requested: 3000,
              created_at: "x",
              updated_at: "y",
            }),
          );
        }
        return Promise.resolve(reply(200, sent.name === "vcp_get_answered_trials" ? [] : SAVED_ID));
      },
    },
  });
  return { getSupabaseBrowserClient: () => client };
});

import * as rpc from "@/lib/db/rpc";
import * as store from "./sessionStore";

function qualityWrites(): Sent[] {
  return net.sent.filter((sent) => sent.name === "vcp_upsert_test_quality");
}

function payloads(): unknown[] {
  return qualityWrites().map((sent) => sent.args.p_quality);
}

async function flush(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
  await vi.advanceTimersByTimeAsync(0);
}

beforeEach(async () => {
  vi.useFakeTimers();
  // The real AbortSignal.timeout does not follow the fake clock.
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    const limit = new AbortController();
    setTimeout(() => limit.abort(new DOMException("signal timed out", "TimeoutError")), ms);
    return limit.signal;
  });
  net.sent.length = 0;
  net.outcome = () => "ok";
  store.reset();
  await store.loadSession("s-1");
});

afterEach(async () => {
  // Every write settles before the next test, because the chain outlives a reset.
  await vi.advanceTimersByTimeAsync(120_000);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("time limits", () => {
  it("a stuck quality write comes back as a network failure at 15 s, sent once", async () => {
    net.outcome = () => "hang";
    const settled = vi.fn();
    void rpc.upsertTestQuality({ sessionId: "s-1", eye: "both", quality: {} }).then(settled);
    await vi.advanceTimersByTimeAsync(14_999);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalledWith({
      ok: false,
      error: expect.objectContaining({ kind: "network", httpStatus: 0 }),
    });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(qualityWrites()).toHaveLength(1);
  });

  it("a stuck answer-times read comes back as a network failure at 10 s, sent once", async () => {
    net.outcome = () => "hang";
    net.sent.length = 0;
    const settled = vi.fn();
    void rpc.getAnsweredLatencies("s-1").then(settled);
    await vi.advanceTimersByTimeAsync(9_999);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalledWith({
      ok: false,
      error: expect.objectContaining({ kind: "network", httpStatus: 0 }),
    });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(net.sent).toHaveLength(1);
  });

  const S = { sessionId: "s-1" };
  const ANSWER = {
    ...S,
    presentationId: "p",
    clientRequestId: "c",
    respondedAtIso: "t",
    latencyMs: 1,
  };
  /** One entry for each function rpc.ts exports that makes a call. */
  const CALLS: Record<string, () => Promise<unknown>> = {
    getSession: () => rpc.getSession("s-1"),
    getAnsweredTrials: () => rpc.getAnsweredTrials("s-1"),
    getAnsweredLatencies: () => rpc.getAnsweredLatencies("s-1"),
    createSession: () => rpc.createSession({ distanceMmRequested: 3000, clientBuild: null }),
    pairSession: () => rpc.pairSession({ ...S, expectedVersion: 1 }),
    setSessionState: () =>
      rpc.setSessionState({ ...S, expectedVersion: 1, status: "running", currentState: {} }),
    attachCalibration: () =>
      rpc.attachCalibration({
        ...S,
        calibration: {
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
        },
      }),
    recordPresentation: () => rpc.recordPresentation({ ...S, presentation: {} as never }),
    recordRendered: () =>
      rpc.recordRendered({
        ...S,
        presentationId: "p",
        actualLetterHeightDevicePx: 1,
        actualStrokeWidthDevicePx: null,
        renderedAtIso: "t",
      }),
    submitResponse: () => rpc.submitResponse({ ...ANSWER, choice: { kind: "not_sure" } }),
    submitDirectionResponse: () =>
      rpc.submitDirectionResponse({ ...ANSWER, choice: { kind: "direction_not_sure" } }),
    appendEvent: () => rpc.appendEvent({ ...S, type: "t", payload: {} }),
    upsertTestQuality: () => rpc.upsertTestQuality({ ...S, eye: "both", quality: {} }),
    setTestMode: () => rpc.setTestMode({ ...S, testMode: "landolt" }),
  };

  it("every call carries a time limit", async () => {
    // directionResponseArgs only builds arguments. A new export must be added to CALLS.
    expect(Object.keys(rpc).filter((name) => name !== "directionResponseArgs").sort()).toEqual(
      Object.keys(CALLS).sort(),
    );
    net.outcome = () => "hang";
    for (const [name, call] of Object.entries(CALLS)) {
      net.sent.length = 0;
      const limitMs = name === "getAnsweredLatencies" ? 10_000 : 15_000;
      const settled = vi.fn();
      void call().then(settled);
      await vi.advanceTimersByTimeAsync(limitMs - 1);
      expect(settled, name).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(settled, name).toHaveBeenCalledWith({
        ok: false,
        error: expect.objectContaining({ kind: "network" }),
      });
      expect(net.sent, name).toHaveLength(1);
    }
  });
});

describe("a stuck write and the writes after it", () => {
  it("session two's quality write is sent once session one's stuck write reaches its limit", async () => {
    net.outcome = (sent) =>
      sent.name === "vcp_upsert_test_quality" && sent.args.p_session_id === "s-1" ? "hang" : "ok";
    const one = store.upsertTestQuality({ n: 1 });
    await flush();
    store.reset();
    await store.loadSession("s-2");
    const two = store.upsertTestQuality({ n: 2 });
    await vi.advanceTimersByTimeAsync(14_999);
    expect(qualityWrites().map((sent) => sent.args.p_session_id)).toEqual(["s-1"]);
    await vi.advanceTimersByTimeAsync(1);
    await flush();
    expect(qualityWrites().map((sent) => sent.args.p_session_id)).toEqual(["s-1", "s-2"]);
    expect((await one).ok).toBe(false);
    expect(await two).toEqual({ ok: true, data: SAVED_ID });
  });

  it("the second attempt goes before the next write in the chain", async () => {
    net.outcome = () => (qualityWrites().length === 1 ? "hang" : "ok");
    const first = store.upsertTestQuality({ n: 1 }, "both", { retryOnceOnNetworkFailure: true });
    const second = store.upsertTestQuality({ n: 2 });
    await vi.advanceTimersByTimeAsync(15_000);
    await flush();
    expect(payloads()).toEqual([{ n: 1 }, { n: 1 }, { n: 2 }]);
    expect((await first).ok).toBe(true);
    expect((await second).ok).toBe(true);
  });

  it("the payload is built once and both attempts send it", async () => {
    net.outcome = (sent) => (sent.name === "vcp_upsert_test_quality" ? "offline" : "ok");
    let built = 0;
    const result = await store.upsertTestQualityForEye(
      "left",
      async () => {
        built += 1;
        return { built };
      },
      { retryOnceOnNetworkFailure: true },
    );
    expect(result.ok).toBe(false);
    expect(payloads()).toEqual([{ built: 1 }, { built: 1 }]);
    expect(qualityWrites().map((sent) => sent.args.p_eye)).toEqual(["left", "left"]);
  });

  it("is off by default, and a refusal is never sent again", async () => {
    net.outcome = (sent) => (sent.name === "vcp_upsert_test_quality" ? "offline" : "ok");
    expect((await store.upsertTestQuality({ n: 1 })).ok).toBe(false);
    expect(payloads()).toEqual([{ n: 1 }]);
    net.outcome = (sent) => (sent.name === "vcp_upsert_test_quality" ? "refused" : "ok");
    const refused = await store.upsertTestQuality({ n: 2 }, "both", { retryOnceOnNetworkFailure: true });
    expect(refused).toMatchObject({ ok: false, error: { kind: "check-violation" } });
    expect(payloads()).toEqual([{ n: 1 }, { n: 2 }]);
  });
});
