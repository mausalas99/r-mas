/**
 * True when this renderer session is R+ Móvil on Nube (Worker /mobile/), not ward LAN.
 */
export function isCloudMobileClient() {
  if (typeof globalThis !== 'undefined' && globalThis.__RPC_CLOUD_MOBILE__) return true;
  if (typeof document !== 'undefined') {
    if (document.documentElement?.dataset?.cloudMobile === '1') return true;
    if (document.documentElement?.classList?.contains('rpc-cloud-mobile')) return true;
  }
  if (typeof location !== 'undefined') {
    const path = String(location.pathname || '');
    if (/^\/mobile(\/|$)/i.test(path)) return true;
  }
  return false;
}

// Lives here, not in lib/: a reader of the number must not pull in the date parser (boot chunk budget).
export const MOBILE_LAB_HISTORY_DAYS = 3;
