import type { TickSample } from '../engine';

export type DiamondEvenSniperSnapshot = {
    samples: number;
    latestDigit: number | null;
    selectedEvenDigit: number | null;
    evenDigitRanking: Array<{ digit: number; observedRate: number; recentRate: number; recency: number; score: number }>;
    repetitionRun: number;
    distributionDrift: number | null;
    timingReady: boolean;
    entryEligible: boolean;
    reason: string;
};

/**
 * Private Diamond Even entry analysis. It ranks only even final digits and
 * uses the latest live even digit as a timing trigger. This is descriptive
 * filtering, not a claim that past digit frequencies predict the next tick.
 */
export function runDiamondEvenSniperAnalysis(raw: TickSample[]): DiamondEvenSniperSnapshot {
    const samples = raw.filter(s => Number.isFinite(s.quote) && Number.isFinite(s.epoch) &&
        Number.isInteger(s.digit) && s.digit >= 0 && s.digit <= 9).slice(-1200);
    const latestDigit = samples.length ? samples[samples.length - 1].digit : null;
    const recent = samples.slice(-50);
    const prior = samples.slice(-100, -50);
    const total = samples.length || 1;
    const recentTotal = recent.length || 1;
    const counts = Array(10).fill(0) as number[];
    const recentCounts = Array(10).fill(0) as number[];
    const lastSeen = Array(10).fill(-1) as number[];
    samples.forEach((s, i) => { counts[s.digit]++; lastSeen[s.digit] = i; });
    recent.forEach(s => { recentCounts[s.digit]++; });
    const evenDigitRanking = [0,2,4,6,8].map(digit => {
        const observedRate = counts[digit] / total;
        const recentRate = recentCounts[digit] / recentTotal;
        const recency = lastSeen[digit] < 0 ? 0 : 1 / (1 + (samples.length - 1 - lastSeen[digit]));
        return { digit, observedRate, recentRate, recency, score: observedRate * 0.45 + recentRate * 0.4 + recency * 0.15 };
    }).sort((a,b) => b.score-a.score || a.digit-b.digit);
    const freq = (window: TickSample[]) => {
        const c = Array(10).fill(0) as number[];
        window.forEach(s => { c[s.digit]++; });
        return c.map(n => n / (window.length || 1));
    };
    const a = freq(recent), b = freq(prior);
    const distributionDrift = prior.length === 50 ? a.reduce((sum,v,i)=>sum+Math.abs(v-b[i]),0)/2 : null;
    let repetitionRun = 0;
    if (samples.length) {
        const digit = latestDigit!;
        for (let i=samples.length-1;i>=0 && samples[i].digit===digit;i--) repetitionRun++;
    }
    const latest = samples[samples.length-1];
    const tickFresh = Boolean(latest && Date.now()/1000-latest.epoch <= 5);
    const timingReady = samples.length >= 100 && tickFresh && latestDigit !== null && latestDigit % 2 === 0;
    const stable = distributionDrift !== null && distributionDrift <= 0.35;
    const entryEligible = timingReady && stable && repetitionRun <= 3 && latestDigit === evenDigitRanking[0]?.digit;
    let reason = 'Waiting for at least 100 valid ticks and a fresh Even-digit timing trigger.';
    if (samples.length >= 100 && tickFresh && latestDigit !== null && latestDigit % 2 !== 0) reason = 'Waiting for an Even last-digit trigger.';
    else if (timingReady && !stable) reason = 'Digit distribution is shifting; sniper entry paused.';
    else if (timingReady && repetitionRun > 3) reason = 'Repeated-digit streak exceeds the sniper limit; entry paused.';
    else if (timingReady && latestDigit !== evenDigitRanking[0]?.digit) reason = 'Waiting for the currently selected strongest Even-digit target.';
    else if (entryEligible) reason = 'Even-digit timing trigger passed background sniper checks; proposal, evidence and risk gates remain mandatory.';
    return { samples:samples.length, latestDigit, selectedEvenDigit: evenDigitRanking[0]?.digit ?? null,
        evenDigitRanking, repetitionRun, distributionDrift, timingReady, entryEligible, reason };
}
