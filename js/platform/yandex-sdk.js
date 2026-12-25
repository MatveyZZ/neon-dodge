// NEON DODGE — Yandex Games SDK bootstrap. All platform calls go through this module.
// Official docs: https://yandex.ru/dev/games/doc/ru/sdk/sdk-about
// SDK is connected in index.html via the relative path /sdk.js (Yandex server hosting).

const state = {
  ysdk: null,
  status: 'idle', // idle | initializing | ready | offline
  initPromise: null,
  lang: null,
  appId: null,
  readyCalled: false,
  gameplayActive: false,
};

export async function initSDK(timeoutMs = 6000) {
  if (state.status === 'ready') return state.ysdk;
  if (state.status === 'initializing' && state.initPromise) return state.initPromise;

  state.status = 'initializing';
  state.initPromise = (async () => {
    try {
      if (typeof window === 'undefined' || !window.YaGames || typeof window.YaGames.init !== 'function') {
        state.status = 'offline';
        return null;
      }
      const initCall = window.YaGames.init();
      const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('SDK init timeout')), timeoutMs));
      const ysdk = await Promise.race([initCall, timeout]);
      if (!ysdk) {
        state.status = 'offline';
        return null;
      }
      state.ysdk = ysdk;
      state.status = 'ready';
      try { state.lang = (ysdk.environment && ysdk.environment.i18n && ysdk.environment.i18n.lang) || null; } catch (e) { state.lang = null; }
      try { state.appId = (ysdk.environment && ysdk.environment.app && ysdk.environment.app.id) || null; } catch (e) { state.appId = null; }
      return ysdk;
    } catch (e) {
      state.status = 'offline';
      state.ysdk = null;
      return null;
    }
  })();

  return state.initPromise;
}

export function getSDK() {
  return state.ysdk;
}

export function isSDKReady() {
  return state.status === 'ready' && !!state.ysdk;
}

export function getSDKStatus() {
  return state.status;
}

export function getSDKLanguage() {
  return state.lang;
}

export function getAppId() {
  return state.appId;
}

// Game Ready: call only when the loading screen is gone and the menu is interactive.
export function callLoadingReady() {
  if (state.readyCalled) return false;
  const ysdk = state.ysdk;
  if (!ysdk) return false;
  state.readyCalled = true;
  try {
    if (ysdk.features && ysdk.features.LoadingAPI && typeof ysdk.features.LoadingAPI.ready === 'function') {
      ysdk.features.LoadingAPI.ready();
    }
  } catch (e) { /* never break the game because of platform calls */ }
  return true;
}

export function isReadyCalled() {
  return state.readyCalled;
}

// GameplayAPI: guard against duplicate start/stop events.
export function gameplayStart() {
  if (state.gameplayActive) return false;
  state.gameplayActive = true;
  const ysdk = state.ysdk;
  if (!ysdk) return true;
  try {
    if (ysdk.features && ysdk.features.GameplayAPI && typeof ysdk.features.GameplayAPI.start === 'function') {
      ysdk.features.GameplayAPI.start();
    }
  } catch (e) { /* ignore */ }
  return true;
}

export function gameplayStop() {
  if (!state.gameplayActive) return false;
  state.gameplayActive = false;
  const ysdk = state.ysdk;
  if (!ysdk) return true;
  try {
    if (ysdk.features && ysdk.features.GameplayAPI && typeof ysdk.features.GameplayAPI.stop === 'function') {
      ysdk.features.GameplayAPI.stop();
    }
  } catch (e) { /* ignore */ }
  return true;
}

export function isGameplayActive() {
  return state.gameplayActive;
}

export function safeSdkCall(fn, fallback = undefined) {
  try {
    return fn();
  } catch (e) {
    return fallback;
  }
}
