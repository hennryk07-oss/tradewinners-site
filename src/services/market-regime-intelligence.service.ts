export type RegimeLabel = 'INSUFFICIENT DATA' | 'STABLE / OBSERVE' | 'CAUTION' | 'STAND ASIDE';

export type RegimeMetrics = {
    sampleSize: number;
    meanAbsMove: number;
    volatility: number;
    directionalEfficiency: number;
    burstiness: number;
    digitEntropy: number;
    repeatedDigitRate: number;
    label: RegimeLabel;
    reasons: string[];
};

export type RegimeTick = { quote: number; digit: number; epoch: number };

const mean = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
const stdDev = (values: number[]) => {
    if (values.length < 2) return 0;
    const average = mean(values);
    return Math.sqrt(mean(values.map(value => (value - average) ** 2)));
};

/**
 * Descriptive market-state monitor. It deliberately does not predict the next tick
 * and does not return a trade signal. Thresholds are conservative heuristics.
 */
export const analyzeMarketRegime = (ticks: RegimeTick[]): RegimeMetrics => {
    const sample = ticks.slice(-120);
    const returns = sample.slice(1).map((tick, index) => {
        const previous = sample[index].quote;
        return previous > 0 ? ((tick.quote - previous) / previous) * 10000 : 0;
    }).filter(Number.isFinite);
    const absoluteMoves = returns.map(Math.abs);
    const moveMean = mean(absoluteMoves);
    const volatility = stdDev(returns);
    const directionalEfficiency = absoluteMoves.reduce((sum, value) => sum + value, 0) > 0
        ? Math.abs(returns.reduce((sum, value) => sum + value, 0)) / absoluteMoves.reduce((sum, value) => sum + value, 0)
        : 0;
    const burstiness = moveMean > 0 ? stdDev(absoluteMoves) / moveMean : 0;
    const frequencies = Array.from({ length: 10 }, (_, digit) => sample.filter(tick => tick.digit === digit).length);
    const probabilities = frequencies.filter(Boolean).map(value => value / Math.max(sample.length, 1));
    const digitEntropy = probabilities.length ? -probabilities.reduce((sum, probability) => sum + probability * Math.log2(probability), 0) / Math.log2(10) : 0;
    const repeatedDigitRate = sample.length > 1
        ? sample.slice(1).filter((tick, index) => tick.digit === sample[index].digit).length / (sample.length - 1)
        : 0;

    const reasons: string[] = [];
    let label: RegimeLabel = 'INSUFFICIENT DATA';
    if (sample.length < 100) {
        reasons.push('Collect at least 100 ticks before classifying this market.');
    } else {
        if (volatility > 0 && burstiness > 2.5) reasons.push('Price movement is unusually bursty.');
        if (directionalEfficiency > 0.82) reasons.push('Recent movement is strongly one-directional; wait for conditions to settle.');
        if (directionalEfficiency < 0.08 && moveMean > 0) reasons.push('Movement is highly choppy with little net progress.');
        if (digitEntropy < 0.88) reasons.push('Recent digit distribution is uneven; this is descriptive, not predictive.');
        if (repeatedDigitRate > 0.22) reasons.push('Repeated last digits are elevated in this sample.');
        if (volatility === 0 || moveMean === 0) reasons.push('No measurable price movement in the current sample.');
        const severe = (burstiness > 3.5 && moveMean > 0) || directionalEfficiency > 0.92 || volatility === 0;
        const caution = burstiness > 2.5 || directionalEfficiency > 0.82 || directionalEfficiency < 0.08 || digitEntropy < 0.88 || repeatedDigitRate > 0.22;
        label = severe ? 'STAND ASIDE' : caution ? 'CAUTION' : 'STABLE / OBSERVE';
        if (!reasons.length) reasons.push('No configured instability threshold was crossed. This is not an entry signal.');
    }
    return { sampleSize: sample.length, meanAbsMove: moveMean, volatility, directionalEfficiency, burstiness, digitEntropy, repeatedDigitRate, label, reasons };
};

/**
 * Fail-closed entry gate shared by SEVEN 7 execution workspaces.
 * Only a fully sampled STABLE / OBSERVE classification may proceed to the
 * separate strategy, proposal, account and risk checks.
 */
export const evaluateMarketRegimeEntryGate = (ticks: RegimeTick[]): {
    allowed: boolean;
    metrics: RegimeMetrics;
    reason: string;
} => {
    const metrics = analyzeMarketRegime(ticks);
    const allowed = metrics.label === 'STABLE / OBSERVE';
    return {
        allowed,
        metrics,
        reason: allowed
            ? 'Market regime gate passed. Strategy and proposal validation are still required.'
            : 'Market regime gate blocked entry: ' + metrics.label + '. ' + metrics.reasons.join(' '),
    };
};
