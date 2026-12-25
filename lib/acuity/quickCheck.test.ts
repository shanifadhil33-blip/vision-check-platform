import { describe, expect, it } from "vitest";
import { startLandoltPlan } from "./landoltRun";
import {
  QUICK_FINEST_STEP_INDEX,
  recordCTrial,
  startCStaircase,
  type CFloorStepIndex,
  type CResult,
} from "./landoltStaircase";
import { landoltLabelForStep } from "./landoltLabel";
import {
  msgCScreenCannotShow,
  QUICK_DO_NOT_GUESS,
  QUICK_GAP_INSTRUCTION,
  QUICK_GAP_QUESTION,
  QUICK_PAGE_TITLE,
} from "./landoltWording";
import { quickResultSentence } from "./quickResultWording";

const range = (finest: number): number[] =>
  Array.from({ length: 10 - finest + 1 }, (_, index) => finest + index);

/** Answers every C correctly and lists the sizes offered, one entry per attempt at a size. */
function allCorrect(
  stepIndices: number[],
  floorStepIndex?: CFloorStepIndex,
): { sizes: number[]; result: CResult } {
  const started = startCStaircase(stepIndices, floorStepIndex);
  if (started.status !== "running") {
    throw new Error("cannot start");
  }
  let state: ReturnType<typeof recordCTrial> = started;
  const sizes: number[] = [];
  let answersAtSize = 0;
  while (state.status === "running") {
    if (answersAtSize === 0) {
      sizes.push(state.currentStepIndex);
    }
    state = recordCTrial(state, "correct");
    answersAtSize = (answersAtSize + 1) % 4;
  }
  return { sizes, result: state.result };
}

describe("quick check staircase, every answer correct", () => {
  it("offers 3, 2, 1, 0, -1, -1 and ends test-floor at 6/5", () => {
    const run = allCorrect(range(-1), QUICK_FINEST_STEP_INDEX);
    expect(run.sizes).toEqual([3, 2, 1, 0, -1, -1]);
    expect(run.result).toEqual({ kind: "test-floor", stepIndex: -1 });
    expect(landoltLabelForStep(-1)).toBe("6/5");
  });

  it("the staff range still ends test-floor at -3", () => {
    const run = allCorrect(range(-3));
    expect(run.sizes).toEqual([3, 2, 1, 0, -1, -2, -3, -3]);
    expect(run.result).toEqual({ kind: "test-floor", stepIndex: -3 });
  });

  it("a quick range that stops at 0 is screen-limited at 0", () => {
    const run = allCorrect(range(0), QUICK_FINEST_STEP_INDEX);
    expect(run.sizes).toEqual([3, 2, 1, 0, 0]);
    expect(run.result).toEqual({ kind: "screen-limited", stepIndex: 0 });
  });

  it("a staff range that stops at -1 is still screen-limited, not test-floor", () => {
    expect(allCorrect(range(-1)).result).toEqual({ kind: "screen-limited", stepIndex: -1 });
  });

  it("a quick run cannot start with a size finer than -1", () => {
    expect(startCStaircase(range(-2), QUICK_FINEST_STEP_INDEX)).toEqual({ status: "cannot-start" });
    expect(startLandoltPlan(range(-2), () => 0, QUICK_FINEST_STEP_INDEX)).toBeNull();
  });

  it("the floor is held for a quick run only; a staff state has no such key", () => {
    expect(startLandoltPlan(range(-1), () => 0, QUICK_FINEST_STEP_INDEX)!.staircase).toHaveProperty(
      "floorStepIndex",
      -1,
    );
    expect(startLandoltPlan(range(-3), () => 0)!.staircase).not.toHaveProperty("floorStepIndex");
  });
});

const WORN = {
  glasses: "wearing your glasses",
  contacts: "wearing your contact lenses",
  none: "without glasses or contact lenses",
} as const;
const CHOICES = ["glasses", "contacts", "none"] as const;

describe("quickResultSentence", () => {
  it.each(CHOICES)("test-floor, %s", (choice) => {
    expect(quickResultSentence({ kind: "test-floor", stepIndex: -1 }, choice)).toBe(
      `Your estimated distance vision with both eyes together, ${WORN[choice]}, is 6/5 or better. This is a good level of distance vision. Continue your regular eye examinations.`,
    );
  });

  it.each(CHOICES)("measured at 0 is the good-level sentence, %s", (choice) => {
    expect(quickResultSentence({ kind: "measured", stepIndex: 0 }, choice)).toBe(
      `Your estimated distance vision with both eyes together, ${WORN[choice]}, is approximately 6/6. This is a good level of distance vision. Continue your regular eye examinations.`,
    );
  });

  it.each(CHOICES)("measured at 1 is the first size that recommends an examination, %s", (choice) => {
    expect(quickResultSentence({ kind: "measured", stepIndex: 1 }, choice)).toBe(
      `Your estimated distance vision with both eyes together, ${WORN[choice]}, is approximately 6/7.5. You could not see the gap in the smaller Cs needed for a 6/6 result. We recommend an eye examination to check your vision and prescription.`,
    );
  });

  it.each(CHOICES)("measured at 3, %s", (choice) => {
    expect(quickResultSentence({ kind: "measured", stepIndex: 3 }, choice)).toBe(
      `Your estimated distance vision with both eyes together, ${WORN[choice]}, is approximately 6/12. You could not see the gap in the smaller Cs needed for a 6/6 result. We recommend an eye examination to check your vision and prescription.`,
    );
  });

  it("screen-limited", () => {
    expect(quickResultSentence({ kind: "screen-limited", stepIndex: 0 }, "none")).toBe(
      "6/6 or better. You reached the smallest Cs this screen can display reliably, so we could not measure whether your vision is finer than this. Continue your regular eye examinations.",
    );
  });

  it("not-measurable", () => {
    expect(quickResultSentence({ kind: "not-measurable", coarsestStepIndex: 10 }, "none")).toBe(
      "We could not obtain a result because you could not identify the gap in the largest C at the test distance. Check your setup and try again. If you still cannot see it, arrange an eye examination promptly.",
    );
  });

  it("inconsistent", () => {
    expect(quickResultSentence({ kind: "inconsistent" }, "none")).toBe(
      "We could not confirm a result because your answers varied too much to give a reliable estimate. Check the lighting, screen size and distance before trying again. If this continues, arrange an eye examination.",
    );
  });

  it("refuses to name a size finer than 6/5", () => {
    expect(() => quickResultSentence({ kind: "measured", stepIndex: -2 }, "none")).toThrow();
    expect(() => quickResultSentence({ kind: "screen-limited", stepIndex: -2 }, "none")).toThrow();
  });
});

describe("quick check instructions", () => {
  it("are the client's exact words", () => {
    expect(QUICK_PAGE_TITLE).toBe("Quick Vision Check");
    expect(QUICK_GAP_QUESTION).toBe("Which way is the gap facing?");
    expect(QUICK_GAP_INSTRUCTION).toBe(
      "Select the direction of the opening in the circle. Ignore the bars surrounding it.",
    );
    expect(QUICK_DO_NOT_GUESS).toBe(
      "Please don't guess. If you're unsure, select \u2018Not sure\u2019.",
    );
  });

  it("a screen that cannot show the C gives the customer message, with no C type in it", () => {
    expect(msgCScreenCannotShow(3000, "crowded", "quick")).toBe(
      "This screen can't show the test at 3 metres. Make the browser window full size, then press Start again. If it's already full size, use a larger screen.",
    );
  });

  it("the staff message keeps the Isolated C option", () => {
    expect(msgCScreenCannotShow(3000, "crowded")).toMatch(/ Or choose Isolated C, which needs less room\.$/);
  });
});
