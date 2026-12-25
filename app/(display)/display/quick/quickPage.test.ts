import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { LandoltSnapshot } from "@/app/(display)/display/landolt/landoltController";
import type { Calibration } from "@/lib/calibration";

/** The customer page at chosen states, with the screen already set up. */

let pageSnapshot: Partial<LandoltSnapshot> = {};
let screenIsSetUp = true;

vi.mock("@/app/(display)/display/landolt/landoltController", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("@/app/(display)/display/landolt/landoltController")>();
  return {
    ...original,
    getServerSnapshot: () => ({ ...original.getServerSnapshot(), ...pageSnapshot }),
  };
});

const CALIBRATION: Calibration = {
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
};

vi.mock("@/app/(display)/display/calibrate/useCalibration", () => ({
  useCalibration: () => ({
    ready: true,
    deviceContext: CALIBRATION,
    outerWidthCssPx: 1280,
    ...(screenIsSetUp
      ? { calibration: CALIBRATION, validity: { ok: true, reason: "" } }
      : { calibration: null, validity: null }),
  }),
}));

import QuickPage, { metadata } from "./page";

function render(patch: Partial<LandoltSnapshot> = {}): string {
  pageSnapshot = patch;
  const markup = renderToStaticMarkup(createElement(QuickPage));
  pageSnapshot = {};
  return markup.replaceAll("&#x27;", "'");
}

const RUNNING = {
  sessionId: "0d7c3f9e-1b2a-4c3d-8e4f-5a6b7c8d9e0f",
  distanceMm: 3000,
  cssPxPerMm: 4,
  devicePixelRatio: 1,
  eye: "both",
  correction: "none",
  crowding: "crowded",
  journey: "quick",
  qrDataUrl: "data:image/png;base64,AA==",
} as const;

const STAFF_TEXT = [
  "Staff",
  "Landolt",
  "comparison",
  "Which eye",
  "Right eye",
  "Left eye",
  "Both eyes together",
  "C type",
  "Isolated",
  "Crowded",
];

function expectNoStaffText(markup: string): void {
  for (const text of STAFF_TEXT) {
    expect(markup.toLowerCase(), text).not.toContain(text.toLowerCase());
  }
}

describe("customer start screen", () => {
  it("shows the wearing question, notices, distance and gap instructions in that order, then Start", () => {
    const markup = render();
    const order = [
      "What will you be wearing during this test?</h1>",
      "If your vision has suddenly worsened",
      "No account or contact details are required.",
      'id="distance-heading"',
      "Which way is the gap facing?</h2>",
      "Select the direction of the opening in the circle. Ignore the bars surrounding it.",
      "Please don't guess. If you're unsure, select ‘Not sure’.",
      ">Start</button>",
    ].map((text) => markup.indexOf(text));
    expect(order.every((position) => position >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(markup.match(/<h1/g)).toHaveLength(1);
    expect(markup.match(/type="radio"/g)).toHaveLength(3);
  });

  it("asks about a different screen directly above Start, with a link to the set-up page", () => {
    const markup = render();
    const line = /<p[^>]*>Using a different screen from last time\? <a[^>]*href="\/display\/calibrate"[^>]*>Set up your screen again<\/a>\.<\/p><button[^>]*>Start<\/button>/;
    expect(markup).toMatch(line);
  });

  it("every blue control with white text is the darker blue", () => {
    const states: Partial<LandoltSnapshot>[] = [
      {},
      { phase: "stopped", stopReason: "calibration" },
      { phase: "stopped", stopReason: "window" },
      { phase: "interrupted" },
      { ...RUNNING, phase: "complete", result: { kind: "test-floor", stepIndex: -1 } },
    ];
    for (const state of states) {
      const markup = render(state);
      expect(markup).toContain("bg-sky-700");
      expect(markup).not.toContain("bg-sky-600");
    }
  });

  it("contains no staff text, no eye question and no C type", () => {
    expectNoStaffText(render());
    expectNoStaffText(render({ phase: "error", errorMessage: "An error." }));
  });

  it("has the title Quick Vision Check and no robots setting", () => {
    expect(metadata).toEqual({ title: "Quick Vision Check" });
  });
});

describe("customer screens after Start", () => {
  it("no state shows staff text", () => {
    const states: Partial<LandoltSnapshot>[] = [
      { ...RUNNING, phase: "creating" },
      { ...RUNNING, phase: "waiting_for_phone" },
      { ...RUNNING, phase: "ready" },
      { ...RUNNING, phase: "countdown", countdownValue: 3 },
      { phase: "stopped", stopReason: "calibration" },
      { phase: "stopped", stopReason: "zoom" },
      { phase: "stopped", stopReason: "window" },
      { phase: "interrupted" },
    ];
    for (const state of states) {
      expectNoStaffText(render(state));
    }
    screenIsSetUp = false;
    expectNoStaffText(render());
    screenIsSetUp = true;
  });

  it("a scored C has nothing on screen but the C: no eye label", () => {
    const markup = render({
      ...RUNNING,
      phase: "presenting",
      currentTrialIndex: 2,
      currentStepIndex: 3,
      currentDirection: "up",
    });
    expect(markup).toContain("<canvas");
    expect(markup).not.toContain("<p");
  });

  it("the result has the sentence, both notices and the button, and no staff details", () => {
    const markup = render({
      ...RUNNING,
      phase: "complete",
      result: { kind: "test-floor", stepIndex: -1 },
      scoredCount: 24,
      sizeRows: [{ stepIndex: 3, size: "6/12", cs: 4, correct: 4, wrong: 0, outcome: "Passed" }],
    });
    expect(markup).toContain("Your result</h1>");
    expect(markup).toContain("is 6/5 or better. This is a good level of distance vision.");
    expect(markup).toContain("Test again with a different option</button>");
    expect(markup).not.toContain("<table");
    expect(markup).not.toContain("Passed");
    expectNoStaffText(markup.replace("with both eyes together", ""));
  });
});
