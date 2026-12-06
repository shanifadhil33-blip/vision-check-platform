/**
 * The result screen never waits for the final quality write. Runs a whole
 * letter test through the real controller, session store and RPC wrappers
 * against the in-memory server, with the final vcp_upsert_test_quality call
 * (the one carrying stop_reason null) left pending forever.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({
  server: null as null | import("@/lib/session/fakeServer.testkit").FakeServer,
  nudges: [] as (() => void)[],
  finalWriteCalls: 0,
}));

function isFinalQualityWrite(name: string, args: Record<string, unknown>): boolean {
  if (name !== "vcp_upsert_test_quality") {
    return false;
  }
  const quality = args.p_quality as Record<string, unknown> | null;
  return quality !== null && "stop_reason" in quality && quality.stop_reason === null;
}

vi.mock("@/lib/db/client", () => ({
  getSupabaseBrowserClient: () => ({
    rpc: (name: string, args: Record<string, unknown>) => {
      if (isFinalQualityWrite(name, args)) {
        hoisted.finalWriteCalls += 1;
        // Never settles: a write that hangs on the network.
        return new Promise(() => undefined);
      }
      return hoisted.server!.rpc(name, args);
    },
  }),
}));

vi.mock("@/lib/session/channel", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    joinSessionChannel: (_sessionId: string, onNudge: () => void) => {
      hoisted.nudges.push(onNudge);
      return {
        sendNudge: async () => true,
        leave: () => undefined,
      };
    },
  };
});

vi.mock("qrcode", () => ({
  default: { toDataURL: async (url: string) => `data:qr,${url}` },
  toDataURL: async (url: string) => `data:qr,${url}`,
}));

import { letterHeightMmForLogMar } from "@/lib/acuity/logmar";
import type { Calibration } from "@/lib/calibration";
import { respondedState, type RunContext } from "@/lib/session/loopState";
import {
  createFakeServer,
  installBrowserGlobals,
  seededRandom,
} from "@/lib/session/fakeServer.testkit";

const CALIBRATION: Calibration = {
  cssPxPerMm: 4.176,
  cardWidthCssPx: 357.6,
  devicePixelRatio: 1.5,
  viewportWidthCssPx: 1280,
  viewportHeightCssPx: 585,
  screenWidthCssPx: 1280,
  screenHeightCssPx: 720,
  userAgent: "test",
  createdAtIso: "2026-11-01T11:00:00.000Z",
  method: "card-id1",
  verifications: [],
};

async function flush(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
  await vi.advanceTimersByTimeAsync(0);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-01T12:00:00.000Z"));
  hoisted.server = createFakeServer();
  hoisted.nudges.length = 0;
  hoisted.finalWriteCalls = 0;
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("final quality write: the letter result screen", () => {
  it("reaches the result screen while the final quality write never settles", async () => {
    installBrowserGlobals("", "/display/test");
    vi.spyOn(Math, "random").mockImplementation(seededRandom(20261111));
    const controller = await import("./testController");
    controller.setSetupProbe(() => ({
      validityOk: true,
      zoomState: "default",
      viewportWidthCssPx: 1280,
      viewportHeightCssPx: 585,
    }));
    const server = hoisted.server!;

    await controller.start(
      { distanceMm: 3000, confirmed: true },
      CALIBRATION,
      "flanked-triplet",
      1280,
      585,
      "glasses",
    );
    const sessionId = controller.getSnapshot().sessionId!;
    controller.watchSession(sessionId);

    const row = server.sessions.get(sessionId)!;
    server.write(sessionId, "paired", { ...(row.current_state as object), positionConfirmed: true });
    hoisted.nudges[0]!();
    await flush();
    await vi.advanceTimersByTimeAsync(3000);
    await flush();

    let letters = 0;
    for (let guard = 0; guard < 400 && controller.getSnapshot().phase !== "complete"; guard += 1) {
      const snap = controller.getSnapshot();
      if (snap.phase === "presenting") {
        const heightDevicePx = Math.round(
          letterHeightMmForLogMar(snap.currentStepIndex! / 10, 3000) * 4.176 * 1.5,
        );
        controller.handleCanvasMeasured({
          inkBounds: { left: 0, right: heightDevicePx, top: 0, bottom: heightDevicePx, widthPx: heightDevicePx, heightPx: heightDevicePx },
          strokeScanRowDevicePx: null,
          strokeScanPercentOfInkHeight: null,
          strokeRuns: [],
          strokeWidthDevicePx: snap.currentTarget === "H" ? Math.round(heightDevicePx / 5) : null,
          canvasWidthDevicePx: heightDevicePx * 5,
          canvasHeightDevicePx: heightDevicePx,
        });
        await flush();
        continue;
      }
      if (snap.phase === "awaiting_response") {
        const state = server.sessions.get(sessionId)!.current_state as {
          trialIndex: number;
          presentationId: string;
          run: RunContext | null;
        };
        letters += 1;
        const wrong = letters % 4 === 0;
        server.write(
          sessionId,
          "running",
          respondedState({
            trialIndex: state.trialIndex,
            presentationId: state.presentationId,
            responseId: `r-${letters}`,
            responseKind: wrong ? "not_sure" : "letter",
            responseLetter: wrong ? null : snap.currentTarget,
            run: state.run,
          }),
        );
        hoisted.nudges[0]!();
        await flush();
        continue;
      }
      await vi.advanceTimersByTimeAsync(100);
    }

    const snapshot = controller.getSnapshot();
    controller.dispose();
    // The result screen is up and the final write was sent, and is still pending.
    expect(snapshot.phase).toBe("complete");
    expect(snapshot.result).not.toBeNull();
    expect(hoisted.finalWriteCalls).toBe(1);
    expect(server.sessions.get(sessionId)!.status).toBe("complete");
  });
});
