import { describe, expect, it } from "vitest";
import type { CameraPoint } from "@/lib/movement/vision/geometry";
import type { CameraStartResult, FrameResult, SearchCounts } from "./markerCamera";
import { createPhoneMovement, type PhoneMovementDeps, type PhoneMovementStatusView } from "./phoneMovement";

type CameraCounts = { searchCounts: SearchCounts; frameWidthCameraPx: number | null; frameHeightCameraPx: number | null };

function harness(
  options: { startResults?: CameraStartResult[]; stored?: string; hidden?: boolean; counts?: CameraCounts } = {},
) {
  let nowMs = 0;
  let hidden = options.hidden ?? false;
  const sent: [string, Record<string, unknown>][] = [];
  const views: PhoneMovementStatusView[] = [];
  const storage = new Map<string, string>();
  if (options.stored !== undefined) {
    storage.set("vcp.movementBaseline.v1:s-1", options.stored);
  }
  const results = [...(options.startResults ?? [])];
  let onFrame: ((result: FrameResult) => void) | null = null;
  let visibilityListener: (() => void) | null = null;
  const camera = {
    running: false,
    starts: 0,
    stops: 0,
    start(): Promise<CameraStartResult> {
      this.starts += 1;
      const result = results.shift() ?? { ok: true, widthCameraPx: 3840, heightCameraPx: 2160 };
      this.running = result.ok;
      return Promise.resolve(result);
    },
    stop() {
      this.stops += 1;
      this.running = false;
    },
    dispose() {
      this.running = false;
    },
  };
  const deps: PhoneMovementDeps = {
    nowMs: () => nowMs,
    nowEpochMs: () => Date.UTC(2026, 10, 11) + nowMs,
    setInterval: () => 0,
    clearInterval: () => undefined,
    createCamera: (callback) => {
      onFrame = callback;
      // Only a camera given counts reports them, as MarkerCamera does; the plain fake has none.
      return options.counts === undefined ? camera : Object.assign(camera, options.counts);
    },
    joinChannel: () => ({
      sendNudge: async () => true,
      sendBroadcast: async (event, payload) => {
        sent.push([event, payload]);
        return true;
      },
      leave: () => undefined,
    }),
    storage: () => ({
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, value);
      },
      removeItem: (key: string) => {
        storage.delete(key);
      },
    }),
    addVisibilityListener: (listener) => {
      visibilityListener = listener;
      return () => undefined;
    },
    isHidden: () => hidden,
  };
  const phone = createPhoneMovement({ sessionId: "s-1", onView: (view) => views.push(view.status), deps });
  phone.joinChannel("s-1", () => undefined);
  return {
    phone,
    camera,
    sent,
    views,
    storage,
    frame(sizeCameraPx: number | null, cornersCameraPx: readonly CameraPoint[] | null = null) {
      onFrame!({ sizeCameraPx, cornersCameraPx, atMs: nowMs, atEpochMs: Date.UTC(2026, 10, 11) + nowMs });
    },
    advance(ms: number) {
      nowMs += ms;
      phone.tick();
    },
    framesFor(ms: number, sizeCameraPx: number | null, everyMs = 50) {
      for (let elapsed = 0; elapsed < ms; elapsed += everyMs) {
        nowMs += everyMs;
        this.frame(sizeCameraPx);
      }
      phone.tick();
    },
    setHidden(value: boolean) {
      hidden = value;
      visibilityListener!();
    },
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("phone movement: the tap", () => {
  it("starts the camera inside the tap, before anything is awaited", () => {
    const h = harness();
    h.phone.tapAtMark();
    expect(h.camera.starts).toBe(1);
  });

  it("baseline = median of the first 30 sizes, sent once, then distances at most every 250 ms", async () => {
    const h = harness();
    h.phone.tapAtMark();
    await flush();
    const sizes = Array.from({ length: 30 }, (_, i) => 90 + (i % 3));
    for (const size of sizes) {
      h.framesFor(50, size);
    }
    expect(h.sent.filter(([event]) => event === "distance_baseline")).toEqual([
      ["distance_baseline", { baselinePx: 91, frames: 30 }],
    ]);
    // The frame that completes the baseline (size 92) is sent at once; then 20 frames 50 ms
    // apart at size 91 / 1.05 give only one send per 250 ms, ratio 1.05.
    h.framesFor(1000, 91 / 1.05);
    const distances = h.sent.filter(([event]) => event === "distance").map(([, payload]) => payload);
    expect(distances.length).toBe(5);
    expect(distances[0]!.ratio as number).toBeCloseTo(91 / 92, 10);
    for (const payload of distances.slice(1)) {
      expect(payload.ratio as number).toBeCloseTo(1.05, 10);
    }
    expect(distances.map((payload) => payload.seq)).toEqual(
      [0, 1, 2, 3, 4].map((i) => (distances[0]!.seq as number) + i),
    );
    expect(JSON.parse(h.storage.get("vcp.movementBaseline.v1:s-1")!)).toEqual({
      baselinePx: 91,
      frames: 30,
      widthCameraPx: 3840,
      heightCameraPx: 2160,
    });
  });

  it("status: lost after 2000 ms without the marker; go back beyond 25 percent", async () => {
    const h = harness();
    h.phone.tapAtMark();
    await flush();
    h.framesFor(1500, 91);
    h.framesFor(500, 91 / 1.3);
    expect(h.phone.view().status).toBe("go-back");
    h.framesFor(2000, null);
    expect(h.phone.view().status).toBe("lost");
    // A frame without the marker after the baseline is still sent, as not found.
    expect(h.sent.at(-1)![1]).toMatchObject({ found: false, ratio: null, sizePx: null });
  });
});

describe("phone movement: giving up", () => {
  it("camera refused: sends distance_unavailable and shows the unavailable line", async () => {
    const h = harness({ startResults: [{ ok: false, reason: "camera_refused" }] });
    h.phone.tapAtMark();
    await flush();
    expect(h.sent).toEqual([["distance_unavailable", { reason: "camera_refused" }]]);
    expect(h.phone.view().status).toBe("unavailable");
    // Sent again every 5 s in case a broadcast was lost.
    h.advance(5000);
    expect(h.sent).toHaveLength(2);
  });

  it("no marker within 10 s of the tap: unavailable no_marker, camera stopped", async () => {
    const h = harness();
    h.phone.tapAtMark();
    await flush();
    h.advance(9999);
    expect(h.sent).toEqual([]);
    h.advance(1);
    expect(h.sent).toEqual([["distance_unavailable", { reason: "no_marker" }]]);
    expect(h.camera.running).toBe(false);
  });

  const COUNTS: CameraCounts = {
    searchCounts: { half: 26, full: 17, roughFound: 0, refined: 0, cropAttempts: 0, cropFound: 0, refineFailed: 0 },
    frameWidthCameraPx: 2160,
    frameHeightCameraPx: 3840,
  };
  const DIAG = {
    frame_w: 2160,
    frame_h: 3840,
    half_searches: 26,
    full_searches: 17,
    rough_found: 0,
    refined: 0,
    crop_attempts: 0,
    crop_found: 0,
    refine_failed: 0,
  };

  it("no marker after 10 s sends diag with the camera's counts, and resends the same diag", async () => {
    const h = harness({ counts: COUNTS });
    h.phone.tapAtMark();
    await flush();
    h.advance(10000);
    expect(h.sent).toEqual([["distance_unavailable", { reason: "no_marker", diag: DIAG }]]);
    h.advance(5000);
    expect(h.sent.length).toBeGreaterThan(1);
    for (const message of h.sent) {
      expect(message).toEqual(["distance_unavailable", { reason: "no_marker", diag: DIAG }]);
    }
  });

  it("no baseline after 20 s (marker seen, too few refined frames) sends diag too", async () => {
    const h = harness({
      counts: {
        ...COUNTS,
        searchCounts: { half: 40, full: 20, roughFound: 12, refined: 5, cropAttempts: 9, cropFound: 4, refineFailed: 7 },
      },
    });
    h.phone.tapAtMark();
    await flush();
    h.framesFor(250, 91);
    h.framesFor(19750, null);
    expect(h.sent).toEqual([
      [
        "distance_unavailable",
        {
          reason: "no_baseline",
          diag: {
            frame_w: 2160,
            frame_h: 3840,
            half_searches: 40,
            full_searches: 20,
            rough_found: 12,
            refined: 5,
            crop_attempts: 9,
            crop_found: 4,
            refine_failed: 7,
          },
        },
      ],
    ]);
  });

  it("other reasons send no diag, even from a camera with counts", async () => {
    const h = harness({ counts: COUNTS, startResults: [{ ok: false, reason: "camera_refused" }] });
    h.phone.tapAtMark();
    await flush();
    expect(h.sent).toEqual([["distance_unavailable", { reason: "camera_refused" }]]);
  });

  it("before any frame the frame size is sent as 0", async () => {
    const h = harness({ counts: { ...COUNTS, frameWidthCameraPx: null, frameHeightCameraPx: null } });
    h.phone.tapAtMark();
    await flush();
    h.advance(10000);
    expect(h.sent).toEqual([["distance_unavailable", { reason: "no_marker", diag: { ...DIAG, frame_w: 0, frame_h: 0 } }]]);
  });
});

describe("phone movement: hidden page, reload, phase changes", () => {
  it("hidden stops the camera; shown again restarts it; a refused restart shows the button, which restarts it", async () => {
    const h = harness({
      startResults: [
        { ok: true, widthCameraPx: 3840, heightCameraPx: 2160 },
        { ok: false, reason: "camera_refused" },
        { ok: true, widthCameraPx: 3840, heightCameraPx: 2160 },
      ],
    });
    h.phone.tapAtMark();
    await flush();
    h.setHidden(true);
    expect(h.camera.running).toBe(false);
    h.setHidden(false);
    await flush();
    expect(h.camera.starts).toBe(2);
    expect(h.phone.view().status).toBe("needs-restart");
    h.phone.restartFromButton();
    await flush();
    expect(h.camera.starts).toBe(3);
    expect(h.camera.running).toBe(true);
  });

  it("reloaded mid-test with a stored baseline: restarts with it; without one: unavailable baseline_lost", async () => {
    const stored = JSON.stringify({ baselinePx: 91, frames: 30, widthCameraPx: 3840, heightCameraPx: 2160 });
    const withBaseline = harness({ stored });
    withBaseline.phone.phaseChanged("choosing");
    await flush();
    expect(withBaseline.camera.starts).toBe(1);
    withBaseline.framesFor(300, 91);
    expect(withBaseline.sent.find(([event]) => event === "distance")![1]).toMatchObject({ ratio: 1, found: true });

    const without = harness();
    without.phone.phaseChanged("waiting");
    expect(without.sent).toEqual([["distance_unavailable", { reason: "baseline_lost" }]]);
    expect(without.camera.starts).toBe(0);
  });

  it("a stored baseline from another camera resolution is not used", async () => {
    const stored = JSON.stringify({ baselinePx: 91, frames: 30, widthCameraPx: 1920, heightCameraPx: 1080 });
    const h = harness({ stored });
    h.phone.phaseChanged("waiting");
    await flush();
    expect(h.sent).toEqual([["distance_unavailable", { reason: "camera_changed" }]]);
  });

  it("back to the go-to-mark screen stops the camera; the next tap takes a new baseline", async () => {
    const h = harness();
    h.phone.tapAtMark();
    await flush();
    h.phone.phaseChanged("go_to_mark");
    expect(h.camera.running).toBe(false);
    expect(h.phone.view().status).toBe("idle");
  });
});

describe("phone movement: the camera view's feed", () => {
  const CORNERS = [
    { xCameraPx: 1000, yCameraPx: 1800 },
    { xCameraPx: 1047, yCameraPx: 1800 },
    { xCameraPx: 1047, yCameraPx: 1847 },
    { xCameraPx: 1000, yCameraPx: 1847 },
  ];

  it("carries the frame's corners when found and none when not, and tells the view after each frame", async () => {
    const h = harness();
    h.phone.tapAtMark();
    await flush();
    const feed = h.phone.view().feed;
    let updates = 0;
    const unsubscribe = feed.subscribe(() => {
      updates += 1;
    });
    h.frame(47, CORNERS);
    expect(feed.latest().cornersCameraPx).toBe(CORNERS);
    expect(updates).toBe(1);
    h.frame(null, null);
    expect(feed.latest().cornersCameraPx).toBeNull();
    expect(updates).toBe(2);
    unsubscribe();
    h.frame(47, CORNERS);
    expect(updates).toBe(2);
  });

  it("a stopped camera shows no outline, whatever its last frame found", async () => {
    const h = harness();
    h.phone.tapAtMark();
    await flush();
    h.frame(47, CORNERS);
    h.phone.phaseChanged("complete");
    expect(h.camera.running).toBe(false);
    expect(h.phone.view().feed.latest().cornersCameraPx).toBeNull();
  });

  it("the feed is one object for the life of the phone's movement state", async () => {
    const h = harness();
    const before = h.phone.view().feed;
    h.phone.tapAtMark();
    await flush();
    h.advance(3000);
    expect(h.phone.view().feed).toBe(before);
  });
});
