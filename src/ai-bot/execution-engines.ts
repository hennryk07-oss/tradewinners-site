import type { DigitSample } from './green-digit-engine';
export const AI_BOT_TRIGGER_DIGITS = [3, 4, 5, 6] as const;
export function analyzeAiBotSniperTarget(input: { market: string; digit: number; epoch: number }) {
 const eligible=Number.isInteger(input.digit)&&AI_BOT_TRIGGER_DIGITS.includes(input.digit as 3|4|5|6)&&Number.isFinite(input.epoch)&&input.epoch>0&&Boolean(input.market);
 return {...input,eligible,lockedDigit:eligible?input.digit:null};
}
export function lockAiBotSniperSignal(signalId:string,locks:Set<string>) {
 if(!signalId||locks.has(signalId))return false;locks.add(signalId);if(locks.size>512)locks.delete(locks.values().next().value as string);return true;
}
export function createAiBotDualExecutionPlan<T extends {market:string;stake:string;stopLoss:string;targetProfit:string;martingale:boolean;enabled:boolean;excludedDigits:number[];ticks:number;_rowIndex?:number}>(row:T) {
 return [{...row,strategy:'OVER' as const,barrier:'2' as const},{...row,strategy:'UNDER' as const,barrier:'7' as const}];
}
export function analyzeAiBotPatterns(samples:readonly DigitSample[]) {
 const window=samples.slice(-10);let repeatedTail=0;
 if(window.length){repeatedTail=1;for(let i=window.length-2;i>=0&&window[i].digit===window[window.length-1].digit;i--)repeatedTail++;}
 const pairs=new Map<string,number>();for(let i=1;i<window.length;i++){const key=`${window[i-1].digit}${window[i].digit}`;pairs.set(key,(pairs.get(key)||0)+1);}
 return {sampleCount:window.length,repeatedTail,repeatedPairs:[...pairs.entries()].filter(([,count])=>count>1).map(([pattern,count])=>({pattern,count}))};
}
