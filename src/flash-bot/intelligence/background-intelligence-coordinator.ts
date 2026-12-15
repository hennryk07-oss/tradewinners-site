import type { TickSample } from '../engine';
import { runBackgroundDigitProcessor, type BackgroundDigitProcessorSnapshot } from './background-digit-processor';
import { evaluateHybridAIBackground, type HybridAIAnalysisSnapshot, type HybridAIAnalysisOptions } from './hybrid-ai-engine';
import { runDiamondParitySniperAnalysis, type DiamondParitySniperSnapshot } from './diamond-even-sniper-engine';
import { runDiamondDiffers9Intelligence, type DiamondDiffers9Snapshot } from './diamond-differs9-intelligence';
import { runBackgroundAIPrediction, type BackgroundAIPredictionSnapshot } from './background-ai-prediction-engine';
import { analyzeMarketRegime, type RegimeMetrics } from '@/services/market-regime-intelligence.service';

export type BackgroundIntelligenceOptions = HybridAIAnalysisOptions & {
    strategyId: string;
    diamondParity?: boolean;
    /** Preserve strategy-specific signal interpretation supplied by the owning bot. */
    hybridAnalysis?: HybridAIAnalysisSnapshot;
};

export type BackgroundIntelligenceSnapshot = {
    hybridAIAnalysis: HybridAIAnalysisSnapshot;
    backgroundDigitAnalysis: BackgroundDigitProcessorSnapshot;
    paritySniperAnalysis?: DiamondParitySniperSnapshot;
    /** Diamond Differs 9 diagnostics; never a proposal or BUY authorization. */
    diamondDiffers9Analysis?: DiamondDiffers9Snapshot;
    aiPrediction: BackgroundAIPredictionSnapshot;
    /** Descriptive regime telemetry only; never authorizes or blocks execution. */
    marketRegime: RegimeMetrics;
    metrics: {
        processedSamples: number;
        discardedSamples: number;
        dataIntegrity: number;
        normalizedEntropy: number;
        latestDigit: number | null;
    };
    edge: {
        status: 'AWAITING_LIVE_PROPOSAL';
        tradeAuthorization: false;
        detail: string;
    };
};

/**
 * Shared, synchronous, bounded background intelligence coordinator.
 * It consumes the already-validated Deriv tick stream and never places orders,
 * changes a strategy, overrides risk controls, or blocks the execution path.
 * Regime and digit statistics are descriptive only. Proposal-specific edge is
 * evaluated by the owning strategy against live payout and validated evidence.
 */
export function runBackgroundIntelligence(
    samples: TickSample[],
    options: BackgroundIntelligenceOptions,
): BackgroundIntelligenceSnapshot {
    const backgroundDigitAnalysis = runBackgroundDigitProcessor(samples);
    const hybridAIAnalysis = options.hybridAnalysis ?? evaluateHybridAIBackground(samples, options);
    const paritySniperAnalysis = options.diamondParity
        ? runDiamondParitySniperAnalysis(samples)
        : undefined;
    const diamondDiffers9Analysis = options.strategyId === 'differs9'
        ? runDiamondDiffers9Intelligence(samples)
        : undefined;
    const aiPrediction = runBackgroundAIPrediction(samples);
    const marketRegime = analyzeMarketRegime(samples.map(sample => ({
        quote: sample.quote,
        digit: sample.digit,
        epoch: sample.epoch,
    })));

    return {
        hybridAIAnalysis,
        backgroundDigitAnalysis,
        ...(paritySniperAnalysis ? { paritySniperAnalysis } : {}),
        ...(diamondDiffers9Analysis ? { diamondDiffers9Analysis } : {}),
        aiPrediction,
        marketRegime,
        metrics: {
            processedSamples: backgroundDigitAnalysis.processedSamples,
            discardedSamples: backgroundDigitAnalysis.discardedSamples,
            dataIntegrity: backgroundDigitAnalysis.digitRecognition.integrity,
            normalizedEntropy: backgroundDigitAnalysis.normalizedEntropy,
            latestDigit: backgroundDigitAnalysis.latestDigit,
        },
        edge: {
            status: 'AWAITING_LIVE_PROPOSAL',
            tradeAuthorization: false,
            detail: 'The strategy-specific Edge Engine must evaluate a fresh Deriv proposal against chronological holdout evidence and actual payout before any trade can be considered.',
        },
    };
}
