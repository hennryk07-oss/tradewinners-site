export type Over3Contract = { contract_type: 'DIGITOVER'; barrier: 3; market: string; stake: number; duration: number; duration_unit: 't' };
export type DigitTick = { symbol: string; quote: number; epoch: number; pipSize: number };
export type DigitObservation = { tick: DigitTick; digit: number; repetitionCount: number; parityFlips: number; targetMatched: boolean };
const MAX_TICKS = 120;\nexport const OVER3_OBSERVERS = ['Digit-Picker Algorithms Engine','Repetition Patterns Engine','Digit Processor Engine','Data Analysis Engine','Live Feed Engine','Digit Recognition Engine','Sniper Target Engine'] as const;
/** Event-driven observers. No timers, polling, prediction, or execution vetoes. */
export class Over3DigitEngines {
  private ticks: DigitObservation[] = [];
  private lastEpoch = new Map<string, number>();
  process(raw: { symbol?: unknown; quote?: unknown; epoch?: unknown; pip_size?: unknown }): DigitObservation | null {
    const symbol=String(raw.symbol||'').trim(), quote=Number(raw.quote), epoch=Number(raw.epoch);
    if(!symbol || !Number.isFinite(quote) || !Number.isFinite(epoch) || epoch<=0) return null;
    if(epoch <= (this.lastEpoch.get(symbol) || 0)) return null;
    this.lastEpoch.set(symbol,epoch);
    const text=String(raw.quote), decimals=(text.split('.')[1]||'').length;
    const scaled=Math.round(quote*10**decimals);
    const digit=Math.abs(scaled)%10;
    const prior=this.ticks.filter(x=>x.tick.symbol===symbol).slice(-MAX_TICKS);
    const repetitionCount=prior.length && prior[prior.length-1].digit===digit ? prior[prior.length-1].repetitionCount+1 : 1;
    const parityFlips=prior.reduce((n,x,i)=>i>0 && (x.digit%2)!==(prior[i-1].digit%2)?n+1:n,0);
    const observation={tick:{symbol,quote,epoch,pipSize},digit,repetitionCount,parityFlips,targetMatched:digit===0||digit===2};
    this.ticks.push(observation); if(this.ticks.length>MAX_TICKS*20)this.ticks=this.ticks.slice(-MAX_TICKS*10);
    return observation;
  }
  snapshot(symbol?: string): DigitObservation[] { return this.ticks.filter(x=>!symbol||x.tick.symbol===symbol).slice(-MAX_TICKS); }
}
/** Pure contract builder; only one Over 3 contract is ever created. */
export function createOver3Contract(input:{market:string;stake:number;duration:number}):Over3Contract {
  const market=String(input.market||'').trim(), stake=Number(input.stake), duration=Number(input.duration);
  if(!/^[A-Z0-9_]{2,30}$/.test(market)) throw new Error('A valid volatility market is required.');
  if(!Number.isFinite(stake)||stake<=0) throw new Error('Stake must be greater than zero.');
  if(!Number.isInteger(duration)||duration<1||duration>7) throw new Error('Only 1–7 tick contracts can be executed.');
  return {contract_type:'DIGITOVER',barrier:3,market,stake,duration,duration_unit:'t'};
}
