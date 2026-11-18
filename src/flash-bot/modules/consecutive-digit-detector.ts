export type RepeatedDigitSignal = { id:string; digit:number; threshold:1; sequence:number[]; tickEpoch:number };

/**
 * Bulk entry detector: every individual tick whose last digit is 3–9 is
 * one eligible signal. No consecutive/repeated-digit confirmation is used.
 * Each tick is unique; reconnect/start resets the duplicate guard.
 */
export class ConsecutiveDigitDetector {
  private digits:number[]=[];
  private lastTickKey:string|null=null;
  private sequence=0;
  constructor(_threshold=1, private readonly capacity=120) {}
  setThreshold(_value:number) { /* Kept for API compatibility; no streak threshold applies. */ }
  reset() { this.digits=[]; this.lastTickKey=null; this.sequence=0; }
  getHistory() { return [...this.digits]; }
  push(digit:number,tickEpoch=Date.now()):RepeatedDigitSignal|null {
    if(!Number.isInteger(digit)||digit<0||digit>9)return null;
    this.digits.push(digit);
    if(this.digits.length>this.capacity)this.digits.shift();
    if(digit<3||digit>9)return null;
    const tickKey=String(tickEpoch)+':'+digit;
    if(tickKey===this.lastTickKey)return null;
    this.lastTickKey=tickKey;
    this.sequence++;
    return {id:'bulk-tick-'+tickEpoch+'-'+this.sequence+'-'+digit,digit,threshold:1,sequence:[...this.digits],tickEpoch};
  }
}
