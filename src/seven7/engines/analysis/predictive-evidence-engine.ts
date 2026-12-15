import type { PredictiveEvidence } from '../contracts';

export type Over3PredictionObservation = {
  predictedWinProbability: number;
  predictedAt: number;
  trainingCutoffAt: number;
  outcomeAt: number;
  actualDigit: number;
  modelVersion: string;
};

/**
 * Evaluates only predictions emitted before their outcomes and after the model's
 * training cutoff. This is evidence evaluation, not a market predictor.
 */
export function evaluateOver3Predictions(
  observations: Over3PredictionObservation[],
  now = Date.now(),
  minimumSamples = 500,
  probabilityThreshold = 0.6,
): PredictiveEvidence | null {
  const valid = observations.filter(item =>
    Number.isFinite(item.predictedWinProbability) &&
    item.predictedWinProbability >= probabilityThreshold &&
    item.predictedWinProbability <= 1 &&
    Number.isFinite(item.predictedAt) &&
    Number.isFinite(item.trainingCutoffAt) &&
    Number.isFinite(item.outcomeAt) &&
    item.trainingCutoffAt < item.predictedAt &&
    item.predictedAt < item.outcomeAt &&
    item.outcomeAt <= now &&
    Number.isInteger(item.actualDigit) &&
    item.actualDigit >= 0 && item.actualDigit <= 9 &&
    typeof item.modelVersion === 'string' && item.modelVersion.length > 0,
  );
  if (valid.length < minimumSamples) return null;
  const wins = valid.filter(item => item.actualDigit > 3).length;
  const n = valid.length;
  const p = wins / n;
  const z = 1.96;
  const denominator = 1 + (z * z) / n;
  const center = p + (z * z) / (2 * n);
  const margin = z * Math.sqrt((p * (1 - p) / n) + (z * z) / (4 * n * n));
  const lowerConfidenceBound = Math.max(0, (center - margin) / denominator);
  const latestOutcomeAt = Math.max(...valid.map(item => item.outcomeAt));
  const versions = new Set(valid.map(item => item.modelVersion));
  if (versions.size !== 1) return null;
  return {
    sampleSize: n,
    outOfSample: true,
    estimatedWinProbability: p,
    lowerConfidenceBound,
    evaluatedAt: now,
    expiresAt: Math.min(now + 60_000, latestOutcomeAt + 5 * 60_000),
    methodology: 'over3-wilson-95-holdout:' + valid[0].modelVersion,
  };
}
