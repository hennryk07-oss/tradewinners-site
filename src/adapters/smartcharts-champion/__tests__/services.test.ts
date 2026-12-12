/**
 * Unit tests for the standalone SmartChart services.
 * These services use chart_api directly and do not depend on ApiHelpers.
 */
import chart_api from '@/external/bot-skeleton/services/api/chart-api';
import { createServices } from '../services';

jest.mock('@/external/bot-skeleton/services/api/chart-api', () => ({
    __esModule: true,
    default: {
        api: {
            send: jest.fn(),
        },
    },
}));

describe('Standalone SmartChart services', () => {
    const mockSend = chart_api.api!.send as jest.Mock;

    beforeEach(() => {
        jest.clearAllMocks();
        (chart_api as any).api = { send: mockSend };
    });

    describe('getActiveSymbols', () => {
        it('requests and returns active symbols from Deriv', async () => {
            const symbols = [
                { symbol: 'R_50', display_name: 'Volatility 50 Index' },
                { symbol: 'frxEURUSD', display_name: 'EUR/USD' },
            ];
            mockSend.mockResolvedValue({ active_symbols: symbols });

            const result = await createServices().getActiveSymbols();

            expect(mockSend).toHaveBeenCalledWith({
                active_symbols: 'brief',
                product_type: 'basic',
            });
            expect(result).toEqual(symbols);
        });

        it('returns an empty array when Deriv returns no symbol array', async () => {
            mockSend.mockResolvedValue({ active_symbols: null });
            await expect(createServices().getActiveSymbols()).resolves.toEqual([]);
        });

        it('returns an empty array for an empty symbol list', async () => {
            mockSend.mockResolvedValue({ active_symbols: [] });
            await expect(createServices().getActiveSymbols()).resolves.toEqual([]);
        });

        it('throws a useful error when Deriv returns an API error', async () => {
            mockSend.mockResolvedValue({ error: { message: 'Not authorized' } });
            await expect(createServices().getActiveSymbols()).rejects.toThrow('Not authorized');
        });

        it('throws when the chart API is not initialized', async () => {
            (chart_api as any).api = null;
            await expect(createServices().getActiveSymbols()).rejects.toThrow(
                'Deriv chart API is not initialized'
            );
        });

        it('propagates transport errors', async () => {
            mockSend.mockRejectedValue(new Error('Connection lost'));
            await expect(createServices().getActiveSymbols()).rejects.toThrow('Connection lost');
        });
    });

    describe('getTradingTimes', () => {
        it('returns an empty map for the continuous synthetic-index workspace', async () => {
            await expect(createServices().getTradingTimes()).resolves.toEqual({});
        });
    });
});
