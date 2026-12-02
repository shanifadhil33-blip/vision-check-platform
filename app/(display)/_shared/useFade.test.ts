import { describe, expect, it } from "vitest";
import { FADE_CLASS, FADE_MS, runFade, type FadeActions, type FadeScheduler } from "./useFade";

/** Records every step; paints and timers run only when flushed, in order. */
function recorder() {
  const steps: string[] = [];
  const queue: (() => void)[] = [];
  const schedule: FadeScheduler = {
    afterPaint: (fn) => {
      steps.push("paint");
      queue.push(fn);
    },
    after: (fn, ms) => {
      steps.push(`wait ${ms}`);
      queue.push(fn);
    },
  };
  const actions: FadeActions = {
    setVisible: (visible) => steps.push(visible ? "fade in" : "fade out"),
    swapIn: () => steps.push("swap in"),
    clear: () => steps.push("clear"),
  };
  return {
    steps,
    schedule,
    actions,
    flush() {
      while (queue.length > 0) {
        queue.shift()!();
      }
    },
  };
}

describe("fade steps", () => {
  it("the fade is 200 ms, opacity only, none under reduced motion", () => {
    expect(FADE_MS).toBe(200);
    expect(FADE_CLASS).toBe("transition-opacity duration-200 ease-out motion-reduce:transition-none");
  });

  it("hold end: the visible hold fades out, 200 ms later it is removed", () => {
    const r = recorder();
    runFade({ key: null, visible: true, reduced: false, schedule: r.schedule, actions: r.actions });
    r.flush();
    expect(r.steps).toEqual(["paint", "fade out", "wait 200", "clear"]);
  });

  it("hold end under reduced motion: removed at once, no fade out and no wait", () => {
    const r = recorder();
    runFade({ key: null, visible: true, reduced: true, schedule: r.schedule, actions: r.actions });
    r.flush();
    expect(r.steps).toEqual(["paint", "clear"]);
  });

  it("a hold appearing fades in", () => {
    const r = recorder();
    runFade({ key: "paused-lost", visible: false, reduced: false, schedule: r.schedule, actions: r.actions });
    r.flush();
    expect(r.steps).toEqual(["paint", "swap in"]);
  });

  it("one hold to another: the old fades out, 200 ms later the new one comes in; at once under reduced motion", () => {
    const r = recorder();
    runFade({ key: "paused-moved", visible: true, reduced: false, schedule: r.schedule, actions: r.actions });
    r.flush();
    expect(r.steps).toEqual(["paint", "fade out", "wait 200", "swap in"]);
    const reduced = recorder();
    runFade({ key: "paused-moved", visible: true, reduced: true, schedule: reduced.schedule, actions: reduced.actions });
    reduced.flush();
    expect(reduced.steps).toEqual(["paint", "swap in"]);
  });
});
