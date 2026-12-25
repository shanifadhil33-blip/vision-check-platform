/**
 * Result wording for the customer quick check (crowded Landolt C, both eyes,
 * stopping at 6/5). Display text only: the size always comes from the step
 * index. customerLabelForStep refuses anything finer than 6/5, so no sentence
 * here can ever name a finer size.
 */

import type { RunContext } from "@/lib/session/loopState";
import type { CResult } from "./landoltStaircase";
import { customerLabelForStep } from "./resultLabel";
import { CORRECTION_PHRASE } from "./resultWording";

export const QUICK_RESULT_HEADING = "Your result";
export const QUICK_TEST_AGAIN = "Test again with a different option";

/** logMAR 0.0, 6/6: this size or finer is a good level of distance vision. */
const GOOD_LEVEL_STEP_INDEX = 0;

const GOOD_LEVEL =
  "This is a good level of distance vision. Continue your regular eye examinations.";

function estimate(correction: RunContext["correction"], level: string): string {
  return `Your estimated distance vision with both eyes together, ${CORRECTION_PHRASE[correction]}, is ${level}.`;
}

export function quickResultSentence(
  result: CResult,
  correction: RunContext["correction"],
): string {
  switch (result.kind) {
    case "test-floor":
      return `${estimate(correction, "6/5 or better")} ${GOOD_LEVEL}`;
    case "measured": {
      const level = `approximately ${customerLabelForStep(result.stepIndex)}`;
      return result.stepIndex <= GOOD_LEVEL_STEP_INDEX
        ? `${estimate(correction, level)} ${GOOD_LEVEL}`
        : `${estimate(correction, level)} You could not see the gap in the smaller Cs needed for a 6/6 result. We recommend an eye examination to check your vision and prescription.`;
    }
    case "screen-limited":
      return `${customerLabelForStep(result.stepIndex)} or better. You reached the smallest Cs this screen can display reliably, so we could not measure whether your vision is finer than this. Continue your regular eye examinations.`;
    case "not-measurable":
      return "We could not obtain a result because you could not identify the gap in the largest C at the test distance. Check your setup and try again. If you still cannot see it, arrange an eye examination promptly.";
    case "inconsistent":
      return "We could not confirm a result because your answers varied too much to give a reliable estimate. Check the lighting, screen size and distance before trying again. If this continues, arrange an eye examination.";
  }
}
