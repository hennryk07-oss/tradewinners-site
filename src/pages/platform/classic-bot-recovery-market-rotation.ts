import { CLASSIC_BOT_MARKETS } from './classic-bot-multi-market-scanner';

/**
 * Bounds how long recovery analysis can stay focused on one volatility index.
 * This is a market-rotation policy, not a signal or a prediction.
 */
export class ClassicBotRecoveryMarketRotation {
  private index = 0;
  private ticksOnMarket = 0;
  private startedAt = 0;
  private visitedMarkets = 0;
  private completedCycle = false;

  constructor(
    private readonly markets: readonly string[] = CLASSIC_BOT_MARKETS,
    private readonly maxDwellMs = 12_000,
    private readonly maxTicksPerMarket = 20,
  ) {
    if (markets.length === 0) throw new Error('Recovery market rotation requires at least one market.');
    if (!Number.isFinite(maxDwellMs) || maxDwellMs <= 0) throw new Error('Recovery dwell time must be positive.');
    if (!Number.isSafeInteger(maxTicksPerMarket) || maxTicksPerMarket <= 0) throw new Error('Recovery tick limit must be positive.');
  }

  start(preferredMarket?: string, now = Date.now()): string {
    const preferredIndex = preferredMarket ? this.markets.indexOf(preferredMarket) : -1;
    this.index = preferredIndex >= 0 ? preferredIndex : 0;
    this.ticksOnMarket = 0;
    this.startedAt = now;
    this.visitedMarkets = 1;
    this.completedCycle = false;
    return this.currentMarket;
  }

  /** Begin with the next index after the one that just produced a loss. */
  startNext(previousMarket?: string, now = Date.now()): string {
    const previousIndex = previousMarket ? this.markets.indexOf(previousMarket) : -1;
    this.index = previousIndex >= 0 ? (previousIndex + 1) % this.markets.length : 0;
    this.ticksOnMarket = 0;
    this.startedAt = now;
    this.visitedMarkets = 1;
    this.completedCycle = false;
    return this.currentMarket;
  }

  get currentMarket(): string {
    return this.markets[this.index];
  }

  /** True after one bounded pass over every configured market. */
  get cycleComplete(): boolean {
    return this.completedCycle;
  }

  /** Move on after either the time budget or fresh-tick budget is exhausted. */
  advanceIfExpired(now = Date.now()): boolean {
    if (this.startedAt === 0) {
      this.start(undefined, now);
      return false;
    }
    if (now - this.startedAt < this.maxDwellMs && this.ticksOnMarket < this.maxTicksPerMarket) return false;
    if (this.visitedMarkets >= this.markets.length) {
      this.completedCycle = true;
      return true;
    }
    this.advance(now);
    return true;
  }

  /** Count only fresh ticks from the currently selected market. */
  recordFreshTick(symbol: string, now = Date.now()): boolean {
    if (symbol !== this.currentMarket) return false;
    this.ticksOnMarket += 1;
    return this.advanceIfExpired(now);
  }

  private advance(now: number): void {
    this.index = (this.index + 1) % this.markets.length;
    this.ticksOnMarket = 0;
    this.startedAt = now;
    this.visitedMarkets += 1;
  }
}
