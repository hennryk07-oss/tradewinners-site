import type { TickSample } from '../engine';
import { analyzeParityLayers, type ParityAnalysisReport } from './parity-analysis-layers';
import { evaluateStrategyEngine, type StrategyEngineConfig, type StrategyEngineEvaluation, type StrategyQuote } from './strategy-engine-core';
import type { StrategyContractType } from './strategy-signal-evidence';

export type ParityEngineEvaluation = StrategyEngineEvaluation & {
    analysis: ParityAnalysisReport;
};

export class ParityEngine {
    readonly strategyId = 'parity' as const;

    evaluate(
        samples: TickSample[],
        proposals: Partial<Record<StrategyContractType, StrategyQuote>>,
        config: StrategyEngineConfig,
    ): ParityEngineEvaluation {
        const evaluation = evaluateStrategyEngine(this.strategyId, samples, proposals, {
            ...config,
            durationTicks: config.durationTicks ?? 1,
        });
        const analysis = analyzeParityLayers(samples, proposals, evaluation);
        if (analysis.blocked > 0) {
            return {
                ...evaluation,
                candidate: null,
                status: 'STAND_ASIDE',
                reason: 'Parity safety layer blocked execution. ' +
                    analysis.layers.filter(layer => layer.blocking).map(layer => layer.name + ': ' + layer.detail).join(' '),
                analysis,
            };
        }
        return { ...evaluation, analysis };
    }
}
