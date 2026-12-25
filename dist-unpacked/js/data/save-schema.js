// NEON DODGE — save schema, validation and migrations (pure functions)
import { SAVE_VERSION, HISTORY_LIMIT, SKIN_IDS, SKINS } from './config.js';

export function createDefaultSave(now = Date.now()) {
  return {
    version: SAVE_VERSION,
    bestScore: 0,
    bestTime: 0,
    runs: 0,
    totalScore: 0,
    totalOrbs: 0,
    totalDodged: 0,
    tokens: 0,
    history: [],
    settings: {
      sound: true,
      music: true,
      volume: 0.7, // sound effects volume (kept under the historical key for save compatibility)
      musicVolume: 0.55,
      quality: 'auto',
      lang: 'auto',
    },
    cosmetics: {
      selected: 'cyan',
      unlocked: ['cyan'],
    },
    tutorialDone: false,
    ads: {
      runsSinceInterstitial: 0,
      lastInterstitialAt: 0,
    },
    createdAt: now,
    updatedAt: now,
  };
}

function toInt(v, min = 0, max = Number.MAX_SAFE_INTEGER) {
  const n = Math.floor(Number(v));
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function toNum(v, min = 0, max = Number.MAX_SAFE_INTEGER) {
  const n = Number(v);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function toBool(v, fallback) {
  return typeof v === 'boolean' ? v : fallback;
}

function sanitizeSettings(raw, defaults) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const quality = ['auto', 'low', 'medium', 'high'].includes(s.quality) ? s.quality : defaults.quality;
  const lang = ['auto', 'ru', 'en'].includes(s.lang) ? s.lang : defaults.lang;
  const musicVolume = s.musicVolume === undefined || s.musicVolume === null ? defaults.musicVolume : s.musicVolume;
  return {
    sound: toBool(s.sound, defaults.sound),
    music: toBool(s.music, defaults.music),
    volume: Math.round(toNum(s.volume, 0, 1) * 100) / 100,
    musicVolume: Math.round(toNum(musicVolume, 0, 1) * 100) / 100,
    quality,
    lang,
  };
}

function sanitizeHistory(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const score = toInt(item.score, 0, 1e12);
    const time = Math.round(toNum(item.time, 0, 1e9) * 10) / 10;
    const date = toInt(item.date, 0, 4e12);
    if (score <= 0 && time <= 0) continue;
    out.push({ score, time, date });
  }
  out.sort((a, b) => b.score - a.score || b.date - a.date);
  return out.slice(0, HISTORY_LIMIT);
}

function sanitizeCosmetics(raw, defaults) {
  const c = raw && typeof raw === 'object' ? raw : {};
  const unlockedSet = new Set(['cyan']);
  if (Array.isArray(c.unlocked)) {
    for (const id of c.unlocked) {
      if (SKIN_IDS.includes(id)) unlockedSet.add(id);
    }
  }
  const selected = SKIN_IDS.includes(c.selected) && unlockedSet.has(c.selected) ? c.selected : 'cyan';
  return { selected, unlocked: Array.from(unlockedSet) };
}

// Validates arbitrary parsed data and returns a safe save object.
export function sanitizeSave(raw, now = Date.now()) {
  const defaults = createDefaultSave(now);
  if (!raw || typeof raw !== 'object') return defaults;

  const save = {
    version: SAVE_VERSION,
    bestScore: toInt(raw.bestScore, 0, 1e12),
    bestTime: Math.round(toNum(raw.bestTime, 0, 1e9) * 10) / 10,
    runs: toInt(raw.runs, 0, 1e9),
    totalScore: toInt(raw.totalScore, 0, 1e15),
    totalOrbs: toInt(raw.totalOrbs, 0, 1e9),
    totalDodged: toInt(raw.totalDodged, 0, 1e9),
    tokens: toInt(raw.tokens, 0, 1e6),
    history: sanitizeHistory(raw.history),
    settings: sanitizeSettings(raw.settings, defaults.settings),
    cosmetics: sanitizeCosmetics(raw.cosmetics, defaults.cosmetics),
    tutorialDone: toBool(raw.tutorialDone, false),
    ads: {
      runsSinceInterstitial: toInt(raw.ads && raw.ads.runsSinceInterstitial, 0, 1e6),
      lastInterstitialAt: toInt(raw.ads && raw.ads.lastInterstitialAt, 0, 4e12),
    },
    createdAt: toInt(raw.createdAt, 0, 4e12) || now,
    updatedAt: toInt(raw.updatedAt, 0, 4e12) || now,
  };

  // Invariant: best score is never lower than any history entry or totalScore baseline.
  const bestFromHistory = save.history.reduce((m, h) => Math.max(m, h.score), 0);
  if (bestFromHistory > save.bestScore) save.bestScore = bestFromHistory;
  if (save.totalScore < save.bestScore) save.totalScore = save.bestScore;
  return save;
}

// Migrates older saves to the current version. Unknown versions are sanitized.
export function migrateSave(raw, now = Date.now()) {
  if (!raw || typeof raw !== 'object') return { save: createDefaultSave(now), migrated: false };
  let data = raw;
  let migrated = false;
  const version = toInt(raw.version, 0, 999);

  if (version < 1) {
    // Legacy v0 (pre-release) stored flat keys.
    data = {
      ...raw,
      version: 1,
      history: Array.isArray(raw.history) ? raw.history : [],
      settings: raw.settings || {},
      cosmetics: raw.cosmetics || {},
    };
    migrated = true;
  }
  return { save: sanitizeSave(data, now), migrated };
}

// Applies a finished run to the save. Returns summary for UI/leaderboard.
export function applyRunToSave(save, run, now = Date.now()) {
  const score = Math.max(0, Math.floor(Number(run.score) || 0));
  const time = Math.max(0, Math.round((Number(run.time) || 0) * 10) / 10);
  const orbs = Math.max(0, Math.floor(Number(run.orbs) || 0));
  const dodged = Math.max(0, Math.floor(Number(run.dodged) || 0));
  const prevBest = save.bestScore;
  const isRecord = score > prevBest;

  save.runs += 1;
  save.totalScore += score;
  save.totalOrbs += orbs;
  save.totalDodged += dodged;
  if (isRecord) {
    save.bestScore = score;
    save.tokens += 1; // cosmetic token for a new personal record (no ads required)
  }
  if (time > save.bestTime) save.bestTime = time;
  save.history.push({ score, time, date: now });
  save.history.sort((a, b) => b.score - a.score || b.date - a.date);
  save.history = save.history.slice(0, HISTORY_LIMIT);
  save.ads.runsSinceInterstitial = Math.min(1e6, save.ads.runsSinceInterstitial + 1);
  save.updatedAt = now;

  return { isRecord, prevBest, recordGain: isRecord ? score - prevBest : 0 };
}

export function buySkin(save, skinId) {
  const skin = SKINS.find((s) => s.id === skinId);
  if (!skin) return { ok: false, reason: 'unknown' };
  if (save.cosmetics.unlocked.includes(skinId)) return { ok: true, reason: 'owned' };
  if (save.tokens < skin.cost) return { ok: false, reason: 'tokens' };
  save.tokens -= skin.cost;
  save.cosmetics.unlocked.push(skinId);
  save.cosmetics.selected = skinId;
  save.updatedAt = Date.now();
  return { ok: true, reason: 'bought' };
}

export function selectSkin(save, skinId) {
  if (!save.cosmetics.unlocked.includes(skinId)) return false;
  save.cosmetics.selected = skinId;
  save.updatedAt = Date.now();
  return true;
}

export function addTokens(save, amount) {
  const n = Math.max(0, Math.floor(Number(amount) || 0));
  save.tokens = Math.min(1e6, save.tokens + n);
  save.updatedAt = Date.now();
  return save.tokens;
}

// Cloud merge: prefer newer cloud data, but never lose unlocked skins or tokens.
export function mergeSaves(local, cloud, now = Date.now()) {
  const a = sanitizeSave(local, now);
  const b = sanitizeSave(cloud, now);
  const cloudNewer = b.updatedAt > a.updatedAt && b.bestScore >= a.bestScore;
  const base = cloudNewer ? b : a;
  const unlocked = Array.from(new Set([...a.cosmetics.unlocked, ...b.cosmetics.unlocked]));
  base.cosmetics.unlocked = unlocked.filter((id) => SKIN_IDS.includes(id));
  if (!base.cosmetics.unlocked.includes(base.cosmetics.selected)) base.cosmetics.selected = 'cyan';
  base.tokens = Math.max(a.tokens, b.tokens);
  base.bestScore = Math.max(a.bestScore, b.bestScore);
  base.bestTime = Math.max(a.bestTime, b.bestTime);
  base.runs = Math.max(a.runs, b.runs);
  base.totalOrbs = Math.max(a.totalOrbs, b.totalOrbs);
  base.totalDodged = Math.max(a.totalDodged, b.totalDodged);
  base.totalScore = Math.max(a.totalScore, b.totalScore);
  base.tutorialDone = a.tutorialDone || b.tutorialDone;
  base.updatedAt = now;
  return base;
}
