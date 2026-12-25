// NEON DODGE — platform pause/resume events (game_api_pause / game_api_resume)
// plus browser fallbacks (visibilitychange, blur/focus, pagehide).
// Docs: https://yandex.ru/dev/games/doc/ru/sdk/sdk-events
import { getSDK } from './yandex-sdk.js';

export function initPlatformEvents({ onPause, onResume }) {
  const ysdk = getSDK();
  let sdkAttached = false;
  let lastSource = null;

  const sdkPause = () => {
    lastSource = 'sdk';
    onPause('sdk');
  };
  const sdkResume = () => {
    lastSource = 'sdk';
    onResume('sdk');
  };

  if (ysdk && typeof ysdk.on === 'function') {
    try {
      ysdk.on('game_api_pause', sdkPause);
      ysdk.on('game_api_resume', sdkResume);
      sdkAttached = true;
    } catch (e) { /* ignore */ }
  }

  const onVisibility = () => {
    try {
      if (document.hidden) onPause('visibility');
      else onResume('visibility');
    } catch (e) { /* ignore */ }
  };
  const onBlur = () => onPause('blur');
  const onFocus = () => {
    try {
      if (!document.hidden) onResume('focus');
    } catch (e) { /* ignore */ }
  };
  const onPageHide = () => onPause('pagehide');

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibility);
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    window.addEventListener('pagehide', onPageHide);
  }

  function destroy() {
    if (ysdk && typeof ysdk.off === 'function' && sdkAttached) {
      try {
        ysdk.off('game_api_pause', sdkPause);
        ysdk.off('game_api_resume', sdkResume);
      } catch (e) { /* ignore */ }
    }
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
    if (typeof window !== 'undefined') {
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('pagehide', onPageHide);
    }
  }

  return { destroy, isSdkAttached: () => sdkAttached, getLastSource: () => lastSource };
}
