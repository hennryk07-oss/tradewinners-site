/** Shared SEVEN 7 Deriv application used by Hybrid AI and Smart Trader. */
export const SMART_TRADER_APP_ID = '34ZkCrLF2vSsE35nuxJoy';
export const SMART_TRADER_REDIRECT_PATH = '/en/logged_inws.html';

export function getSmartTraderRedirectUri(): string {
  return `${window.location.origin}${SMART_TRADER_REDIRECT_PATH}`;
}
