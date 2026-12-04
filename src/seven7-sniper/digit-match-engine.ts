export type SniperDigit = 0|1|2|3|4|5|6|7|8|9;
export type SniperTick = { digit: SniperDigit; epoch: number; quote?: number };
export type DigitTargetMode = 'single'|'two'|'three'|'adaptive';
export type DigitRank = {
  digit: SniperDigit; count: number; historicalFrequency: number; recentCount: number;
  recentFrequency: number; forwardWins: number; forwardObservations: number;
  forwardAccuracy: number|null; wilsonLowerBound: number; breakEvenProbability: number|null;
  eligibleForExecution: boolean;
};
export type SniperAnalysis = { samples: number; latestDigit: SniperDigit|null; ranks: DigitRank[]; selected: SniperDigit[]; window: number; holdoutSize: number };
const DIGITS: SniperDigit[] = [0,1,2,3,4,5,6,7,8,9];
export function decimalPlacesFromPipStep(step:number):number {
  if(!Number.isFinite(step)||step<=0) throw new Error('A valid market pip step is required.');
  const [coefficient,exponentText]=step.toString().toLowerCase().split('e');
  const places=(coefficient.split('.')[1]||'').length-(exponentText?Number(exponentText):0);
  if(!Number.isInteger(places)||places<0||places>10) throw new Error('Unsupported quote precision.');
  return places;
}
export function recognizeSniperDigit(quote:number,pipStep:number):SniperDigit {
  if(!Number.isFinite(quote)) throw new Error('A finite quote is required.');
  const digits=Number(quote).toFixed(decimalPlacesFromPipStep(pipStep)).replace('.','');
  const digit=Number(digits.slice(-1));
  if(!Number.isInteger(digit)||digit<0||digit>9) throw new Error('Could not extract final quote digit.');
  return digit as SniperDigit;
}
export function normalizeSniperTicks(samples:SniperTick[],maximum=2000):SniperTick[] {
  if(!Number.isInteger(maximum)||maximum<1) throw new Error('Window must be a positive integer.');
  const unique=new Map<number,SniperTick>();
  for(const sample of samples) if(Number.isFinite(sample.epoch)&&Number.isInteger(sample.digit)&&sample.digit>=0&&sample.digit<=9&&(sample.quote===undefined||Number.isFinite(sample.quote))) unique.set(sample.epoch,{...sample});
  return [...unique.values()].sort((a,b)=>a.epoch-b.epoch).slice(-maximum);
}
function wilsonLower(wins:number,n:number):number {
  if(n<=0)return 0;
  const z=1.96,p=wins/n,z2=z*z;
  return Math.max(0,(p+z2/(2*n)-z*Math.sqrt((p*(1-p)+z2/(4*n))/n))/(1+z2/n));
}
export function analyzeSniperDigits(input:{samples:SniperTick[];window?:number;mode?:DigitTargetMode;breakEvenProbability?:number;maxTargets?:number}):SniperAnalysis {
  const window=Math.max(20,Math.min(2000,Math.floor(input.window||500)));
  const samples=normalizeSniperTicks(input.samples,2000);
  const recent=samples.slice(-window);
  const split=Math.floor(samples.length*.8);
  const training=samples.slice(0,split);
  const holdout=samples.slice(split);
  const holdoutObservations=Math.max(0,holdout.length-1);
  const breakEven=Number.isFinite(input.breakEvenProbability)?Math.max(0,Math.min(1,input.breakEvenProbability!)):null;
  const ranks= DIGITS.map(digit=>{
    const count=samples.filter(x=>x.digit===digit).length;
    const recentCount=recent.filter(x=>x.digit===digit).length;
    const forwardWins=holdout.slice(1).filter(x=>x.digit===digit).length;
    const forwardAccuracy=holdoutObservations>=1?forwardWins/holdoutObservations:null;
    const lower=wilsonLower(forwardWins,holdoutObservations);
    return {digit,count,historicalFrequency:samples.length?count/samples.length:0,recentCount,recentFrequency:recent.length?recentCount/recent.length:0,forwardWins,forwardObservations:holdoutObservations,forwardAccuracy,wilsonLowerBound:lower,breakEvenProbability:breakEven,eligibleForExecution:holdoutObservations>=50&&breakEven!==null&&lower>breakEven};
  }).sort((a,b)=>b.recentFrequency-a.recentFrequency||b.historicalFrequency-a.historicalFrequency||a.digit-b.digit);
  const mode=input.mode||'two';
  const max=input.maxTargets??(mode==='single'?1:mode==='two'?2:mode==='three'?3:3);
  const count=Math.max(1,Math.min(3,Math.floor(max)));
  const selected=ranks.slice(0,mode==='adaptive'?Math.min(count,Math.max(1,ranks.filter(x=>x.recentFrequency>=.08).length)):count).map(x=>x.digit);
  return {samples:samples.length,latestDigit:samples.length?samples[samples.length-1].digit:null,ranks,selected,window,holdoutSize:holdoutObservations};
}
export function buildSniperDigitMatchProposal(symbol:string,stake:number,currency:string,digit:SniperDigit):Record<string,unknown> {
  if(!/^[A-Z0-9_]+$/.test(symbol))throw new Error('Invalid Deriv symbol.');
  if(!Number.isFinite(stake)||stake<=0)throw new Error('Stake must be positive.');
  if(!/^[A-Z]{3}$/.test(currency))throw new Error('Invalid account currency.');
  return {proposal:1,amount:stake,basis:'stake',contract_type:'DIGITMATCH',currency,duration:1,duration_unit:'t',underlying_symbol:symbol,barrier:String(digit),subscribe:1};
}
export function validateSniperProposal(proposal:any,expected:{symbol:string;stake:number;currency:string;digit:SniperDigit;nowEpoch:number}):boolean {
  if(!proposal?.id||proposal.contract_type!=='DIGITMATCH'||proposal.underlying_symbol!==expected.symbol||Number(proposal.barrier)!==expected.digit)return false;
  const cost=Number(proposal.ask_price),payout=Number(proposal.payout),spot=Number(proposal.spot_time),validTo=Number(proposal.valid_to);
  return Number.isFinite(cost)&&Math.abs(cost-expected.stake)<1e-6&&Number.isFinite(payout)&&payout>cost&&Number.isFinite(spot)&&spot<=expected.nowEpoch+2&&expected.nowEpoch-spot<=5&&Number.isFinite(validTo)&&validTo>expected.nowEpoch;
}
