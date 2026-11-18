// Background Sniper Engine entry gate. It is deliberately a strict digit
// eligibility check only: it does not claim to predict random outcomes.
export function isSniperEntryDigit(digit:number):boolean {
  return Number.isInteger(digit)&&digit>=3&&digit<=8;
}
