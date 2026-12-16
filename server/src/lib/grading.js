// IELTS band scale: 0–9 in half-band steps. This is the single source of
// truth for every grading surface (limits advertised to clients, grade
// validation, settings persistence, averages). Historical Grade documents
// keep the scoreScaleMax they were written with, so old records on a wider
// scale are preserved exactly as stored; only new grading uses 0–9.
export const IELTS_BAND_MIN = 0;
export const IELTS_BAND_MAX = 9;

/** Effective scale for a tenant: always the IELTS 0–9 band, whatever a
 *  legacy tenant document still holds. */
export function effectiveGradingScale(settings) {
  return {
    gradingScaleMin: IELTS_BAND_MIN,
    gradingScaleMax: IELTS_BAND_MAX,
    allowDecimalGrades: settings?.allowDecimalGrades !== false,
  };
}

/** Smallest permitted increment: half a band, or a whole band when the
 *  centre has decimal grades switched off. */
export function bandStep(allowDecimalGrades) {
  return allowDecimalGrades === false ? 1 : 0.5;
}

export function isValidBandScore(score, allowDecimalGrades) {
  if (typeof score !== 'number' || Number.isNaN(score)) return false;
  if (score < IELTS_BAND_MIN || score > IELTS_BAND_MAX) return false;
  const step = bandStep(allowDecimalGrades);
  return Math.abs(score / step - Math.round(score / step)) < 1e-9;
}

/**
 * Mongo expression rescaling a stored grade onto the 9-point band
 * (score × 9 / scoreScaleMax). Historical grades keep their own snapshot
 * scale for display; only cross-grade averages are normalised so a centre
 * that migrates from a legacy 10-point scale does not average 8/10 with 8/9.
 */
export function normalizedScoreExpr() {
  return {
    $multiply: [
      '$score',
      {
        $divide: [
          IELTS_BAND_MAX,
          {
            $cond: {
              if: { $gt: ['$scoreScaleMax', 0] },
              then: '$scoreScaleMax',
              else: IELTS_BAND_MAX,
            },
          },
        ],
      },
    ],
  };
}

/** Round/clamp an arbitrary number onto the permitted band grid. */
export function snapBandScore(score, allowDecimalGrades) {
  const step = bandStep(allowDecimalGrades);
  const snapped = Math.round(Number(score) / step) * step;
  return Math.min(IELTS_BAND_MAX, Math.max(IELTS_BAND_MIN, snapped));
}
