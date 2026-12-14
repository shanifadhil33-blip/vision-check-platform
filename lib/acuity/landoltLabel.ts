/**
 * Snellen labels for Landolt C steps. Pure (AGENTS.md rule 1).
 *
 * The C runs to step -3 (6/3); the letter test stops at -1 (6/5). The two
 * finer C steps are labelled here so customerLabelForStep, which the letter
 * test relies on to refuse anything finer than -1, stays unchanged.
 */

import { customerLabelForStep } from "./resultLabel";

const FINER_THAN_LETTER_LABELS: Readonly<Record<number, string>> = {
  [-3]: "6/3",
  [-2]: "6/3.8",
};

export function landoltLabelForStep(stepIndex: number): string {
  const finerLabel = Number.isInteger(stepIndex) ? FINER_THAN_LETTER_LABELS[stepIndex] : undefined;
  if (finerLabel !== undefined) {
    return finerLabel;
  }
  try {
    return customerLabelForStep(stepIndex);
  } catch {
    throw new RangeError("step index must be an integer from -3 to 10");
  }
}
