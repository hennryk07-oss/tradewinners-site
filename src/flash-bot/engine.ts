export type TickSample = {digit:number; epoch:number; quote?:number};
export type DurationEstimate = {duration:number; observations:number; wins:number; probability:number; lowerBound:number};

// Entry triggers are restricted to digits 3 through 8; Over 2 itself still wins on 3 through 9.
export function isEligibleEntryDigit(digit:number):boolean {
  return Number.isInteger(digit)&&digit>=3&&digit<=9;
}
export function isOver2WinningDigit(digit:number):boolean {
  return Number.isInteger(digit)&&digit>=3&&digit<=9;
}

// Digit recognition and processing are deterministic helpers, not predictive AI.
export function recognizeDigit(quote:number, decimals:number):number {
  return Number(Number(quote).toFixed(decimals).replace('.','').slice(-1));
}
export function processSamples(samples:TickSample[]):TickSample[] {
  return samples.filter(x=>Number.isInteger(x.digit)&&x.digit>=0&&x.digit<=9&&Number.isFinite(x.epoch)).slice(-120);
}
export function detectRepetition(samples:TickSample[]):boolean {
  const recent=samples.slice(-12);
  let run=1;
  for(let i=recent.length-1;i>0;i--){if(recent[i].digit===recent[i-1].digit)run++;else break;}
  return run>=4;
}
export function analyzeMetrics(samples:TickSample[]) {
  const recent=samples.slice(-40), eligible=recent.filter(x=>isEligibleEntryDigit(x.digit)).length;
  return {sampleCount:samples.length,eligibleRate:recent.length?eligible/recent.length:0,latestDigit:recent.length?recent[recent.length-1].digit:null};
}
export function pickDigitCandidate(samples:TickSample[]):boolean {
  const metrics=analyzeMetrics(samples);
  return samples.length>=60&&metrics.eligibleRate>=0.55&&metrics.latestDigit!==null&&isEligibleEntryDigit(metrics.latestDigit);
}
export type MarketDirection = 'UP'|'DOWN'|'SIDEWAYS'|'INSUFFICIENT';
export function analyzeMarketDirection(samples:TickSample[]):MarketDirection {
  const prices=samples.slice(-8).map(sample=>sample.quote).filter((value):value is number=>Number.isFinite(value));
  if(prices.length<5)return 'INSUFFICIENT';
  const first=prices[0],last=prices[prices.length-1];
  if(first<=0)return 'INSUFFICIENT';
  const change=(last-first)/first;
  if(change>=0.00002)return 'UP';
  if(change<=-0.00002)return 'DOWN';
  return 'SIDEWAYS';
}
export function analyzeMarket(samples:TickSample[]) {
  const metrics=analyzeMetrics(samples);
  return {...metrics,repetitionTrap:detectRepetition(samples),eligible:pickDigitCandidate(samples)};
}
function wilsonLower(wins:number,n:number):number {
  if(!n)return 0;
  const z=1.645,p=wins/n,z2=z*z;
  return (p+z2/(2*n)-z*Math.sqrt((p*(1-p)+z2/(4*n))/n))/(1+z2/n);
}
export function estimateDuration(samples:TickSample[], duration:number):DurationEstimate {
  let observations=0,wins=0;
  // Only count observations initiated by a 3–9 entry digit; Over 2 wins on 3–9.
  for(let i=0;i+duration<samples.length;i++) if(isOver2WinningDigit(samples[i].digit)){
    observations++;
    if(isOver2WinningDigit(samples[i+duration].digit))wins++;
  }
  return {duration,observations,wins,probability:(wins+1)/(observations+2),lowerBound:wilsonLower(wins,observations)};
}
export function chooseBestDuration(estimates:Record<number,DurationEstimate>,quotes:Record<number,any>,stake:number):{duration:number;probability:number;expectedNet:number}|null {
  const candidates=[1,2].map(duration=>{
    const e=estimates[duration],q=quotes[duration];
    if(!e||e.observations<20||!q?.id)return null;
    const payout=Number(q.payout),cost=Number(q.ask_price);
    if(!Number.isFinite(payout)||!Number.isFinite(cost)||cost<=0||cost>stake||payout<=cost)return null;
    // Historical frequency is used only to rank available durations. It is not a
    // forecast or proof of an edge, so it must not impose an unrealistic confidence
    // threshold that prevents the execution engine from ever reaching a valid quote.
    return {duration,probability:e.probability,expectedNet:e.probability*payout-cost};
  }).filter((x):x is {duration:number;probability:number;expectedNet:number}=>Boolean(x));
  candidates.sort((a,b)=>b.expectedNet-a.expectedNet);
  // Select the best valid quote among durations with enough observations. This is
  // execution selection, not a claim that the historical sample predicts the next digit.
  return candidates[0]||null;
}


// Timing engine: choose from live quotes only. Prefer the shorter 1-tick
// contract when valid; use 2 ticks as a fallback. This is execution timing,
// not a prediction of the next random digit.
export function selectTimingQuote(quotes:Record<number,any>,stake:number):{duration:number;quote:any}|null {
  for(const duration of [1,2]) {
    const quote=quotes[duration];
    const cost=Number(quote?.ask_price),payout=Number(quote?.payout);
    if(quote?.id&&Number.isFinite(cost)&&Number.isFinite(payout)&&cost>0&&cost<=stake&&payout>cost) {
      return {duration,quote};
    }
  }
  return null;
}


/** Flash AI Over 2 uses 0 or 1 as the live cursor confirmation for the next one-tick contract. */
export function isFlashOver2TriggerDigit(digit: number): boolean {
  return Number.isInteger(digit) && (digit === 0 || digit === 1);
}
