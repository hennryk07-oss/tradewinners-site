import type { TickSample } from '../engine';

export type BackgroundLayerStatus = 'READY' | 'WAITING' | 'BLOCKED';
export type BackgroundLayerResult = {
    id: number;
    name: string;
    status: BackgroundLayerStatus;
    detail: string;
};

export type BackgroundLayerInput = {
    connected: boolean;
    portfolioReady: boolean;
    selectedMarket: string | null;
    availableContracts: string[];
    requiredContracts: readonly string[];
    latestEpoch: number | null;
    samples: TickSample[];
    minimumSamples: number;
    proposalFresh: boolean;
    proposalEdgeCleared: boolean;
    riskAllowed: boolean;
    nowEpoch?: number;
};

const result = (id: number, name: string, status: BackgroundLayerStatus, detail: string): BackgroundLayerResult =>
    ({ id, name, status, detail });

/**
 * Eighteen hidden diagnostic layers shared by the SEVEN 7 strategy sessions.
 * This report is telemetry only: execution remains governed by each strategy's
 * existing contract, proposal, portfolio and capital-protection checks.
 */
export function evaluateBackgroundLayers(input: BackgroundLayerInput): BackgroundLayerResult[] {
    const samples = input.samples.filter(sample =>
        Number.isFinite(sample.quote) && Number.isFinite(sample.epoch) &&
        Number.isInteger(sample.digit) && sample.digit >= 0 && sample.digit <= 9,
    ).sort((a, b) => a.epoch - b.epoch);
    const count = samples.length;
    const latest = samples[count - 1];
    const now = input.nowEpoch ?? Math.floor(Date.now() / 1000);
    const digits = samples.map(sample => sample.digit);
    const counts = Array(10).fill(0) as number[];
    digits.forEach(digit => { counts[digit]++; });
    const total = count || 1;
    const frequencies = counts.map(value => value / total);
    const validRatio = input.samples.length ? count / input.samples.length : 0;
    const unique = new Set(samples.map(sample => sample.epoch + ':' + sample.quote)).size;
    const uniqueRatio = count ? unique / count : 0;
    const recent = frequenciesFor(samples.slice(-50));
    const prior = frequenciesFor(samples.slice(-100, -50));
    const drift = recent.reduce((sum, value, index) => sum + Math.abs(value - prior[index]), 0) / 2;
    let longestStreak = 0, currentStreak = 0, previousDigit = -1;
    for (const digit of digits) {
        currentStreak = digit === previousDigit ? currentStreak + 1 : 1;
        longestStreak = Math.max(longestStreak, currentStreak);
        previousDigit = digit;
    }
    const entropy = frequencies.reduce((sum, frequency) =>
        frequency > 0 ? sum - frequency * Math.log(frequency) : sum, 0) / Math.log(10);
    const returns: number[] = [];
    for (let index = 1; index < samples.length; index++) {
        const previous = samples[index - 1].quote;
        if (previous !== 0) returns.push((samples[index].quote - previous) / Math.abs(previous));
    }
    const volatility = returns.length ? Math.sqrt(returns.reduce((sum, value) => sum + value * value, 0) / returns.length) : NaN;
    const momentum = returns.length ? returns.slice(-20).reduce((sum, value) => sum + value, 0) : NaN;
    const holdoutCount = Math.floor(count * 0.2);
    const contractReady = input.requiredContracts.length > 0 &&
        input.requiredContracts.every(contract => input.availableContracts.includes(contract));
    const fresh = latest ? Math.max(0, now - latest.epoch) <= 30 : false;

    return [
        result(1, 'Connection integrity', input.connected ? 'READY' : 'WAITING', input.connected ? 'Deriv WebSocket connected' : 'Waiting for Deriv connection'),
        result(2, 'Portfolio reconciliation', input.portfolioReady ? 'READY' : 'WAITING', input.portfolioReady ? 'Balance and open-contract state confirmed' : 'Waiting for balance and empty-portfolio confirmation'),
        result(3, 'Market selection', input.selectedMarket ? 'READY' : 'WAITING', input.selectedMarket || 'No eligible market selected yet'),
        result(4, 'Contract availability', contractReady ? 'READY' : 'WAITING', contractReady ? 'All strategy contract legs verified' : 'Waiting for every required contract leg to be verified'),
        result(5, 'Live tick freshness', fresh ? 'READY' : 'WAITING', latest ? (fresh ? 'Latest tick is fresh' : 'Latest tick is stale') : 'Waiting for first live tick'),
        result(6, 'Quote precision', count && samples.every(sample => Number.isFinite(sample.quote)) ? 'READY' : 'WAITING', count ? 'Finite quotes available for digit extraction' : 'Waiting for valid quote precision'),
        result(7, 'Tick integrity', uniqueRatio >= 0.98 ? 'READY' : count ? 'BLOCKED' : 'WAITING', count ? Math.round(uniqueRatio * 100) + '% unique valid observations' : 'Waiting for tick observations'),
        result(8, 'Bounded history window', count >= input.minimumSamples ? 'READY' : 'WAITING', count + ' / ' + input.minimumSamples + ' observations in the rolling evidence window'),
        result(9, 'Digit extraction integrity', validRatio >= 0.98 ? 'READY' : count ? 'BLOCKED' : 'WAITING', Math.round(validRatio * 100) + '% of received samples contain valid digits'),
        result(10, 'Digit frequency distribution', count ? 'READY' : 'WAITING', count ? counts.map((value, digit) => digit + ':' + value).join(' ') : 'Waiting for digit distribution'),
        result(11, 'Distribution drift monitor', count >= 100 ? (drift <= 0.45 ? 'READY' : 'BLOCKED') : 'WAITING', count >= 100 ? 'Recent/prior distribution drift ' + drift.toFixed(3) : 'Needs 100 observations for a two-window comparison'),
        result(12, 'Repetition and streak monitor', count ? 'READY' : 'WAITING', count ? 'Longest observed same-digit streak: ' + longestStreak : 'Waiting for streak observations'),
        result(13, 'Digit entropy monitor', Number.isFinite(entropy) ? 'READY' : 'WAITING', Number.isFinite(entropy) ? 'Normalized digit entropy ' + entropy.toFixed(3) : 'Waiting for entropy sample'),
        result(14, 'Volatility regime monitor', Number.isFinite(volatility) ? 'READY' : 'WAITING', Number.isFinite(volatility) ? 'Rolling return volatility ' + volatility.toFixed(6) : 'Waiting for volatility sample'),
        result(15, 'Momentum and trend monitor', Number.isFinite(momentum) ? 'READY' : 'WAITING', Number.isFinite(momentum) ? 'Recent normalized momentum ' + momentum.toFixed(6) : 'Waiting for momentum sample'),
        result(16, 'Chronological holdout evidence', count >= input.minimumSamples && holdoutCount >= 20 ? 'READY' : 'WAITING', holdoutCount + ' untouched holdout observations available'),
        result(17, 'Fresh proposal and payout edge', input.proposalFresh && input.proposalEdgeCleared ? 'READY' : 'WAITING', input.proposalFresh ? (input.proposalEdgeCleared ? 'Fresh proposal cleared the strategy edge check' : 'Proposal received; edge validation is pending or failed') : 'Waiting for fresh contract-matched proposal'),
        result(18, 'Capital protection', input.riskAllowed ? 'READY' : 'WAITING', input.riskAllowed ? 'Configured stake and loss limits permit evaluation' : 'Waiting for account/risk readiness'),
    ];
}

function frequenciesFor(samples: TickSample[]): number[] {
    const counts = Array(10).fill(0) as number[];
    samples.forEach(sample => { if (Number.isInteger(sample.digit) && sample.digit >= 0 && sample.digit <= 9) counts[sample.digit]++; });
    const total = samples.length || 1;
    return counts.map(value => value / total);
}
