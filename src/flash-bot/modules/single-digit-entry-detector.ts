export type SingleDigitSignal = { id:string; digit:number; threshold:1; sequence:number[]; tickEpoch:number };

/** Emits one entry signal for each distinct live tick whose final digit is 3–9. */
export class SingleDigitEntryDetector {
  private digits:number[]=[];
  private sequence=0;
  private lastTickKey:string|null=null;
  constructor(_legacyThreshold=1, private readonly capacity=120) {}
  setThreshold(_value:number) { /* Legacy compatibility: entry is one tick, never a repeated streak. */ }
  reset() { this.digits=[]; this.sequence=0; this.lastTickKey=null; }
  getHistory() { return [...this.digits]; }
  push(digit:number,tickEpoch=Date.now()):SingleDigitSignal|null {
    if(!Number.isInteger(digit)||digit<0||digit>9)return null;
    this.digits.push(digit);if(this.digits.length>this.capacity)this.digits.shift();
    if(digit<3||digit>9)return null;
    const key=String(tickEpoch)+':'+digit;
    if(key===this.lastTickKey)return null;
    this.lastTickKey=key;this.sequence++;
    return {id:'bulk-'+tickEpoch+'-'+this.sequence+'-'+digit,digit,threshold:1,sequence:[digit],tickEpoch};
  }
}
