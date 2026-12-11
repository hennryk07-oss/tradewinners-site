/** Shared SEVEN 7 Deriv application used by Hybrid AI and Smart Trader. */
export const SMART_TRADER_APP_ID = '351cxvdGd2hNjSeFppaO4';
export const SMART_TRADER_REDIRECT_PATH = '/en/logged_inws.html';

export function getSmartTraderRedirectUri(): string {
  return `https://tradewinners-site.analyzetool708.workers.dev${SMART_TRADER_REDIRECT_PATH}`;
}
