/** TradeWinners' separately registered Deriv application for SmartTrader. */
export const SMART_TRADER_APP_ID = '351cxvdGd2hNjSeFppaO4';
export const SMART_TRADER_REDIRECT_PATH = '/en/logged_inws.html';

export function getSmartTraderRedirectUri(): string {
  return `${window.location.origin}${SMART_TRADER_REDIRECT_PATH}`;
}
