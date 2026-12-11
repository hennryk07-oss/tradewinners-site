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
    includeSniperEngines?: boolean;
    /** A setup digit may arm analysis without being a winning contract digit. */
    armingDigit?: number;
    conditionalEdgeReady?: boolean;
    contractBarriers?: Record<string, number>;
    /** Diamond-only paired-quote execution diagnostics. */
    diamondParity?: boolean;
    parityQuoteCount?: number;
    parityTickQuoteAligned?: boolean;
    parityEdgeCleared?: boolean;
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
    const digitAllowed = (digit: number) => input.requiredContracts.some(contract =>
        contract === 'DIGITOVER' ? digit > 2 :
        contract === 'DIGITUNDER' ? digit < (input.contractBarriers?.DIGITUNDER ?? 8) :
        contract === 'DIGITEVEN' ? digit % 2 === 0 :
        contract === 'DIGITODD' ? digit % 2 === 1 : true);
    const latestEligible = Boolean(latest && (digitAllowed(latest.digit) || input.armingDigit === latest.digit));
    const candidateDigits = Array.from({ length: 10 }, (_, digit) => digit).filter(digitAllowed);
    const sniperReady = input.diamondParity ? fresh && latestEligible : count >= input.minimumSamples && fresh && latestEligible && drift <= 0.35 && longestStreak <= 3 && (input.armingDigit === undefined || input.conditionalEdgeReady === true);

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
        ...(input.includeSniperEngines ? [
        result(19, 'Sniper Timing Engine', fresh && latestEligible ? 'READY' : 'WAITING', fresh ? (input.armingDigit === latest?.digit ? 'Fresh setup digit armed; conditional edge must still pass before any order' : (latestEligible ? 'Fresh live digit is inside this strategy’s eligible contract range' : 'Current digit is outside the strategy’s winning range; ignore it')) : 'Waiting for a fresh live tick'),
        result(20, 'Sniper Analysis Engine', sniperReady ? 'READY' : 'WAITING', input.diamondParity ? (sniperReady ? 'Live-cursor parity signal evaluated; statistical history remains diagnostic and does not gate Diamond entry' : 'Waiting for a fresh live parity tick') : (input.armingDigit !== undefined && !input.conditionalEdgeReady ? 'Setup is armed, but no conditional payout edge has cleared; no purchase is authorized' : (count >= input.minimumSamples ? 'Evaluating bounded strategy-eligible evidence, recency, distribution drift and repetition' : 'Collecting the fixed bounded tick sample for sniper analysis'))),
        result(21, 'Fetching Digit Engine', count ? 'READY' : 'WAITING', count ? 'Live tick stream contains ' + count + ' valid extracted digits' : 'Waiting for live Deriv ticks'),
        result(22, 'Digit-Selection Engine', input.diamondParity ? (fresh && latest ? 'READY' : 'WAITING') : (count >= 100 ? 'READY' : 'WAITING'), input.diamondParity ? (fresh && latest ? 'Live tick selected its Even/Odd side; frequency ranking is diagnostic only' : 'Waiting for a fresh live digit') : (count >= 100 ? 'Comparing eligible digit frequency, recency and distribution' : 'Collecting observations for digit selection')),
        result(23, 'Digit-Picker Algorithms Engine', count >= 100 ? 'READY' : 'WAITING', count >= 100 ? 'Scoring strategy-eligible candidates from observed and recent distributions' : 'Waiting for sufficient digit history'),
        result(24, 'Background Fetching Engine', input.connected && fresh ? 'READY' : 'WAITING', input.connected && fresh ? 'Live Deriv feed is updating the rolling history' : 'Waiting for a connected, fresh market feed'),
        result(25, 'Digit Processing Engine', count ? 'READY' : 'WAITING', count ? 'Validated quote precision and extracted final digits' : 'Waiting for valid tick samples'),
        result(26, 'Digit Recognition Engine', validRatio >= 0.98 && count ? 'READY' : count ? 'BLOCKED' : 'WAITING', count ? Math.round(validRatio * 100) + '% valid digit observations' : 'Waiting for digit observations'),
        result(27, 'Digit Picker Engine', input.diamondParity ? (fresh && latest ? 'READY' : 'WAITING') : (count >= 100 ? 'READY' : 'WAITING'), input.diamondParity ? (fresh && latest ? 'Current live parity target: ' + latest.digit + ' (' + (latest.digit % 2 === 0 ? 'EVEN' : 'ODD') + '); historical ranking is informational' : 'Waiting for a fresh live target') : (count >= 100 ? 'Candidate ranking restricted to strategy-eligible digits: ' + candidateDigits.join(', ') : 'Waiting for enough observations to rank eligible digits')),
        result(28, 'Repetition Detection Engine', count ? 'READY' : 'WAITING', count ? 'Latest same-digit streak: ' + currentStreak + '; longest streak: ' + longestStreak : 'Waiting for repetition history'),
        result(29, 'AI Prediction Engine', count >= 100 ? 'READY' : 'WAITING', count >= 100 ? 'Statistical context assembled; descriptive analysis only, not a guaranteed next-tick prediction' : 'Waiting for sufficient historical context'),
        result(30, 'Sniper Target Analysis Engine', sniperReady ? 'READY' : 'WAITING', input.diamondParity ? (sniperReady ? 'Fresh live digit selected ' + latest!.digit + ' (' + (latest!.digit % 2 === 0 ? 'EVEN' : 'ODD') + '); awaiting tick-matched Deriv quotes and capital checks' : 'Waiting for a fresh live tick; stale signals are rejected') : (input.armingDigit !== undefined && !input.conditionalEdgeReady ? 'Target remains blocked until conditional evidence and proposal payout show positive conservative edge' : (count >= input.minimumSamples ? 'Selecting and validating a strategy-eligible live target before proposal and risk checks' : 'Collecting the fixed bounded tick sample for target ranking'))),
        result(34, 'Fetching Engine', input.connected && fresh ? 'READY' : 'WAITING', input.connected && fresh ? 'Selected volatility market feed is receiving fresh Deriv ticks' : 'Waiting for the selected market feed to update'),
        result(35, 'Data Analysis Engine', count ? 'READY' : 'WAITING', count ? 'Bounded digit distribution, recency, repetition, volatility and entropy metrics are being processed privately' : 'Waiting for validated observations to analyze'),
        result(36, 'Edge Engine', input.proposalFresh && input.proposalEdgeCleared ? 'READY' : 'WAITING', input.proposalFresh ? (input.proposalEdgeCleared ? 'Payout-adjusted conditional holdout edge passed' : 'No positive conservative edge; no trade authorization') : 'Waiting for a fresh Deriv proposal and conditional evidence'),
        result(37, 'Processing System Engine', validRatio >= 0.98 && count ? 'READY' : count ? 'BLOCKED' : 'WAITING', count ? 'Bounded tick window passed quote, timestamp and digit validation' : 'Waiting for validated market data')
        ] : []),
        ...(input.diamondParity ? [
            result(31, 'Diamond paired parity quote engine', input.parityQuoteCount === 2 ? 'READY' : 'WAITING', input.parityQuoteCount === 2 ? 'Both one-tick Even and Odd proposals received for direct comparison' : 'Waiting for both fresh Even and Odd proposals; a single quote cannot authorize entry'),
            result(32, 'Tick-to-quote synchronization guard', input.parityTickQuoteAligned ? 'READY' : 'WAITING', input.parityTickQuoteAligned ? 'Proposal spot timestamp matches the latest accepted live tick' : 'Waiting for quote timestamp to match the latest tick; changed or stale market quotes are rejected'),
            result(33, 'Payout-adjusted holdout edge gate', input.parityEdgeCleared ? 'READY' : 'WAITING', input.parityEdgeCleared ? 'Selected parity side passed chronological holdout confidence and positive conservative expected-net checks' : 'No parity side has yet passed the conservative holdout edge and payout checks'),
        ] : []),
    ];
}

function frequenciesFor(samples: TickSample[]): number[] {
    const counts = Array(10).fill(0) as number[];
    samples.forEach(sample => { if (Number.isInteger(sample.digit) && sample.digit >= 0 && sample.digit <= 9) counts[sample.digit]++; });
    const total = samples.length || 1;
    return counts.map(value => value / total);
}
