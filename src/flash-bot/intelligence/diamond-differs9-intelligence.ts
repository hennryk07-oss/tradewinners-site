import type { TickSample } from '../engine';

export type DiamondLayerStatus = 'PASS' | 'WARN' | 'BLOCK';
export type DiamondIntelligenceLayer = {
    id: string;
    status: DiamondLayerStatus;
    detail: string;
};
export type DiamondDiffers9Snapshot = {
    sampleCount: number;
    latestDigit: number | null;
    latestEpoch: number | null;
    latestAgeSeconds: number | null;
    entryTriggerConfirmed: boolean;
    nineOccurrences: number;
    recentNineRate: number | null;
    longestNineRun: number;
    medianAbsoluteReturn: number | null;
    layers: DiamondIntelligenceLayer[];
    /** Diagnostics only. This module never authorizes a proposal or BUY. */
    tradeAuthorization: false;
};

const isValid = (sample: TickSample): boolean =>
    Number.isInteger(sample.digit) && sample.digit >= 0 && sample.digit <= 9 &&
    Number.isFinite(sample.epoch) && Number.isFinite(sample.quote) && sample.quote > 0;

/**
 * Diamond's independent, bounded Differs 9 research layers.
 * Digit 9 is retained only as the existing live entry confirmation; historical
 * digit frequency, streaks and volatility are descriptive and never forecasts.
 */
export function runDiamondDiffers9Intelligence(
    raw: TickSample[],
    nowEpoch = Date.now() / 1000,
): DiamondDiffers9Snapshot {
    const samples = raw.slice(-1200);
    const valid = samples.filter(isValid);
    const ordered = valid.every((sample, index) => index === 0 || sample.epoch >= valid[index - 1].epoch);
    const unique = new Set(valid.map(sample => `${sample.epoch}:${sample.quote}`)).size;
    const latest = valid[valid.length - 1];
    const latestAgeSeconds = latest ? nowEpoch - latest.epoch : null;
    const fresh = latestAgeSeconds !== null && latestAgeSeconds >= -2 && latestAgeSeconds <= 5;
    const entryTriggerConfirmed = Boolean(latest && fresh && latest.digit === 9);
    const recent = valid.slice(-100);
    const nineOccurrences = valid.filter(sample => sample.digit === 9).length;
    const recentNineRate = recent.length ? recent.filter(sample => sample.digit === 9).length / recent.length : null;
    let longestNineRun = 0;
    let currentNineRun = 0;
    for (const sample of valid) {
        currentNineRun = sample.digit === 9 ? currentNineRun + 1 : 0;
        longestNineRun = Math.max(longestNineRun, currentNineRun);
    }
    const returns = valid.slice(1).map((sample, index) => {
        const previous = valid[index].quote;
        return previous > 0 ? Math.abs((sample.quote - previous) / previous) : NaN;
    }).filter(Number.isFinite).slice(-100);
    const sortedReturns = [...returns].sort((a, b) => a - b);
    const middle = Math.floor(sortedReturns.length / 2);
    const medianAbsoluteReturn = sortedReturns.length
        ? sortedReturns.length % 2 ? sortedReturns[middle] : (sortedReturns[middle - 1] + sortedReturns[middle]) / 2
        : null;

    const layers: DiamondIntelligenceLayer[] = [
        { id: 'tick-integrity', status: valid.length === samples.length && samples.length > 0 ? 'PASS' : 'BLOCK', detail: `${valid.length}/${samples.length} samples contain valid digits, positive quotes and timestamps.` },
        { id: 'chronology-and-deduplication', status: ordered && unique === valid.length ? 'PASS' : 'BLOCK', detail: `Chronological: ${ordered}; unique ticks: ${unique}/${valid.length}.` },
        { id: 'history-coverage', status: valid.length >= 100 ? 'PASS' : 'WARN', detail: `${valid.length} valid ticks; 100 is the diagnostic coverage target.` },
        { id: 'live-tick-freshness', status: fresh ? 'PASS' : 'BLOCK', detail: latest ? `Latest tick age: ${latestAgeSeconds!.toFixed(2)} seconds.` : 'No valid live tick is available.' },
        { id: 'entry-confirmation', status: entryTriggerConfirmed ? 'PASS' : 'WARN', detail: entryTriggerConfirmed ? 'Fresh live digit 9 confirmation observed; this is not BUY authorization.' : 'Waiting for a fresh live digit 9 confirmation.' },
        { id: 'nine-distribution', status: recent.length >= 50 ? 'PASS' : 'WARN', detail: recentNineRate === null ? 'No recent sample distribution.' : `Digit 9 share in the latest ${recent.length} ticks: ${(recentNineRate * 100).toFixed(1)}%; descriptive only.` },
        { id: 'repetition-diagnostics', status: valid.length >= 20 ? 'PASS' : 'WARN', detail: `Longest observed consecutive 9 run: ${longestNineRun}; no predictive weight is assigned.` },
        { id: 'quote-volatility', status: returns.length >= 20 ? 'PASS' : 'WARN', detail: medianAbsoluteReturn === null ? 'Insufficient quote changes for volatility diagnostics.' : `Median absolute tick return: ${(medianAbsoluteReturn * 100).toFixed(5)}%; diagnostic only.` },
    ];

    return {
        sampleCount: valid.length,
        latestDigit: latest?.digit ?? null,
        latestEpoch: latest?.epoch ?? null,
        latestAgeSeconds,
        entryTriggerConfirmed,
        nineOccurrences,
        recentNineRate,
        longestNineRun,
        medianAbsoluteReturn,
        layers,
        tradeAuthorization: false,
    };
}
