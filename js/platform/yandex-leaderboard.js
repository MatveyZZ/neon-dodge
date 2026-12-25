// NEON DODGE — world leaderboard via the current Yandex Games SDK API:
// ysdk.leaderboards.getEntries / getPlayerEntry / setScore (ysdk.getLeaderboards() is deprecated).
// Docs: https://yandex.ru/dev/games/doc/ru/sdk/sdk-leaderboard
import { LEADERBOARD_NAME } from '../data/config.js';
import { getSDK } from './yandex-sdk.js';
import { isAuthorized, getPlayerUniqueId } from './yandex-player.js';

let lastSubmitAt = 0;
let lastSubmittedScore = -1;
let cache = { at: 0, data: null };
let lastEntryCache = { at: 0, data: null };

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Maps SDK errors to UI reasons. Missing leaderboard configuration (not found) is
// kept separate from temporary connection problems so the player sees the right hint.
export function classifyLeaderboardError(err) {
  if (!err) return 'error';
  const code = String(err.code || err.message || err || '');
  if (/LEADERBOARD_PLAYER_NOT_PRESENT/i.test(code)) return 'not_ranked';
  if (/NOT_CONFIGURED|LEADERBOARD_NOT_FOUND|UNKNOWN_LEADERBOARD|404|NOT_FOUND/i.test(code)) return 'not_configured';
  if (/UNAUTHORIZED|AUTH|401|403/i.test(code)) return 'unauthorized';
  if (/NETWORK|FETCH|TIMEOUT|OFFLINE|ECONN|CONNECTION|INTERNET|DNS|SOCKET/i.test(code)) return 'network';
  return 'error';
}

function mapEntry(e, myId) {
  const pid = e && e.player && e.player.uniqueID ? e.player.uniqueID : '';
  return {
    rank: Number(e && e.rank) || 0,
    score: Number(e && e.score) || 0,
    name: e && e.player && e.player.publicName ? String(e.player.publicName) : '',
    isYou: !!(myId && pid && pid === myId),
  };
}

// Submit score. Requires authorization; never called with a score from ads.
export async function submitScore(score) {
  const ysdk = getSDK();
  const value = Math.max(0, Math.floor(Number(score) || 0));
  if (!ysdk || !ysdk.leaderboards) return { ok: false, reason: 'offline' };
  if (!isAuthorized()) return { ok: false, reason: 'unauthorized' };
  if (value <= 0) return { ok: false, reason: 'zero' };
  if (value === lastSubmittedScore) return { ok: true, reason: 'duplicate' };

  const wait = 1100 - (Date.now() - lastSubmitAt);
  if (wait > 0) await sleep(wait);

  try {
    if (typeof ysdk.isAvailableMethod === 'function') {
      let available = true;
      try {
        available = await ysdk.isAvailableMethod('leaderboards.setScore');
      } catch (e) {
        available = true;
      }
      if (available === false) return { ok: false, reason: 'unavailable' };
    }
    await ysdk.leaderboards.setScore(LEADERBOARD_NAME, value);
    lastSubmitAt = Date.now();
    lastSubmittedScore = value;
    cache.at = 0;
    lastEntryCache.at = 0;
    return { ok: true, reason: 'ok' };
  } catch (err) {
    return { ok: false, reason: classifyLeaderboardError(err) };
  }
}

// Top-20 with the authorized player's rank. Works for guests too (userRank = 0).
export async function fetchLeaderboard({ force = false } = {}) {
  const ysdk = getSDK();
  if (!ysdk || !ysdk.leaderboards || typeof ysdk.leaderboards.getEntries !== 'function') {
    return { ok: false, reason: 'offline' };
  }
  if (!force && cache.data && Date.now() - cache.at < 15000) {
    return cache.data;
  }
  try {
    const res = await ysdk.leaderboards.getEntries(LEADERBOARD_NAME, {
      quantityTop: 20,
      includeUser: true,
      quantityAround: 3,
    });
    const myId = getPlayerUniqueId();
    const entries = (res && Array.isArray(res.entries) ? res.entries : []).map((e) => mapEntry(e, myId));
    const userRank = res && Number(res.userRank) ? Number(res.userRank) : 0;
    const data = {
      ok: true,
      entries,
      userRank,
      authorized: isAuthorized(),
      leaderboardName: LEADERBOARD_NAME,
    };
    cache = { at: Date.now(), data };
    return data;
  } catch (err) {
    return { ok: false, reason: classifyLeaderboardError(err) };
  }
}

// Authorized player's own entry. Handles LEADERBOARD_PLAYER_NOT_PRESENT.
export async function fetchPlayerEntry({ force = false } = {}) {
  const ysdk = getSDK();
  if (!ysdk || !ysdk.leaderboards || typeof ysdk.leaderboards.getPlayerEntry !== 'function') {
    return { ok: false, reason: 'offline' };
  }
  if (!isAuthorized()) return { ok: false, reason: 'unauthorized' };
  if (!force && lastEntryCache.data && Date.now() - lastEntryCache.at < 10000) {
    return lastEntryCache.data;
  }
  try {
    const res = await ysdk.leaderboards.getPlayerEntry(LEADERBOARD_NAME);
    const data = {
      ok: true,
      rank: Number(res && res.rank) || 0,
      score: Number(res && res.score) || 0,
      name: res && res.player && res.player.publicName ? String(res.player.publicName) : '',
    };
    lastEntryCache = { at: Date.now(), data };
    return data;
  } catch (err) {
    const reason = classifyLeaderboardError(err);
    if (reason === 'not_ranked') return { ok: false, reason: 'not_ranked' };
    return { ok: false, reason };
  }
}

export function resetLeaderboardCache() {
  cache = { at: 0, data: null };
  lastEntryCache = { at: 0, data: null };
  lastSubmittedScore = -1;
}
