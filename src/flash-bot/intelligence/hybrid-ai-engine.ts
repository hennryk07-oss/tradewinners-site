import type { TickSample } from '../engine';
import { runBackgroundDigitProcessor, type BackgroundDigitProcessorSnapshot } from './background-digit-processor';
import { fetchHybridDigitSamples } from './hybrid-digit-fetch-engine';
import { evaluateMarketRegimeEntryGate } from '@/services/market-regime-intelligence.service';

export type HybridAIAnalysisSnapshot = {
    sampleCount: number;
    fetching: { received: number; accepted: number; rejected: number; duplicates: number; latestEpoch: number | null };
    latestDigit: number | null;
    latestTickAgeSeconds: number | null;
    dataIntegrity: number;
    timing: {
        fresh: boolean;
        status: 'READY' | 'WAITING';
        reason: string;
    };
    digitSelection: {
        ranking: BackgroundDigitProcessorSnapshot['digitPickerRanking'];
        topCandidates: number[];
        method: 'observed-frequency-and-recency';
    };
    recognition: {
        validSamples: number;
        discardedSamples: number;
        normalizedEntropy: number;
    };
    repetition: BackgroundDigitProcessorSnapshot['repetitionPatterns'];
    prediction: {
        status: 'OBSERVING' | 'INSUFFICIENT_DATA';
        sampleCount: number;
        description: string;
        disclaimer: string;
    };
    sniper: {
        status: 'READY' | 'WAITING';
        entryReady: boolean;
        selectedDigit: number | null;
        reason: string;
    };
};

export type HybridAIAnalysisOptions = {
    connected: boolean;
    portfolioReady: boolean;
    nowEpoch?: number;
    selectedDigit?: number | null;
    liveTick?: boolean;
    minimumSamples?: number;
};

/**
 * Shared background intelligence coordinator for SmartTrader Diamond and the
 * Hybrid AI strategy sessions. Rankings describe observed history only; they
 * are not forecasts and cannot override strategy, proposal, or risk validation.
 */
export function evaluateHybridAIBackground(
    rawSamples: TickSample[],
    options: HybridAIAnalysisOptions,
): HybridAIAnalysisSnapshot {
    const now = options.nowEpoch ?? Math.floor(Date.now() / 1000);
    const minimum = options.minimumSamples ?? 100;
    // Fetch/validate the scanner's Deriv history + live stream first. All
    // downstream Hybrid analysis uses only this normalized chronological buffer.
    const fetched = fetchHybridDigitSamples(rawSamples);
    const samples = fetched.samples;
    const analysis = runBackgroundDigitProcessor(samples);
    const ordered = samples;
    const latest = ordered.length ? ordered[ordered.length - 1] : null;
    const age = latest ? now - latest.epoch : null;
    const fresh = age !== null && age >= -2 && age <= 2;
    const integrity = fetched.accepted + fetched.rejected > 0
        ? fetched.accepted / (fetched.accepted + fetched.rejected) : 0;
    const enoughHistory = analysis.processedSamples >= minimum;
    const selectedDigit = Number.isInteger(options.selectedDigit) &&
        Number(options.selectedDigit) >= 0 && Number(options.selectedDigit) <= 9
        ? Number(options.selectedDigit) : null;
    const selectedDigitTouched = selectedDigit !== null && latest?.digit === selectedDigit;
    const regimeGate = evaluateMarketRegimeEntryGate(ordered.map(sample => ({
        quote: Number(sample.quote), digit: sample.digit, epoch: sample.epoch,
    })));
    const repetitionReady = analysis.repetitionPatterns.latestRun <= 3;
    const entryReady = Boolean(
        options.connected && options.portfolioReady && options.liveTick &&
        fresh && enoughHistory && integrity >= 0.98 && selectedDigitTouched &&
        repetitionReady && regimeGate.allowed,
    );

    let sniperReason = 'Waiting for a live tick matching the selected strategy digit.';
    if (!options.connected) sniperReason = 'Waiting for the Deriv connection.';
    else if (!options.portfolioReady) sniperReason = 'Waiting for account and open-contract verification.';
    else if (!enoughHistory) sniperReason = 'Collecting clean tick history (' + analysis.processedSamples + '/' + minimum + ').';
    else if (integrity < 0.98) sniperReason = 'Tick integrity is below the 98% validation threshold.';
    else if (!fresh) sniperReason = 'Latest market tick is stale or has an invalid timestamp.';
    else if (!selectedDigitTouched) sniperReason = 'Waiting for the selected strategy-eligible digit to appear on a fresh live tick.';
    else if (!repetitionReady) sniperReason = 'Repetition detector blocked an extended same-digit run.';
    else if (!regimeGate.allowed) sniperReason = regimeGate.reason;
    else if (!options.liveTick) sniperReason = 'Historical observations cannot trigger a Sniper entry.';
    else sniperReason = 'Fresh eligible digit confirmed; market-regime, repetition, proposal and risk checks remain mandatory.';

    return {
        sampleCount: analysis.processedSamples,
        fetching: { received: fetched.received, accepted: fetched.accepted, rejected: fetched.rejected, duplicates: fetched.duplicates, latestEpoch: fetched.latestEpoch },
        latestDigit: analysis.latestDigit,
        latestTickAgeSeconds: age,
        dataIntegrity: integrity,
        timing: {
            fresh,
            status: fresh ? 'READY' : 'WAITING',
            reason: fresh ? 'Latest tick is within the three-second freshness window.' : 'Waiting for a fresh live tick.',
        },
        digitSelection: {
            ranking: analysis.digitPickerRanking,
            topCandidates: analysis.digitPickerRanking.slice(0, 3).map(item => item.digit),
            method: 'observed-frequency-and-recency',
        },
        recognition: {
            validSamples: analysis.digitRecognition.validSamples,
            discardedSamples: fetched.rejected + fetched.duplicates,
            normalizedEntropy: analysis.normalizedEntropy,
        },
        repetition: analysis.repetitionPatterns,
        prediction: {
            status: enoughHistory ? 'OBSERVING' : 'INSUFFICIENT_DATA',
            sampleCount: analysis.processedSamples,
            description: enoughHistory
                ? 'Historical frequency and recency ranking is available for analysis.'
                : 'More valid observations are needed before producing a descriptive ranking.',
            disclaimer: 'Observed digit frequencies are not a reliable prediction of the next random digit.',
        },
        sniper: {
            status: entryReady ? 'READY' : 'WAITING',
            entryReady,
            selectedDigit,
            reason: sniperReason,
        },
    };
}
