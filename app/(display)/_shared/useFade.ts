/**
 * The fade the movement screens share, on the main screen and on the phone.
 * Opacity only, 200 ms, so nothing on the screen moves; with
 * prefers-reduced-motion: reduce there is no animation at all.
 *
 * Lives under app/(display)/_shared (a private folder, never a route) and is
 * imported by the phone's page too. Every state change happens in an
 * animation-frame or timer callback, never during render or directly in an
 * effect.
 */

import { useEffect, useRef, useState } from "react";

export const FADE_MS = 200;

/** The one transition class: opacity, 200 ms, none with reduced motion. */
export const FADE_CLASS = "transition-opacity duration-200 ease-out motion-reduce:transition-none";

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
}

type FadeState<T> = { shown: T | null; visible: boolean };

export type FadeScheduler = {
  /** Runs fn after the browser has painted the current state (two animation frames). */
  afterPaint: (fn: () => void) => void;
  /** Runs fn after ms; the hook's cleanup cancels both. */
  after: (fn: () => void, ms: number) => void;
};

export type FadeActions = {
  /** Fade the shown value in (true) or out (false). */
  setVisible: (visible: boolean) => void;
  /** Show the newest value at opacity 0, then fade it in. */
  swapIn: () => void;
  /** Remove what is shown, with no fade. */
  clear: () => void;
};

/**
 * One change of key, as steps. Pure apart from the injected scheduler and
 * actions, so the order and the 200 ms wait can be tested without a browser.
 * - key null (the value has gone): fade out, wait 200 ms, clear; with
 *   reduced motion, or nothing visible, clear at once.
 * - a new key while something is visible: fade out, wait 200 ms, swap in.
 * - otherwise, or with reduced motion: swap in.
 */
export function runFade(input: {
  key: string | null;
  visible: boolean;
  reduced: boolean;
  schedule: FadeScheduler;
  actions: FadeActions;
}): void {
  const { schedule, actions } = input;
  if (input.reduced || !input.visible) {
    schedule.afterPaint(input.key === null ? actions.clear : actions.swapIn);
    return;
  }
  schedule.afterPaint(() => {
    actions.setVisible(false);
    schedule.after(input.key === null ? actions.clear : actions.swapIn, FADE_MS);
  });
}

/**
 * What to show, and whether it is faded in.
 * - A value appearing fades in.
 * - A value with a new key fades the old one out, then the new one in.
 * - A value with the same key shows the latest value at once (no fade).
 * - Null fades the last value out, then shown becomes null.
 * With reduced motion every change is immediate.
 */
export function useFade<T>(value: T | null, keyOf: (value: T) => string): FadeState<T> {
  const key = value === null ? null : keyOf(value);
  const [state, setState] = useState<FadeState<T>>({ shown: value, visible: false });
  const visibleRef = useRef(false);
  const valueRef = useRef(value);

  useEffect(() => {
    valueRef.current = value;
  });

  useEffect(() => {
    const frames: number[] = [];
    const timers: ReturnType<typeof setTimeout>[] = [];
    const schedule: FadeScheduler = {
      // Two frames, so the browser paints the current opacity before it changes.
      afterPaint: (fn) => {
        frames.push(requestAnimationFrame(() => frames.push(requestAnimationFrame(fn))));
      },
      after: (fn, ms) => {
        timers.push(setTimeout(fn, ms));
      },
    };
    const setVisible = (visible: boolean) => {
      visibleRef.current = visible;
      setState((current) => ({ ...current, visible }));
    };
    runFade({
      key,
      visible: visibleRef.current,
      reduced: prefersReducedMotion(),
      schedule,
      actions: {
        setVisible,
        swapIn: () => {
          setState({ shown: valueRef.current, visible: false });
          schedule.afterPaint(() => setVisible(true));
        },
        clear: () => {
          visibleRef.current = false;
          setState({ shown: null, visible: false });
        },
      },
    });
    return () => {
      frames.forEach((frame) => cancelAnimationFrame(frame));
      timers.forEach((timer) => clearTimeout(timer));
    };
  }, [key]);

  const shownKey = state.shown === null ? null : keyOf(state.shown);
  // Same key as what is on screen: show the newest value (its text may have been updated).
  const shown = value !== null && key === shownKey ? value : state.shown;
  return { shown, visible: state.visible };
}
