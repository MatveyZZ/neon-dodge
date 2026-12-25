// NEON DODGE — language detection through the Yandex Games SDK environment.
// Docs: https://yandex.ru/dev/games/doc/ru/sdk/sdk-environment
import { getSDK } from './yandex-sdk.js';
import { resolveLanguage } from '../data/localization.js';

export function getSdkLanguage() {
  try {
    const ysdk = getSDK();
    if (ysdk && ysdk.environment && ysdk.environment.i18n && ysdk.environment.i18n.lang) {
      return String(ysdk.environment.i18n.lang);
    }
  } catch (e) { /* ignore */ }
  return null;
}

export function getNavigatorLanguage() {
  try {
    if (typeof navigator === 'undefined') return '';
    return String(navigator.language || navigator.userLanguage || '');
  } catch (e) {
    return '';
  }
}

// manual: 'auto' | 'ru' | 'en'
export function detectLanguage(manual = 'auto') {
  return resolveLanguage(getSdkLanguage(), getNavigatorLanguage(), manual);
}
