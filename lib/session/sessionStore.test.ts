import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The store's quality writes, against a fake client whose upsert calls stay
 * pending until the test settles them. Each started call is recorded with the
 * session id and payload it was sent.
 */

type Pending = {
  sessionId: string;
  quality: unknown;
  settle: (outcome: "ok" | "error" | "throw") => void;
};

const started: Pending[] = [];
let sessionIdToLoad = "s-1";

vi.mock("@/lib/db/client", () => ({
  getSupabaseBrowserClient: () => ({
    rpc: (name: string, args: { p_session_id: string; p_quality?: unknown }) => {
      if (name === "vcp_get_session") {
        return Promise.resolve({
          data: {
            id: sessionIdToLoad,
            status: "running",
            version: 1,
            current_state: {},
            distance_mm_requested: 3000,
            created_at: "x",
            updated_at: "y",
          },
          error: null,
          status: 200,
        });
      }
      if (name === "vcp_upsert_test_quality") {
        return new Promise((resolve, reject) => {
          started.push({
            sessionId: args.p_session_id,
            quality: args.p_quality,
            settle: (outcome) => {
              if (outcome === "throw") {
                reject(new Error("network down"));
              } else if (outcome === "error") {
                resolve({ data: null, error: { message: "boom", code: "XX000" }, status: 500 });
              } else {
                resolve({ data: "00000000-0000-4000-8000-000000000009", error: null, status: 200 });
              }
            },
          });
        });
      }
      return Promise.resolve({ data: null, error: null, status: 200 });
    },
  }),
}));

import * as store from "./sessionStore";

/** Lets every queued microtask and promise callback run. */
async function settleQueue(): Promise<void> {
  for (let i = 0; i < 10; i += 1) {
    await Promise.resolve();
  }
}

beforeEach(async () => {
  started.length = 0;
  sessionIdToLoad = "s-1";
  store.reset();
  await store.loadSession("s-1");
});

describe("upsertTestQuality: ordered writes", () => {
  it("three calls reach the RPC in call order, each only after the previous one settles", async () => {
    const first = store.upsertTestQuality({ n: 1 });
    const second = store.upsertTestQuality({ n: 2 });
    const third = store.upsertTestQuality({ n: 3 });
    await settleQueue();
    expect(started.map((call) => call.quality)).toEqual([{ n: 1 }]);

    // The first is the slowest: nothing else starts until it settles, however long it takes.
    await settleQueue();
    expect(started).toHaveLength(1);
    started[0]!.settle("ok");
    await settleQueue();
    expect(started.map((call) => call.quality)).toEqual([{ n: 1 }, { n: 2 }]);

    started[1]!.settle("ok");
    await settleQueue();
    expect(started.map((call) => call.quality)).toEqual([{ n: 1 }, { n: 2 }, { n: 3 }]);
    started[2]!.settle("ok");

    expect((await first).ok).toBe(true);
    expect((await second).ok).toBe(true);
    expect((await third).ok).toBe(true);
  });

  it("a failed middle call does not stop the third, and reports its own failure", async () => {
    const first = store.upsertTestQuality({ n: 1 });
    const second = store.upsertTestQuality({ n: 2 });
    const third = store.upsertTestQuality({ n: 3 });
    await settleQueue();
    started[0]!.settle("ok");
    await settleQueue();
    started[1]!.settle("throw");
    await settleQueue();
    expect(started.map((call) => call.quality)).toEqual([{ n: 1 }, { n: 2 }, { n: 3 }]);
    started[2]!.settle("ok");
    expect((await first).ok).toBe(true);
    expect((await second).ok).toBe(false);
    expect((await third).ok).toBe(true);
  });

  it("an error result in the middle also lets the next call run", async () => {
    const second = store.upsertTestQuality({ n: 2 });
    const third = store.upsertTestQuality({ n: 3 });
    await settleQueue();
    started[0]!.settle("error");
    await settleQueue();
    expect(started).toHaveLength(2);
    started[1]!.settle("ok");
    expect((await second).ok).toBe(false);
    expect((await third).ok).toBe(true);
  });

  it("uses the session current when called, not when it runs", async () => {
    const forFirst = store.upsertTestQuality({ n: 1 });
    const forOld = store.upsertTestQuality({ n: 2 });
    sessionIdToLoad = "s-2";
    await store.loadSession("s-2");
    const forNew = store.upsertTestQuality({ n: 3 });
    await settleQueue();
    started[0]!.settle("ok");
    await settleQueue();
    started[1]!.settle("ok");
    await settleQueue();
    started[2]!.settle("ok");
    await Promise.all([forFirst, forOld, forNew]);
    expect(started.map((call) => call.sessionId)).toEqual(["s-1", "s-1", "s-2"]);
  });

  it("a builder runs when its turn comes; returning null skips the write with no RPC", async () => {
    const order: string[] = [];
    const first = store.upsertTestQuality({ n: 1 });
    const built = store.upsertTestQuality(async (sessionId) => {
      order.push(`built for ${sessionId}`);
      return { n: 2 };
    });
    const skipped = store.upsertTestQuality(async () => {
      order.push("skip");
      return null;
    });
    const last = store.upsertTestQuality({ n: 4 });
    await settleQueue();
    expect(order).toEqual([]);
    started[0]!.settle("ok");
    await settleQueue();
    expect(order).toEqual(["built for s-1"]);
    started[1]!.settle("ok");
    await settleQueue();
    expect(order).toEqual(["built for s-1", "skip"]);
    expect(await skipped).toEqual({ ok: true, data: store.QUALITY_WRITE_SKIPPED });
    started[2]!.settle("ok");
    await Promise.all([first, built, last]);
    expect(started.map((call) => call.quality)).toEqual([{ n: 1 }, { n: 2 }, { n: 4 }]);
  });

  it("the eye-specific write shares the same chain", async () => {
    const letters = store.upsertTestQuality({ n: 1 });
    const landolt = store.upsertTestQualityForEye("left", { n: 2 });
    await settleQueue();
    expect(started).toHaveLength(1);
    started[0]!.settle("ok");
    await settleQueue();
    expect(started).toHaveLength(2);
    started[1]!.settle("ok");
    await Promise.all([letters, landolt]);
  });
});

describe("parseAnsweredLatencies", () => {
  it("reads trial index and latency from letter and Landolt C rows alike", async () => {
    const { parseAnsweredLatencies } = await import("@/lib/db/payloads");
    expect(
      parseAnsweredLatencies([
        { trial_index: 0, latency_ms: 812, response_kind: "letter", response_letter: "H", optotypes: ["D", "H", "K"] },
        { trial_index: 1, latency_ms: null, response_kind: "direction", response_letter: null, optotypes: ["C"] },
      ]),
    ).toEqual([
      { trialIndex: 0, latencyMs: 812 },
      { trialIndex: 1, latencyMs: null },
    ]);
  });

  it("refuses a malformed row rather than guessing", async () => {
    const { parseAnsweredLatencies } = await import("@/lib/db/payloads");
    expect(parseAnsweredLatencies([{ trial_index: -1, latency_ms: 10 }])).toBeNull();
    expect(parseAnsweredLatencies([{ trial_index: 0, latency_ms: 1.5 }])).toBeNull();
    expect(parseAnsweredLatencies({})).toBeNull();
  });
});
