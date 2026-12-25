// NEON DODGE — centralized sticky banner manager (Yandex Games SDK).
// Docs: https://yandex.ru/dev/games/doc/ru/sdk/sdk-adv
// The sticky banner must stay visible for the whole session, including active gameplay:
// the game NEVER hides it. This module is the only place that calls the banner API, so
// individual screens cannot trigger conflicting show/hide calls.
//
// Two platform modes are handled transparently:
//  - API control enabled in the Console: the banner is hidden until showBannerAdv() is called;
//  - platform control: the banner is already showing, so no show call is needed.
// A banner that is not connected / not available is reported once and not retried in a loop.

import { getSDK } from './yandex-sdk.js';

const RETRY_COOLDOWN_MS = 60000;

function defaultGetAdv() {
  const ysdk = getSDK();
  return ysdk && ysdk.adv ? ysdk.adv : null;
}

function reasonOf(err) {
  return String((err && (err.code || err.reason || err.message)) || err || '');
}

export function createBannerManager({ getAdv = defaultGetAdv, isAdBusy } = {}) {
  const state = {
    mode: 'idle', // idle | checking | shown | unavailable | not_connected | offline
    stickyShowing: false,
    reason: null,
    showCalls: 0,
    statusCalls: 0,
    hideCalls: 0, // always 0: the game never hides the sticky banner
    initialized: false,
    inFlight: null,
    lastAttemptAt: 0,
  };

  function markUnavailable(reason, mode) {
    state.stickyShowing = false;
    state.reason = reason || null;
    state.mode = mode || 'unavailable';
  }

  // Shows the banner when the platform is not already showing it. Idempotent and guarded
  // against concurrent calls; safe to call from any screen or after an ad.
  async function ensureShown(reason = 'ensure') {
    const adv = getAdv();
    if (!adv) {
      if (!state.initialized) state.mode = 'offline';
      return false;
    }
    if (state.mode === 'not_connected') return false;
    if (state.stickyShowing) return true;
    if (typeof adv.showBannerAdv !== 'function') {
      markUnavailable('no_api', 'unavailable');
      return false;
    }
    if (isAdBusy && isAdBusy()) return false; // never fight a fullscreen ad for the banner
    if (state.inFlight) return state.inFlight;
    const now = Date.now();
    if (state.mode === 'unavailable' && state.lastAttemptAt && now - state.lastAttemptAt < RETRY_COOLDOWN_MS) return false;
    state.lastAttemptAt = now;
    state.showCalls++;
    state.inFlight = (async () => {
      try {
        const res = await adv.showBannerAdv();
        const r = reasonOf(res && res.reason);
        if (res && res.stickyAdvIsShowing) {
          state.stickyShowing = true;
          state.reason = null;
          state.mode = 'shown';
          return true;
        }
        markUnavailable(r, /NOT_CONNECTED/i.test(r) ? 'not_connected' : 'unavailable');
        return false;
      } catch (e) {
        const r = reasonOf(e);
        markUnavailable(r, /NOT_CONNECTED/i.test(r) ? 'not_connected' : 'unavailable');
        return false;
      } finally {
        state.inFlight = null;
      }
    })();
    return state.inFlight;
  }

  // Boot entry point: read the real banner status first, then show it only if needed.
  async function init() {
    if (state.initialized) return getState();
    state.initialized = true;
    const adv = getAdv();
    if (!adv) {
      state.mode = 'offline';
      return getState();
    }
    state.mode = 'checking';
    if (typeof adv.getBannerAdvStatus === 'function') {
      state.statusCalls++;
      try {
        const res = await adv.getBannerAdvStatus();
        if (res && res.stickyAdvIsShowing) {
          state.stickyShowing = true;
          state.reason = null;
          state.mode = 'shown';
          return getState();
        }
        const r = reasonOf(res && res.reason);
        if (/NOT_CONNECTED/i.test(r)) {
          markUnavailable(r, 'not_connected');
          return getState();
        }
      } catch (e) { /* best effort; fall through to showBannerAdv */ }
    }
    await ensureShown('init');
    return getState();
  }

  // Re-checks the status without hiding anything. Used after fullscreen ads and when the app
  // returns to the foreground, so a banner lost during an ad is restored.
  async function refresh() {
    const adv = getAdv();
    if (!adv || state.mode === 'not_connected' || state.mode === 'offline') return getState();
    if (isAdBusy && isAdBusy()) return getState();
    if (typeof adv.getBannerAdvStatus === 'function') {
      state.statusCalls++;
      try {
        const res = await adv.getBannerAdvStatus();
        if (res && res.stickyAdvIsShowing) {
          state.stickyShowing = true;
          state.mode = 'shown';
          state.reason = null;
          return getState();
        }
      } catch (e) { /* ignore */ }
    }
    if (state.mode === 'shown') await ensureShown('refresh');
    return getState();
  }

  function getState() {
    return {
      mode: state.mode,
      stickyShowing: state.stickyShowing,
      reason: state.reason,
      showCalls: state.showCalls,
      statusCalls: state.statusCalls,
      hideCalls: state.hideCalls,
      initialized: state.initialized,
    };
  }

  return { init, ensureShown, refresh, getState };
}
