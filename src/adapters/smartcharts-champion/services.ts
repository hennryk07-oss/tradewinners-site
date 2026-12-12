/**
 * Public market metadata for the standalone SmartChart workspace.
 * This terminal can run without the main Blockly dashboard, so it must not
 * depend on ApiHelpers being initialized by AppContent.
 */
import chart_api from '@/external/bot-skeleton/services/api/chart-api';
import type { TServices } from './types';

export function createServices(): TServices {
    return {
        async getActiveSymbols(): Promise<any> {
            if (!chart_api.api) throw new Error('Deriv chart API is not initialized');
            const response = await chart_api.api.send({ active_symbols: 'brief', product_type: 'basic' });
            if (response?.error) throw new Error(response.error.message || 'Deriv active symbols request failed');
            return Array.isArray(response?.active_symbols) ? response.active_symbols : [];
        },
        async getTradingTimes(): Promise<any> {
            // Trading hours are optional for the continuous synthetic indices
            // shown in this workspace. An empty map avoids depending on the
            // main dashboard's TradingTimes singleton.
            return {};
        },
    };
}
