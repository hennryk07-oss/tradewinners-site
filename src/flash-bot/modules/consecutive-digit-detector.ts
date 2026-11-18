export type RepeatedDigitSignal = { id: string; digit: number; threshold: number; sequence: number[]; tickEpoch: number };

/** Detects only an uninterrupted run of the same digit from 3 through 9. */
export class ConsecutiveDigitDetector {
  private digits: number[] = [];
  private locked = false;
  private streakId = 0;
  constructor(private threshold = 5, private readonly capacity = 120) { this.setThreshold(threshold); }
  setThreshold(value: number) {
    if (!Number.isInteger(value) || value < 2 || value > 30) throw new Error('Confirmation threshold must be an integer from 2 to 30.');
    this.threshold = value;
  }
  reset() { this.digits = []; this.locked = false; }
  getHistory() { return [...this.digits]; }
  push(digit: number, tickEpoch = Date.now()): RepeatedDigitSignal | null {
    if (!Number.isInteger(digit) || digit < 0 || digit > 9) return null;
    const previous = this.digits[this.digits.length - 1];
    if (previous !== digit) this.locked = false;
    this.digits.push(digit);
    if (this.digits.length > this.capacity) this.digits.shift();
    let run = 0;
    for (let i = this.digits.length - 1; i >= 0 && this.digits[i] === digit; i--) run++;
    if (digit < 3 || digit > 9 || run < this.threshold || this.locked) return null;
    this.locked = true;
    this.streakId++;
    return { id: 'bulk-' + tickEpoch + '-' + this.streakId + '-' + digit, digit, threshold: this.threshold, sequence: this.digits.slice(-run), tickEpoch };
  }
}
