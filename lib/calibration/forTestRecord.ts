import type { Calibration } from "./types";

/**
 * The per-test copy of a calibration: the saved calibration's fields, plus
 * the card-match quality as plain numbers. The jsonb keys follow the camelCase
 * of the keys vcp_attach_calibration already reads (cssPxPerMm, cardWidthCssPx).
 * Each added key is present only when the saved calibration has its source.
 */
export type CalibrationTestRecord = Calibration & {
  /** cardMatchAttempts.length (types.ts:48); absent when there were no attempts. */
  cardMatchAttemptCount?: number;
  /** cardMatchAgreement.disagreementPercent (types.ts:17-20, 49). */
  cardMatchDisagreementPercent?: number;
  /** rulerBar.measuredMm (types.ts:22-26, 50). */
  rulerBarMeasuredMm?: number;
};

/**
 * Copy of a saved calibration for one test record.
 * Timestamps on the saved calibration are replaced with the attach time.
 * The attempt list and the ruler bar are not copied, only their count and
 * reading. The input object is not changed.
 */
export function calibrationForTestRecord(
  calibration: Calibration,
  attachedAtIso: string,
): CalibrationTestRecord {
  const record: CalibrationTestRecord = {
    cssPxPerMm: calibration.cssPxPerMm,
    cardWidthCssPx: calibration.cardWidthCssPx,
    devicePixelRatio: calibration.devicePixelRatio,
    viewportWidthCssPx: calibration.viewportWidthCssPx,
    viewportHeightCssPx: calibration.viewportHeightCssPx,
    screenWidthCssPx: calibration.screenWidthCssPx,
    screenHeightCssPx: calibration.screenHeightCssPx,
    userAgent: calibration.userAgent,
    createdAtIso: attachedAtIso,
    method: calibration.method,
    verifications: calibration.verifications.map((verification) => ({
      claimedMm: verification.claimedMm,
      measuredMm: verification.measuredMm,
      createdAtIso: attachedAtIso,
    })),
  };

  if (calibration.cardMatchAgreement !== undefined) {
    const agreement = calibration.cardMatchAgreement;
    record.cardMatchAgreement = {
      usedAttemptIndexes: [
        agreement.usedAttemptIndexes[0],
        agreement.usedAttemptIndexes[1],
      ],
      disagreementPercent: agreement.disagreementPercent,
    };
  }

  // Appended after the existing keys, so a calibration without them sends exactly what it sent before.
  if (calibration.cardMatchAttempts !== undefined && calibration.cardMatchAttempts.length > 0) {
    record.cardMatchAttemptCount = calibration.cardMatchAttempts.length;
  }
  if (calibration.cardMatchAgreement !== undefined) {
    record.cardMatchDisagreementPercent = calibration.cardMatchAgreement.disagreementPercent;
  }
  if (calibration.rulerBar !== undefined) {
    record.rulerBarMeasuredMm = calibration.rulerBar.measuredMm;
  }

  return record;
}
