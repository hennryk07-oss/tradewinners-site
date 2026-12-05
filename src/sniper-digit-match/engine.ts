export type SniperDigit = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
export const SNIPER_MARKETS = ['R_10','R_25','R_50','R_75','R_100','1HZ10V','1HZ15V','1HZ25V','1HZ30V','1HZ50V','1HZ75V','1HZ90V','1HZ100V'] as const;
export type SniperTick = { digit: SniperDigit; epoch: number; quote: number };
export type TargetMode = 'single' | 'two' | 'three' | 'adaptive';
export type DigitProposal = {
  id: string; contract_type: string; underlying_symbol: string; barrier: string | number;
  ask_price: number | string; payout: number | string; spot_time: number | string; valid_to?: number | string | null;
};
export type DigitRank = {
  digit: SniperDigit; count: number; historicalFrequency: number; recentFrequency: number; trainingWins: number;
  trainingObservations: number; trainingRate: number; holdoutWins: number;
  holdoutObservations: number; holdoutRate: number; wilsonLowerBound: number;
  breakEvenProbability: number | null; conservativeExpectedNet: number | null;
  eligible: boolean; reason: string;
};
export type SniperAnalysis = {
  sampleCount: number; latestDigit: SniperDigit | null; latestDigits: SniperDigit[];
  rankings: DigitRank[]; selectedTargets: DigitRank[]; mode: TargetMode;
  repetitions: { latestRun: number; longestRun: number; repeatedPairs: number; repeatedTriples: number; topPairs: Array<{pattern:string;count:number}>; topTriples: Array<{pattern:string;count:number}> };
};
const DIGITS: SniperDigit[] = [0,1,2,3,4,5,6,7,8,9];

export function recognizeLastDigit(quote: number, decimalPlaces: number): SniperDigit {
  if (!Number.isFinite(quote) || !Number.isInteger(decimalPlaces) || decimalPlaces < 0 || decimalPlaces > 10) {
    throw new Error('A valid quote and Deriv decimal precision are required.');
  }
  const fixed = quote.toFixed(decimalPlaces);
  const digit = Number(fixed.replace('.', '').slice(-1));
  if (!Number.isInteger(digit) || digit < 0 || digit > 9) throw new Error('Could not read the final quote digit.');
  return digit as SniperDigit;
}

export function normalizeSniperTicks(ticks: Array<{digit:number;epoch:number;quote:number}>, maximum = 1200): SniperTick[] {
  if (!Number.isInteger(maximum) || maximum < 1) throw new Error('A positive rolling window is required.');
  // The Python engine requires strictly increasing integer-second epochs.
  // Deriv can stream more than one quote in the same second; retain the newest
  // quote for that second so a valid market window is not rejected upstream.
  const unique = new Map<number, SniperTick>();
  for (const tick of ticks) {
    if (Number.isInteger(tick.digit) && tick.digit >= 0 && tick.digit <= 9 &&
      Number.isSafeInteger(tick.epoch) && tick.epoch > 0 && Number.isFinite(tick.quote)) {
      unique.set(tick.epoch, { ...tick, digit: tick.digit as SniperDigit });
    }
  }
  return [...unique.values()].sort((a,b)=>a.epoch-b.epoch).slice(-maximum);
}

export type DigitEngineStage = 'digit-recognition'|'digit-processing'|'digit-processor'|'repetition-patterns'|'data-analysis'|'digit-picker-algorithms';
export type DigitIntelligenceSnapshot = {
  processedTicks:number;
  frequencies:Array<{digit:SniperDigit;count:number;frequency:number;recentFrequency:number;score:number}>;
  topCandidates:SniperDigit[];
  repetitions:ReturnType<typeof analyzeRepetitions>;
  stages:Record<DigitEngineStage,'complete'|'skipped'>;
};

/**
 * Bounded background intelligence pipeline. It only ranks observed digits;
 * its score is not a calibrated probability and never authorizes a purchase.
 */
export function runDigitIntelligencePipeline(
  inputTicks:Array<{digit:number;epoch:number;quote:number}>,
  maximum=1200
):DigitIntelligenceSnapshot {
  const ticks=normalizeSniperTicks(inputTicks,Math.min(1200,maximum));
  const stages:Record<DigitEngineStage,'complete'|'skipped'>={
    'digit-recognition':'skipped','digit-processing':'skipped','digit-processor':'skipped',
    'repetition-patterns':'skipped','data-analysis':'skipped','digit-picker-algorithms':'skipped'
  };
  if(!ticks.length)return {processedTicks:0,frequencies:[],topCandidates:[],repetitions:analyzeRepetitions([]),stages};
  // Recognition stage validates the already precision-normalized final digits.
  const recognized=ticks.map(t=>t.digit).filter(d=>Number.isInteger(d)&&d>=0&&d<=9);
  stages['digit-recognition']='complete';
  // Processing stages operate on a capped rolling window, never an unbounded history.
  const counts=Array(10).fill(0) as number[];
  const recentCounts=Array(10).fill(0) as number[];
  for(const digit of recognized)counts[digit]++;
  const recent=recognized.slice(-Math.min(100,recognized.length));
  for(const digit of recent)recentCounts[digit]++;
  stages['digit-processing']='complete';
  stages['digit-processor']='complete';
  const repetitions=analyzeRepetitions(ticks);
  stages['repetition-patterns']='complete';
  const frequencies=DIGITS.map(digit=>{
    const frequency=recognized.length?counts[digit]/recognized.length:0;
    const recentFrequency=recent.length?recentCounts[digit]/recent.length:0;
    return {digit,count:counts[digit],frequency,recentFrequency,score:0.55*frequency+0.45*recentFrequency};
  });
  stages['data-analysis']='complete';
  frequencies.sort((a,b)=>b.score-a.score||b.frequency-a.frequency||a.digit-b.digit);
  stages['digit-picker-algorithms']='complete';
  return {processedTicks:recognized.length,frequencies,topCandidates:frequencies.slice(0,3).map(x=>x.digit),repetitions,stages};
}

export function analyzeRepetitions(ticks: Array<{digit:number;epoch:number;quote:number}>) {
  const digits = ticks.map(t=>t.digit);
  let latestRun = 0, longestRun = 0, run = 0, previous = -1;
  for (const digit of digits) { run = digit === previous ? run + 1 : 1; longestRun = Math.max(longestRun, run); previous = digit; }
  for (let i=digits.length-1;i>=0 && digits.length && digits[i]===digits[digits.length-1];i--) latestRun++;
  const pairs = new Map<string,number>(), triples = new Map<string,number>();
  for(let i=0;i+1<digits.length;i++){const key=digits.slice(i,i+2).join('');pairs.set(key,(pairs.get(key)||0)+1);}
  for(let i=0;i+2<digits.length;i++){const key=digits.slice(i,i+3).join('');triples.set(key,(triples.get(key)||0)+1);}
  const topPairs=[...pairs.entries()].filter(([,count])=>count>1).sort((a,b)=>b[1]-a[1]).slice(0,5).map(([pattern,count])=>({pattern,count}));
  const topTriples=[...triples.entries()].filter(([,count])=>count>1).sort((a,b)=>b[1]-a[1]).slice(0,5).map(([pattern,count])=>({pattern,count}));
  return {latestRun,longestRun,repeatedPairs:[...pairs.values()].filter(n=>n>1).length,repeatedTriples:[...triples.values()].filter(n=>n>1).length,topPairs,topTriples};
}

function wilsonLowerBound(wins:number, observations:number):number {
  if(observations<=0)return 0;
  const z=1.96,p=wins/observations,z2=z*z;
  const center=p+z2/(2*observations);
  const margin=z*Math.sqrt((p*(1-p)+z2/(4*observations))/observations);
  return Math.max(0,(center-margin)/(1+z2/observations));
}

/** Ranks all ten digits from training data; the chronological holdout is never used to tune the ranking. */
export function analyzeSniperTargets(input:{
  ticks:SniperTick[]; proposals?:Partial<Record<SniperDigit,DigitProposal>>;
  mode?:TargetMode; minimumSamples?:number; maximumSamples?:number; maximumTargets?:number; symbol?:string; stake?:number; nowEpoch?:number;
}):SniperAnalysis {
  const intelligence=runDigitIntelligencePipeline(input.ticks,input.maximumSamples??700);
  const ticks=normalizeSniperTicks(input.ticks,input.maximumSamples??700);
  const mode=input.mode||'single';
  const minimum=input.minimumSamples??500;
  const counts=intelligence.frequencies.slice().sort((a,b)=>a.digit-b.digit).map(item=>item.count);
  const recentTicks=ticks.slice(-Math.min(100,ticks.length));
  const recentCounts=intelligence.frequencies.slice().sort((a,b)=>a.digit-b.digit).map(item=>Math.round(item.recentFrequency*recentTicks.length));
  const split=Math.floor(ticks.length*0.7);
  const training=ticks.slice(0,split), holdout=ticks.slice(split);
  const trainingObservations=Math.max(0,training.length-1), holdoutObservations=Math.max(0,holdout.length-1);
  const rankings:DigitRank[]=DIGITS.map(digit=>{
    let trainingWins=0,holdoutWins=0;
    for(let i=0;i+1<training.length;i++)if(training[i+1].digit===digit)trainingWins++;
    for(let i=0;i+1<holdout.length;i++)if(holdout[i+1].digit===digit)holdoutWins++;
    const proposal=input.proposals?.[digit];
    const cost=Number(proposal?.ask_price), payout=Number(proposal?.payout);
    const now=input.nowEpoch??Math.floor(Date.now()/1000);
    const validTo=proposal?.valid_to==null?null:Number(proposal.valid_to);
    const proposalWindowValid=proposal?.valid_to==null||(Number.isFinite(validTo)&&Number(validTo)>now);
    const proposalValid=Boolean(proposal?.id && proposal.contract_type==='DIGITMATCH' &&
      (!input.symbol || proposal.underlying_symbol===input.symbol) && Number(proposal.barrier)===digit &&
      Number.isFinite(cost) && cost>0 && (input.stake===undefined || Math.abs(cost-input.stake)<=0.000001) &&
      Number.isFinite(payout) && payout>cost && Number.isFinite(Number(proposal.spot_time)) &&
      Number(proposal.spot_time)<=now+2 && now-Number(proposal.spot_time)<=5 && proposalWindowValid);
    const breakEvenProbability=proposalValid?cost/payout:null;
    const trainingRate=trainingObservations?(trainingWins+1)/(trainingObservations+10):0;
    const holdoutRate=holdoutObservations?holdoutWins/holdoutObservations:0;
    const lower=wilsonLowerBound(holdoutWins,holdoutObservations);
    const expected=proposalValid?lower*payout-cost:null;
    const enough=ticks.length>=minimum && trainingObservations>=100 && holdoutObservations>=50;
    const eligible=Boolean(enough && proposalValid && breakEvenProbability!==null &&
      trainingRate>breakEvenProbability && lower>breakEvenProbability && expected!==null && expected>0);
    let reason='Collecting a bounded evidence window.';
    if(ticks.length>=minimum && !proposalValid)reason='Waiting for a fresh, exact DIGITMATCH quote.';
    if(enough && proposalValid && !eligible)reason='Forward-tested evidence did not clear this contract’s break-even threshold.';
    if(eligible)reason='Passed the independent holdout and live proposal payout checks.';
    return {digit,count:counts[digit],historicalFrequency:ticks.length?counts[digit]/ticks.length:0,
      recentFrequency:recentTicks.length?recentCounts[digit]/recentTicks.length:0,
      trainingWins,trainingObservations,trainingRate,holdoutWins,holdoutObservations,holdoutRate,
      wilsonLowerBound:lower,breakEvenProbability,conservativeExpectedNet:expected,eligible,reason};
  });
  const pickerScores=new Map(intelligence.frequencies.map(item=>[item.digit,item.score]));
  rankings.sort((a,b)=>b.trainingRate-a.trainingRate || (pickerScores.get(b.digit)||0)-(pickerScores.get(a.digit)||0) || b.historicalFrequency-a.historicalFrequency || a.digit-b.digit);
  const maximum=Math.max(1,Math.min(3,input.maximumTargets??3));
  const requested=mode==='single'?1:mode==='two'?2:mode==='three'?3:maximum;
  const selectedTargets=rankings.filter(r=>r.eligible)
    .sort((a,b)=>(b.conservativeExpectedNet??-Infinity)-(a.conservativeExpectedNet??-Infinity))
    .slice(0,requested);
  return {sampleCount:ticks.length,latestDigit:ticks.length?ticks[ticks.length-1].digit:null,
    latestDigits:ticks.slice(-20).map(t=>t.digit),rankings,selectedTargets,mode,repetitions:intelligence.repetitions};
}

export type LiveForwardDigitStats={digit:SniperDigit;wins:number;observations:number;rate:number|null};
/** Tracks genuine live next-tick outcomes for targets selected before the next observation. */
export class LiveForwardTestTracker{
 private pending:Array<{afterSequence:number;digits:SniperDigit[]}>=[];
 private totals=Array.from({length:10},()=>({wins:0,observations:0}));
 schedule(digits:SniperDigit[],afterSequence:number):void{
  const unique=[...new Set(digits)].filter(d=>Number.isInteger(d)&&d>=0&&d<=9);
  if(unique.length&&Number.isSafeInteger(afterSequence)&&afterSequence>=0)this.pending.push({afterSequence,digits:unique});
 }
 observe(digit:SniperDigit,sequence:number):LiveForwardDigitStats[]{
  const due=this.pending.filter(item=>sequence>item.afterSequence);
  this.pending=this.pending.filter(item=>sequence<=item.afterSequence);
  for(const forecast of due)for(const target of forecast.digits){const stat=this.totals[target];stat.observations++;if(digit===target)stat.wins++;}
  return this.snapshot();
 }
 snapshot():LiveForwardDigitStats[]{
  return this.totals.map((stat,index)=>({digit:index as SniperDigit,wins:stat.wins,observations:stat.observations,rate:stat.observations?stat.wins/stat.observations:null}));
 }
 reset():void{this.pending=[];this.totals=Array.from({length:10},()=>({wins:0,observations:0}));}
}

export function buildDigitMatchProposalRequest(input:{symbol:string;stake:number;currency:string;digit:SniperDigit}):Record<string,unknown>{
 if(!/^[A-Z0-9_]{2,30}$/.test(input.symbol))throw new Error('A valid Deriv market symbol is required.');
 if(!Number.isFinite(input.stake)||input.stake<=0||input.stake>1000)throw new Error('A valid fixed stake is required.');
 if(!/^[A-Z]{3}$/.test(input.currency))throw new Error('A valid account currency is required.');
 if(!Number.isInteger(input.digit)||input.digit<0||input.digit>9)throw new Error('A Digit Match target must be between 0 and 9.');
 return {proposal:1,amount:input.stake,basis:'stake',contract_type:'DIGITMATCH',currency:input.currency,
  duration:1,duration_unit:'t',underlying_symbol:input.symbol,barrier:String(input.digit)};
}

/** Fail closed unless Deriv explicitly lists DIGITMATCH and a one-tick duration. */
export function supportsOneTickDigitMatch(contracts:unknown):boolean{
 if(!Array.isArray(contracts))return false;
 const match=contracts.find(item=>!!item&&typeof item==='object'&&(item as Record<string,unknown>).contract_type==='DIGITMATCH') as Record<string,unknown>|undefined;
 if(!match)return false;
 const parse=(value:unknown):number|null=>{
  if(typeof value!=='string')return null;
  const found=value.trim().match(/^(\d+)\s*t$/i);
  if(!found)return null;
  const ticks=Number(found[1]);return Number.isSafeInteger(ticks)&&ticks>=1?ticks:null;
 };
 const minimum=parse(match.min_contract_duration);
 const maximum=parse(match.max_contract_duration)??(typeof match.max_contract_duration==='string'&&/^\d+\s*[mhd]$/i.test(match.max_contract_duration.trim())?Number.POSITIVE_INFINITY:null);
 return minimum!==null&&maximum!==null&&minimum<=1&&maximum>=1;
}


/** Bounds consecutive analysis cycles that produce no qualified target. */
export class SniperScanBudget {
 private misses=0;
 constructor(private readonly maximumUnqualifiedCycles=3){
  if(!Number.isInteger(maximumUnqualifiedCycles)||maximumUnqualifiedCycles<1)throw new Error('A positive analysis-cycle limit is required.');
 }
 recordNoSignal():boolean{this.misses++;return this.misses>=this.maximumUnqualifiedCycles;}
 recordSignal():void{this.misses=0;}
 reset():void{this.misses=0;}
 get consecutiveNoSignalCycles():number{return this.misses;}
}

export function buildDigitMatchBuyRequest(proposalId:string,askPrice:number):Record<string,unknown>{
 if(typeof proposalId!=='string'||proposalId.length<1||proposalId.length>128)throw new Error('A valid Deriv proposal ID is required.');
 if(!Number.isFinite(askPrice)||askPrice<=0)throw new Error('A valid quoted purchase price is required.');
 return {buy:proposalId,price:askPrice};
}


/** Stops new entries after the configured consecutive losing-settlement limit. */
export class SniperLossGuard {
 private consecutiveLosses=0;
 constructor(private readonly maximumConsecutiveLosses=1){
  if(!Number.isInteger(maximumConsecutiveLosses)||maximumConsecutiveLosses<1)throw new Error('A positive consecutive-loss limit is required.');
 }
 recordSettlement(profit:number):boolean{
  if(!Number.isFinite(profit))throw new Error('A finite settled profit is required.');
  if(profit<0)this.consecutiveLosses++;
  else if(profit>0)this.consecutiveLosses=0;
  return this.consecutiveLosses>=this.maximumConsecutiveLosses;
 }
 reset():void{this.consecutiveLosses=0;}
 get lossStreak():number{return this.consecutiveLosses;}
}
