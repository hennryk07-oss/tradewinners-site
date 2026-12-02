/**
 * SPEED BOT's event-driven execution guards.
 *
 * Multi-strike is intentionally sequential: each fresh qualifying tick can arm one
 * proposal, but a new strike is not requested until the previous contract settles
 * and the account portfolio is verified clear. This avoids concurrent BUY races.
 */

export type SpeedBotTickCandidate = {
    digit: number;
    epoch: number;
    previousEpoch: number | null;
    nowEpoch: number;
};

export const isFreshDigitStrike = ({
    digit,
    epoch,
    previousEpoch,
    nowEpoch,
}: SpeedBotTickCandidate): boolean => {
    if (digit !== 9 || !Number.isFinite(epoch) || epoch <= 0) return false;
    if (previousEpoch !== null && epoch === previousEpoch) return false;
    const ageSeconds = nowEpoch - epoch;
    return ageSeconds >= -2 && ageSeconds <= 2;
};

export type SpeedBotRiskSnapshot = {
    completedTrades: number;
    maxTrades: number;
    sessionProfit: number;
    targetProfit: number;
    stopLoss: number;
    stake: number;
    balance: number;
};

/**
 * Returns a human-readable stop reason, or null when another single strike
 * may proceed. Called before proposal creation and again against Deriv's quote
 * immediately before BUY.
 */
export const getSpeedBotRiskBlock = ({
    completedTrades,
    maxTrades,
    sessionProfit,
    targetProfit,
    stopLoss,
    stake,
    balance,
}: SpeedBotRiskSnapshot): string | null => {
    if (!Number.isInteger(maxTrades) || maxTrades < 1 || maxTrades > 100) {
        return 'Maximum sequential strikes must be between 1 and 100. Automation stopped.';
    }
    if (completedTrades >= maxTrades) {
        return 'Maximum sequential strikes reached. Automation stopped.';
    }
    if (targetProfit > 0 && sessionProfit >= targetProfit) {
        return 'Target Profit reached. Automation stopped.';
    }
    if (stopLoss > 0 && sessionProfit <= -stopLoss) {
        return 'Stop Loss reached. Automation stopped.';
    }
    if (!Number.isFinite(stake) || stake <= 0) {
        return 'Stake is invalid. Automation stopped.';
    }
    if (!Number.isFinite(balance) || balance < stake) {
        return 'Insufficient verified balance for the next strike. Automation stopped.';
    }
    return null;
};
