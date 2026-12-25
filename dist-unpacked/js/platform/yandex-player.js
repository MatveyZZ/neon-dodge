// NEON DODGE — Yandex player: guest mode, voluntary sign-in, cloud saves.
// Docs: https://yandex.ru/dev/games/doc/ru/sdk/sdk-player
import { CLOUD_SAVE_KEY } from '../data/config.js';
import { getSDK } from './yandex-sdk.js';

let player = null;
let authorized = false;
let playerName = '';
let uniqueId = '';

function refresh() {
  try {
    authorized = !!(player && typeof player.isAuthorized === 'function' && player.isAuthorized());
  } catch (e) {
    authorized = false;
  }
  try {
    playerName = authorized && typeof player.getName === 'function' ? player.getName() || '' : '';
  } catch (e) {
    playerName = '';
  }
  try {
    uniqueId = player && typeof player.getUniqueID === 'function' ? player.getUniqueID() || '' : '';
  } catch (e) {
    uniqueId = '';
  }
}

export async function initPlayer() {
  const ysdk = getSDK();
  if (!ysdk || typeof ysdk.getPlayer !== 'function') {
    player = null;
    refresh();
    return null;
  }
  try {
    // scopes: false — the game never asks for personal data (name/avatar are not required to play).
    player = await ysdk.getPlayer({ scopes: false });
  } catch (e) {
    player = null;
  }
  refresh();
  return player;
}

export function isAuthorized() {
  refresh();
  return authorized;
}

export function getPlayerName() {
  refresh();
  return playerName;
}

export function getPlayerUniqueId() {
  refresh();
  return uniqueId;
}

export function isPlayerAvailable() {
  return !!player;
}

// Voluntary sign-in. Must be called only from an explicit user action (button).
export async function openAuthDialog() {
  const ysdk = getSDK();
  if (!ysdk || !ysdk.auth || typeof ysdk.auth.openAuthDialog !== 'function') {
    return { ok: false, authorized: false, reason: 'offline', name: '' };
  }
  try {
    await ysdk.auth.openAuthDialog();
  } catch (e) {
    return { ok: false, authorized: isAuthorized(), reason: 'cancelled', name: getPlayerName() };
  }
  try {
    player = await ysdk.getPlayer({ scopes: false });
  } catch (e) { /* keep previous player object */ }
  refresh();
  return { ok: authorized, authorized, reason: authorized ? 'ok' : 'cancelled', name: playerName };
}

function cloudSubset(save) {
  return {
    version: save.version,
    bestScore: save.bestScore,
    bestTime: save.bestTime,
    runs: save.runs,
    totalScore: save.totalScore,
    totalOrbs: save.totalOrbs,
    totalDodged: save.totalDodged,
    tokens: save.tokens,
    history: Array.isArray(save.history) ? save.history.slice(0, 10) : [],
    settings: save.settings,
    cosmetics: save.cosmetics,
    tutorialDone: save.tutorialDone,
    updatedAt: save.updatedAt,
  };
}

export async function getCloudSave() {
  if (!player || !isAuthorized()) return null;
  try {
    const data = await player.getData([CLOUD_SAVE_KEY]);
    const raw = data ? data[CLOUD_SAVE_KEY] : null;
    if (!raw) return null;
    return typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch (e) {
    return null;
  }
}

export async function setCloudSave(save) {
  if (!player || !isAuthorized()) return false;
  try {
    await player.setData({ [CLOUD_SAVE_KEY]: JSON.stringify(cloudSubset(save)) }, true);
    return true;
  } catch (e) {
    return false;
  }
}
