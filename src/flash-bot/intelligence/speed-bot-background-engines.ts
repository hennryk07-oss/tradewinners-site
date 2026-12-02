/**
 * Bounded, observational SPEED BOT background engines.
 * These engines inspect only the latest live tick and a capped history window.
 * They never predict a digit, delay an entry, veto a valid digit-9 trigger, or submit trades.
 */
export type SpeedBotEngineTick = { quote: number; digit: number; epoch: number };
const WINDOW = 120;

export const digitRecognitionEngine = (quote: number, pipSize: number): number | null => {
    if (!Number.isFinite(quote) || !Number.isInteger(pipSize) || pipSize < 0 || pipSize > 10) return null;
    const fixed = quote.toFixed(pipSize);
    const digit = Number(fixed.replace('.', '').slice(-1));
    return Number.isInteger(digit) && digit >= 0 && digit <= 9 ? digit : null;
};

export const digitProcessorEngine = (tick: SpeedBotEngineTick): SpeedBotEngineTick | null => {
    if (!Number.isFinite(tick.quote) || !Number.isInteger(tick.digit) || tick.digit < 0 || tick.digit > 9 || !Number.isFinite(tick.epoch) || tick.epoch <= 0) return null;
    return { quote: tick.quote, digit: tick.digit, epoch: tick.epoch };
};

/** Selects the digit actually printed by the newest tick; it does not forecast. */
export const digitPickerAlgorithmsEngine = (ticks: SpeedBotEngineTick[]): number | null => {
    const latest = ticks[ticks.length - 1];
    return latest && Number.isInteger(latest.digit) ? latest.digit : null;
};

export const repetitionPatternsEngine = (ticks: SpeedBotEngineTick[]): { repeatedDigit: number | null; consecutiveCount: number } => {
    if (!ticks.length) return { repeatedDigit: null, consecutiveCount: 0 };
    const recent = ticks.slice(-WINDOW);
    const digit = recent[recent.length - 1].digit;
    let count = 0;
    for (let index = recent.length - 1; index >= 0 && recent[index].digit === digit; index -= 1) count += 1;
    return { repeatedDigit: count > 1 ? digit : null, consecutiveCount: count };
};

export const dataAnalysisEngine = (ticks: SpeedBotEngineTick[]): { digitFrequency: number[]; sampleSize: number } => {
    const frequency = Array<number>(10).fill(0);
    const recent = ticks.slice(-WINDOW);
    for (const tick of recent) if (Number.isInteger(tick.digit) && tick.digit >= 0 && tick.digit <= 9) frequency[tick.digit] += 1;
    return { digitFrequency: frequency, sampleSize: recent.length };
};

export const metricsEngine = (ticks: SpeedBotEngineTick[]) => {
    const recent = ticks.slice(-WINDOW);
    return {
        processedTicks: recent.length,
        distinctDigits: new Set(recent.map(tick => tick.digit)).size,
        observedDigit9Count: recent.filter(tick => tick.digit === 9).length,
    };
};

export const runSpeedBotBackgroundEngines = (tick: SpeedBotEngineTick, history: SpeedBotEngineTick[], pipSize: number) => {
    const recognizedDigit = digitRecognitionEngine(tick.quote, pipSize) ?? tick.digit;
    const processed = digitProcessorEngine({ ...tick, digit: recognizedDigit });
    if (!processed) return null;
    const alreadyLatest = history[history.length - 1]?.epoch === processed.epoch;
    const bounded = alreadyLatest ? history.slice(-WINDOW) : [...history.slice(-(WINDOW - 1)), processed];
    return {
        recognizedDigit: processed.digit,
        selectedObservedDigit: digitPickerAlgorithmsEngine(bounded),
        repetition: repetitionPatternsEngine(bounded),
        analysis: dataAnalysisEngine(bounded),
        metrics: metricsEngine(bounded),
    };
};
