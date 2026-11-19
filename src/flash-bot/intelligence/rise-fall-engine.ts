import type { TickSample } from '../engine';
import { evaluateStrategyEngine, type StrategyEngineConfig, type StrategyEngineEvaluation, type StrategyQuote } from './strategy-engine-core';
import type { StrategyContractType } from './strategy-signal-evidence';

export class RiseFallEngine {
    readonly strategyId = 'rise-fall' as const;
    evaluate(samples: TickSample[], proposals: Partial<Record<StrategyContractType, StrategyQuote>>, config: StrategyEngineConfig): StrategyEngineEvaluation {
        return evaluateStrategyEngine(this.strategyId, samples, proposals, { ...config, durationTicks: config.durationTicks ?? 1 });
    }
}
