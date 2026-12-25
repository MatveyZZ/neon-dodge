// NEON DODGE — Yandex Games full-screen ads (interstitial + rewarded video).
// Docs: https://yandex.ru/dev/games/doc/ru/sdk/sdk-adv
// Rules: ads only in logical pauses, audio & gameplay paused, reward only via onRewarded.
// The sticky banner is NOT handled here: it is owned by js/platform/yandex-banner.js and
// stays visible for the whole session (including gameplay).
import { ADS } from '../data/config.js';
import { getSDK } from './yandex-sdk.js';

export function createAds({ getAdsState, onAdsStateChange, beforeAd, afterAd }) {
  const state = {
    busy: false,
    showing: null, // 'interstitial' | 'rewarded' | null
  };

  function sdkAdv() {
    const ysdk = getSDK();
    return ysdk && ysdk.adv ? ysdk.adv : null;
  }

  function noteRunFinished() {
    const st = getAdsState();
    if (st) {
      st.runsSinceInterstitial = Math.min(1e6, (st.runsSinceInterstitial || 0) + 1);
      if (onAdsStateChange) onAdsStateChange();
    }
  }

  function canShowInterstitial() {
    const st = getAdsState();
    if (!st) return false;
    const runs = st.runsSinceInterstitial || 0;
    const last = st.lastInterstitialAt || 0;
    return runs >= ADS.interstitialEveryRuns && Date.now() - last >= ADS.interstitialCooldownMs;
  }

  function runHook(name, payload) {
    try {
      if (name === 'before' && beforeAd) beforeAd(payload);
      if (name === 'after' && afterAd) afterAd(payload);
    } catch (e) { /* ignore */ }
  }

  // Only call from a logical pause (Game Over screen -> RETRY / MENU buttons).
  function showInterstitial() {
    return new Promise((resolve) => {
      const adv = sdkAdv();
      if (state.busy) { resolve({ shown: false, reason: 'busy' }); return; }
      if (!adv || typeof adv.showFullscreenAdv !== 'function') { resolve({ shown: false, reason: 'offline' }); return; }
      if (!canShowInterstitial()) { resolve({ shown: false, reason: 'frequency' }); return; }

      state.busy = true;
      state.showing = 'interstitial';
      runHook('before', 'interstitial');

      let finished = false;
      let guard = null;
      const finish = (shown, reason) => {
        if (finished) return;
        finished = true;
        if (guard) clearTimeout(guard);
        state.busy = false;
        state.showing = null;
        if (shown) {
          const st = getAdsState();
          if (st) {
            st.runsSinceInterstitial = 0;
            st.lastInterstitialAt = Date.now();
            if (onAdsStateChange) onAdsStateChange();
          }
        }
        runHook('after', { type: 'interstitial', shown: !!shown, reason });
        resolve({ shown: !!shown, reason });
      };

      guard = setTimeout(() => finish(false, 'timeout'), ADS.callbackGuardMs);

      try {
        adv.showFullscreenAdv({
          callbacks: {
            onOpen: () => {},
            onClose: (wasShown) => finish(!!wasShown, wasShown ? 'closed' : 'not_shown'),
            onError: () => finish(false, 'error'),
          },
        });
      } catch (e) {
        finish(false, 'exception');
      }
    });
  }

  // Voluntary rewarded video. Reward is granted ONLY when onRewarded fires.
  function showRewarded() {
    return new Promise((resolve) => {
      const adv = sdkAdv();
      if (state.busy) { resolve({ rewarded: false, shown: false, reason: 'busy' }); return; }
      if (!adv || typeof adv.showRewardedVideo !== 'function') { resolve({ rewarded: false, shown: false, reason: 'offline' }); return; }

      state.busy = true;
      state.showing = 'rewarded';
      runHook('before', 'rewarded');

      let finished = false;
      let rewarded = false;
      let guard = null;
      const finish = (shown, reason) => {
        if (finished) return;
        finished = true;
        if (guard) clearTimeout(guard);
        state.busy = false;
        state.showing = null;
        runHook('after', { type: 'rewarded', shown: !!shown, rewarded, reason });
        resolve({ rewarded, shown: !!shown, reason });
      };

      guard = setTimeout(() => finish(rewarded, 'timeout'), ADS.callbackGuardMs);

      try {
        adv.showRewardedVideo({
          callbacks: {
            onOpen: () => {},
            onRewarded: () => { rewarded = true; },
            onClose: (wasShown) => finish(!!wasShown, wasShown ? 'closed' : 'not_shown'),
            onError: () => finish(false, 'error'),
          },
        });
      } catch (e) {
        finish(false, 'exception');
      }
    });
  }

  return {
    showInterstitial,
    showRewarded,
    noteRunFinished,
    canShowInterstitial,
    isBusy: () => state.busy,
    isShowing: () => state.showing !== null,
    getShowingType: () => state.showing,
  };
}
