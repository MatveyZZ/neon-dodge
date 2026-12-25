// NEON DODGE — Node smoke / gameplay QA tests (no external dependencies).
// Run: node tools/smoke_test.js
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

import {
  STAGES, SKINS, OBSTACLE_KINDS, FAIRNESS, ADS, PLAYER, SCORING, LEADERBOARD_NAME,
  computeArena, detectQualityTier, QUALITY, getSkin,
} from '../js/data/config.js';
import {
  createDefaultSave, sanitizeSave, migrateSave, applyRunToSave,
  buySkin, selectSkin, addTokens, mergeSaves,
} from '../js/data/save-schema.js';
import { createStorage } from '../js/data/storage.js';
import { createI18n, missingKeys, resolveLanguage, STRINGS, SUPPORTED_LANGS } from '../js/data/localization.js';
import { difficultyAt, stageIndexAt, stageProgress, formatTime } from '../js/core/difficulty.js';
import { circleCircle, pointSegmentDistance, circleSegment, circleOBB, circleRect, clamp } from '../js/systems/collision.js';
import { createScoring } from '../js/systems/scoring.js';
import { createPlayer, resetPlayer, updatePlayer } from '../js/entities/player.js';
import { createParticles } from '../js/entities/particles.js';
import { createCollectibles, resetCollectibles, spawnOrbAt, updateCollectibles } from '../js/entities/collectibles.js';
import {
  createObstacle, updateObstacle, obstacleCollides, obstacleDangerAt, obstacleDangerRatio,
  obstaclePhase, obstacleCenter, mineBlastRadius,
} from '../js/entities/obstacles.js';
import { createSpawner, resetSpawner, updateSpawner, laserGapClear, computeBudget } from '../js/systems/spawning.js';
import { createEffects, addShake, addFlash, addRing, addText, updateEffects } from '../js/systems/effects.js';
import { createAudio } from '../js/systems/audio.js';
import { createMusicEngine } from '../js/audio/music.js';
import { createGame } from '../js/core/game.js';
import { createBus, STATE } from '../js/core/state.js';
import { initSDK, getSDKStatus, gameplayStart, gameplayStop, callLoadingReady, isSDKReady } from '../js/platform/yandex-sdk.js';
import { createAds } from '../js/platform/yandex-ads.js';
import { createBannerManager } from '../js/platform/yandex-banner.js';
import { classifyLeaderboardError, submitScore, fetchLeaderboard, fetchPlayerEntry } from '../js/platform/yandex-leaderboard.js';
import { isAuthorized } from '../js/platform/yandex-player.js';

const results = [];
let failed = 0;

function assert(cond, msg = 'assertion failed') {
  if (!cond) throw new Error(msg);
}
function approx(a, b, eps = 1e-6, msg = '') {
  if (Math.abs(a - b) > eps) throw new Error(`${msg} expected ${b} ± ${eps}, got ${a}`);
}
function test(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
  } catch (e) {
    failed++;
    results.push({ name, ok: false, error: e && e.message ? e.message : String(e) });
    console.error(`FAIL: ${name}\n  ${e && e.stack ? e.stack : e}`);
  }
}
async function testAsync(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
  } catch (e) {
    failed++;
    results.push({ name, ok: false, error: e && e.message ? e.message : String(e) });
    console.error(`FAIL: ${name}\n  ${e && e.stack ? e.stack : e}`);
  }
}

function memStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
    dump: () => m,
  };
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ARENA = { w: 1200, h: 900 };
const DIFF0 = difficultyAt(0);

// ======================= A. SAVE / STORAGE =======================

test('save: default schema', () => {
  const s = createDefaultSave(1000);
  assert(s.version === 1);
  assert(s.bestScore === 0 && s.tokens === 0 && s.runs === 0);
  assert(s.cosmetics.selected === 'cyan');
  assert(Array.isArray(s.cosmetics.unlocked) && s.cosmetics.unlocked.includes('cyan'));
  assert(s.settings.quality === 'auto' && s.settings.lang === 'auto');
  assert(s.settings.volume === 0.7 && s.settings.musicVolume === 0.55, 'separate SFX and music volumes');
  assert(s.ads.runsSinceInterstitial === 0);
});

test('save: sanitize garbage and clamp values', () => {
  const s = sanitizeSave({
    bestScore: -50, bestTime: 'abc', runs: '7.9', tokens: -3,
    history: [{ score: 500, time: 12.34, date: 5 }, { score: 'bad' }, null, { score: 100, time: 3, date: 4 }],
    settings: { sound: 'yes', volume: 99, quality: 'ultra', lang: 'de' },
    cosmetics: { selected: 'hacked', unlocked: ['cyan', 'solar', 'evil'] },
    ads: { runsSinceInterstitial: -5 },
  }, 1234);
  assert(sanitizeSave({ bestScore: -50 }).bestScore === 0, 'negative best clamped');
  assert(s.history.length === 2 && s.history[0].score === 500, 'history sanitized and sorted');
  assert(s.bestScore === 500, 'best lifted to history max');
  assert(s.tokens === 0);
  assert(s.settings.sound === true, 'invalid bool falls back to default');
  assert(s.settings.volume === 1);
  assert(s.settings.musicVolume === 0.55, 'missing musicVolume falls back to default');
  assert(sanitizeSave({ settings: { musicVolume: 5 } }).settings.musicVolume === 1, 'musicVolume clamped high');
  assert(sanitizeSave({ settings: { musicVolume: -2 } }).settings.musicVolume === 0, 'musicVolume clamped low');
  assert(sanitizeSave({ settings: { musicVolume: 'loud' } }).settings.musicVolume === 0, 'garbage musicVolume safe');
  assert(s.settings.quality === 'auto');
  assert(s.settings.lang === 'auto');
  assert(s.cosmetics.selected === 'cyan');
  assert(s.cosmetics.unlocked.includes('solar') && !s.cosmetics.unlocked.includes('evil'));
  assert(s.ads.runsSinceInterstitial === 0);
  assert(sanitizeSave(null).version === 1);
});

test('save: migrate v0 legacy save', () => {
  const res = migrateSave({ bestScore: 123, tokens: 2, cosmetics: { unlocked: ['cyan', 'violet'], selected: 'violet' } });
  assert(res.migrated === true);
  assert(res.save.version === 1);
  assert(res.save.bestScore === 123);
  assert(res.save.cosmetics.selected === 'violet');
});

test('save: applyRunToSave record, tokens, history limit, ads counter', () => {
  const s = createDefaultSave(1);
  const r1 = applyRunToSave(s, { score: 100, time: 10.5, orbs: 4, dodged: 3 }, 2000);
  assert(r1.isRecord === true && r1.prevBest === 0 && r1.recordGain === 100);
  assert(s.bestScore === 100 && s.tokens === 1, 'record grants a cosmetic token');
  assert(s.runs === 1 && s.totalOrbs === 4 && s.totalDodged === 3);
  assert(s.ads.runsSinceInterstitial === 1);
  const r2 = applyRunToSave(s, { score: 60, time: 20, orbs: 1, dodged: 1 }, 3000);
  assert(r2.isRecord === false && s.bestScore === 100 && s.tokens === 1, 'no token without record');
  assert(s.bestTime === 20);
  for (let i = 0; i < 15; i++) applyRunToSave(s, { score: 10 + i, time: 5, orbs: 0, dodged: 0 }, 4000 + i);
  assert(s.history.length === 10, 'history capped at 10');
  assert(s.history[0].score >= s.history[s.history.length - 1].score, 'history sorted desc');
  assert(s.runs === 17);
});

test('save: cosmetics buy / select / tokens', () => {
  const s = createDefaultSave(1);
  assert(buySkin(s, 'solar').ok === false, 'cannot buy without tokens');
  addTokens(s, 2);
  const r = buySkin(s, 'solar');
  assert(r.ok && r.reason === 'bought');
  assert(s.tokens === 0 && s.cosmetics.unlocked.includes('solar') && s.cosmetics.selected === 'solar');
  assert(buySkin(s, 'solar').reason === 'owned');
  assert(selectSkin(s, 'cyan') === true && s.cosmetics.selected === 'cyan');
  assert(selectSkin(s, 'prism') === false, 'locked skin cannot be selected');
  assert(buySkin(s, 'nope').ok === false);
});

test('save: mergeSaves never loses unlocked skins or tokens', () => {
  const local = createDefaultSave(1);
  local.bestScore = 300; local.tokens = 2; local.updatedAt = 100;
  local.cosmetics.unlocked = ['cyan', 'violet'];
  const cloud = createDefaultSave(1);
  cloud.bestScore = 500; cloud.tokens = 1; cloud.updatedAt = 200;
  cloud.cosmetics.unlocked = ['cyan', 'emerald']; cloud.cosmetics.selected = 'emerald';
  const m = mergeSaves(local, cloud, 500);
  assert(m.bestScore === 500);
  assert(m.tokens === 2, 'max tokens kept');
  assert(m.cosmetics.unlocked.includes('violet') && m.cosmetics.unlocked.includes('emerald'), 'union of skins');
  assert(m.cosmetics.selected === 'emerald');
});

test('storage: roundtrip, backup, corruption recovery, migration', () => {
  const backend = memStorage();
  const st = createStorage(backend, 'k');
  const fresh = st.load();
  assert(fresh.fresh === true && fresh.save.bestScore === 0);
  fresh.save.bestScore = 777;
  assert(st.save(fresh.save) === true);
  const again = createStorage(backend, 'k').load();
  assert(again.save.bestScore === 777);

  // Corrupt primary JSON -> backup is used.
  backend.setItem('k', '{broken json');
  const rec = createStorage(backend, 'k').load();
  assert(rec.recovered === true && rec.save.bestScore === 777, 'recovered from backup');

  // Corrupt both primary and backup -> safe defaults + corrupt copy kept.
  backend.setItem('k', '{broken');
  backend.setItem('k_backup', 'also broken');
  const reset = createStorage(backend, 'k').load();
  assert(reset.corrupted === true && reset.save.bestScore === 0);
  assert(backend.getItem('k_corrupt') === '{broken');

  // Legacy migration is persisted.
  backend.setItem('k', JSON.stringify({ bestScore: 42, tokens: 1 }));
  const migrated = createStorage(backend, 'k').load();
  assert(migrated.migrated === true && migrated.save.bestScore === 42);
  assert(JSON.parse(backend.getItem('k')).version === 1);

  // Storage throwing on access must not crash.
  const broken = createStorage({ getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } }, 'x');
  const safe = broken.load();
  assert(safe.save.bestScore === 0);
  assert(broken.save(safe.save) === false);
});

// ======================= B. LOCALIZATION =======================

test('localization: dictionaries complete for ru and en', () => {
  for (const lang of SUPPORTED_LANGS) {
    const missing = missingKeys(lang);
    assert(missing.length === 0, `${lang} missing keys: ${missing.join(', ')}`);
  }
  const enKeys = Object.keys(STRINGS.en).sort();
  const ruKeys = Object.keys(STRINGS.ru).sort();
  assert(JSON.stringify(enKeys) === JSON.stringify(ruKeys), 'ru and en key sets match');
});

test('localization: t interpolation and language switching', () => {
  const i18n = createI18n('en');
  assert(i18n.t('gameover.toRecord', { n: 15 }).includes('15'));
  assert(i18n.t('tutorial.orbs', { n: 2 }).includes('2'));
  assert(i18n.t('menu.play') === 'PLAY');
  i18n.setLang('ru');
  assert(i18n.getLang() === 'ru');
  assert(i18n.t('menu.play') === 'ИГРАТЬ');
  assert(i18n.t('nonexistent.key') === 'nonexistent.key');
  i18n.setLang('de');
  assert(i18n.getLang() === 'en', 'unsupported language falls back to en');
});

test('localization: SDK language resolution with fallback', () => {
  assert(resolveLanguage('ru', 'en-US', 'auto') === 'ru', 'SDK language wins');
  assert(resolveLanguage('en', 'ru-RU', 'auto') === 'en', 'SDK language wins over navigator');
  assert(resolveLanguage('tr', 'ru-RU', 'auto') === 'ru', 'unsupported SDK lang falls back to navigator');
  assert(resolveLanguage('tr', 'de-DE', 'auto') === 'en', 'final fallback is en');
  assert(resolveLanguage('ru', 'ru-RU', 'en') === 'en', 'manual override works');
  assert(resolveLanguage(null, 'ru-RU', 'auto') === 'ru');
  assert(resolveLanguage(null, 'uk-UA', 'auto') === 'en', 'only Russian maps to the Russian title');
  assert(resolveLanguage(null, 'be-BY', 'auto') === 'en');
  assert(resolveLanguage(null, '', 'auto') === 'en');
});

test('localization: game title НЕОН ДОДЖ / NEON DODGE', () => {
  assert(STRINGS.ru['app.title'] === 'НЕОН ДОДЖ');
  assert(STRINGS.en['app.title'] === 'NEON DODGE');
  assert(STRINGS.ru['app.logoNeon'] === 'НЕОН' && STRINGS.ru['app.logoDodge'] === 'ДОДЖ');
  assert(STRINGS.en['app.logoNeon'] === 'NEON' && STRINGS.en['app.logoDodge'] === 'DODGE');
  assert(STRINGS.ru['leaderboard.title'].startsWith('НЕОН ДОДЖ'), 'RU leaderboard title is localized');
  assert(STRINGS.en['leaderboard.title'] === 'NEON DODGE — WORLD LEADERBOARD', 'EN leaderboard title unchanged');
  const ru = createI18n('ru');
  const en = createI18n('en');
  assert(ru.t('app.logoNeon') + ' ' + ru.t('app.logoDodge') === 'НЕОН ДОДЖ');
  assert(en.t('app.logoNeon') + ' ' + en.t('app.logoDodge') === 'NEON DODGE');
  assert(STRINGS.ru['settings.musicVolume'] && STRINGS.en['settings.musicVolume']);
  assert(STRINGS.ru['settings.musicVolume'] !== STRINGS.ru['settings.volume'], 'separate volume labels');
  assert(STRINGS.ru['gameover.notConfigured'] && STRINGS.en['gameover.notConfigured']);
});

test('localization: pre-paint hint in index.html matches the dictionaries', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert(html.includes("document.title = 'НЕОН ДОДЖ'"), 'inline pre-paint title for ru');
  assert(html.includes("'НЕОН'") && html.includes("'ДОДЖ'"), 'inline pre-paint logo for ru');
  assert(html.includes('data-i18n="app.logoNeon"') && html.includes('data-i18n="app.logoDodge"'), 'logo spans localized');
  assert(!html.includes('id="set-music-volume"') || html.includes('data-i18n="settings.musicVolume"'), 'music volume row localized');
  assert(html.includes('id="set-music-volume"'), 'music volume slider present');
});

// ======================= C. DIFFICULTY =======================

test('difficulty: stages, smooth curve, caps', () => {
  assert(STAGES.length === 5);
  assert(stageIndexAt(0) === 0);
  assert(stageIndexAt(18) === 1);
  assert(stageIndexAt(45) === 2);
  assert(stageIndexAt(80) === 3);
  assert(stageIndexAt(125) === 4);
  assert(stageIndexAt(10000) === 4);

  let prevSpawn = Infinity;
  let prevSpeed = -Infinity;
  let prevMax = -Infinity;
  for (let t = 0; t <= 300; t += 0.5) {
    const d = difficultyAt(t);
    assert(d.spawnInterval <= prevSpawn + 1e-9, 'spawn interval non-increasing');
    assert(d.speedMul >= prevSpeed - 1e-9, 'speed non-decreasing');
    assert(d.maxHazards >= prevMax - 1e-9, 'max hazards non-decreasing');
    assert(d.spawnInterval >= 0.5 - 1e-9);
    assert(d.speedMul <= 1.85 + 1e-9);
    assert(d.maxHazards <= 7);
    assert(d.maxHazards >= 3);
    assert(d.gapWidth >= 220 && d.gapWidth <= 420);
    assert(d.fieldRadius >= 110 && d.fieldRadius <= 180);
    prevSpawn = d.spawnInterval;
    prevSpeed = d.speedMul;
    prevMax = d.maxHazards;
  }
  const cap = difficultyAt(99999);
  approx(cap.spawnInterval, 0.6, 1e-6);
  approx(cap.speedMul, 1.68, 1e-6);
  assert(cap.maxHazards === 7);
  const sp = stageProgress(10);
  assert(sp.index === 0 && sp.progress > 0 && sp.progress < 1);
  assert(formatTime(0) === '0.0s');
  assert(formatTime(65.4).startsWith('1:05'));
});

// ======================= D. COLLISION =======================

test('collision: circle, segment, OBB helpers', () => {
  assert(circleCircle(0, 0, 5, 8, 0, 4) === true);
  assert(circleCircle(0, 0, 5, 9.1, 0, 4) === false);
  approx(pointSegmentDistance(5, 5, 0, 0, 10, 0), 5, 1e-9);
  approx(pointSegmentDistance(-5, 0, 0, 0, 10, 0), 5, 1e-9);
  approx(pointSegmentDistance(15, 0, 0, 0, 10, 0), 5, 1e-9);
  assert(circleSegment(5, 6, 5, 0, 0, 10, 0, 2) === true);
  assert(circleSegment(5, 18, 5, 0, 0, 10, 0, 2) === false);
  // OBB horizontal and rotated 90 degrees
  assert(circleOBB(0, 0, 5, 0, 0, 50, 10, 0) === true);
  assert(circleOBB(0, 20, 5, 0, 0, 50, 10, 0) === false);
  assert(circleOBB(0, 40, 5, 0, 0, 50, 10, Math.PI / 2) === true, 'rotated box is vertical');
  assert(circleOBB(40, 0, 5, 0, 0, 50, 10, Math.PI / 2) === false);
  assert(circleRect(10, 10, 2, 0, 0, 20, 20) === true);
  assert(circleRect(25, 10, 2, 0, 0, 20, 20) === false);
  assert(clamp(5, 0, 3) === 3);
});

// ======================= E. SCORING =======================

test('scoring: survival, combo multiplier, dodge, snapshot', () => {
  const sc = createScoring();
  sc.tick(1, 0);
  assert(sc.snapshot().score === 10);
  sc.tick(1, 2);
  assert(sc.snapshot().score === 25, 'stage bonus applies');
  const g1 = sc.collectOrb();
  assert(g1 === 12 && sc.snapshot().combo === 1);
  const g2 = sc.collectOrb();
  assert(g2 === 15 && sc.snapshot().combo === 2, 'combo multiplier 1.25');
  for (let i = 0; i < 20; i++) sc.collectOrb();
  const snap = sc.snapshot();
  assert(snap.combo === SCORING.comboMax, 'combo capped');
  assert(snap.maxCombo === SCORING.comboMax);
  assert(sc.collectOrb() === Math.round(12 * (1 + (SCORING.comboMax - 1) * 0.25)), 'max combo gain');
  // combo expires
  sc.tick(SCORING.comboTimer + 0.1, 0);
  assert(sc.snapshot().combo === 0);
  const before = sc.snapshot().score;
  sc.dodge();
  assert(sc.snapshot().dodged === 1 && sc.snapshot().score === before + SCORING.dodgeBonus);
  sc.reset();
  assert(sc.snapshot().score === 0 && sc.snapshot().time === 0);
});

// ======================= F. PLAYER =======================

test('player: acceleration, speed cap, arena clamp, trail cap', () => {
  const p = createPlayer('cyan');
  resetPlayer(p, ARENA);
  assert(p.x === 600 && p.y === 450);
  for (let i = 0; i < 120; i++) updatePlayer(p, 1 / 60, { x: 1, y: 0 }, ARENA);
  assert(p.x > 600 + 200, 'moves right');
  const speed = Math.hypot(p.vx, p.vy);
  assert(speed <= PLAYER.maxSpeed + 1e-6, `speed capped: ${speed}`);
  // Hold right long enough to hit the wall.
  for (let i = 0; i < 300; i++) updatePlayer(p, 1 / 60, { x: 1, y: 0 }, ARENA);
  assert(p.x <= ARENA.w - PLAYER.margin + 1e-9, 'clamped inside arena');
  assert(p.trail.length <= PLAYER.trailLength, 'trail length capped');
  // Release: slows to a stop.
  for (let i = 0; i < 180; i++) updatePlayer(p, 1 / 60, { x: 0, y: 0 }, ARENA);
  assert(Math.hypot(p.vx, p.vy) < 1, 'stops smoothly');
  // Diagonal input is normalized.
  resetPlayer(p, ARENA);
  for (let i = 0; i < 30; i++) updatePlayer(p, 1 / 60, { x: 5, y: 5 }, ARENA);
  assert(Math.abs(p.x - 600) > 10 && Math.abs(p.y - 450) > 10, 'diagonal moves both axes');
});

// ======================= G. OBSTACLES =======================

test('obstacle laser: telegraph -> active -> fade -> done, gap collision', () => {
  const o = createObstacle('laser', { axis: 'h', pos: 450, gapCenter: 200, gapWidth: 300, warn: 0.5 }, DIFF0, ARENA);
  assert(o.gapStart === 50 && o.gapEnd === 350);
  const ctx = { arena: ARENA, player: { x: 200, y: 450, vx: 0, vy: 0, r: 15 }, onEvent: () => {} };
  assert(obstaclePhase(o) === 'telegraph');
  assert(obstacleCollides(o, 800, 450, 15) === false, 'no collision during telegraph');
  updateObstacle(o, 0.51, ctx);
  assert(obstaclePhase(o) === 'active');
  assert(obstacleCollides(o, 800, 450, 15) === true, 'beam hits outside gap');
  assert(obstacleCollides(o, 200, 450, 15) === false, 'gap is safe');
  assert(obstacleCollides(o, 50, 450, 15) === true, 'partially in gap counts as hit');
  assert(obstacleCollides(o, 200, 700, 15) === false, 'far from beam is safe');
  updateObstacle(o, 0.45, ctx);
  assert(obstaclePhase(o) === 'fade');
  assert(obstacleCollides(o, 800, 450, 15) === false, 'no collision after beam ends');
  updateObstacle(o, 0.2, ctx);
  assert(o.done === true);
  // vertical laser
  const v = createObstacle('laser', { axis: 'v', pos: 600, gapCenter: 800, gapWidth: 240, warn: 0.3 }, DIFF0, ARENA);
  updateObstacle(v, 0.31, ctx);
  assert(obstacleCollides(v, 600, 100, 15) === true);
  assert(obstacleCollides(v, 600, 800, 15) === false);
});

test('obstacle mine: drift -> armed -> boom -> done with blast collision', () => {
  const events = [];
  const player = { x: 300, y: 300, vx: 0, vy: 0, r: 15 };
  const o = createObstacle('mine', { x: 360, y: 300, dir: Math.PI, speed: 90, blastRadius: 120, fuse: 3 }, DIFF0, ARENA);
  const ctx = { arena: ARENA, player, onEvent: (t, d) => events.push({ t, d }) };
  updateObstacle(o, 1 / 60, ctx);
  assert(o.state === 'armed', 'armed when player is close');
  assert(obstacleCollides(o, 360, 300, 15) === false, 'armed mine is not lethal yet');
  assert(obstacleDangerAt(o, 360 + 100, 300, 0) === true, 'danger preview covers blast radius');
  for (let i = 0; i < 40 && o.state === 'armed'; i++) updateObstacle(o, 1 / 60, ctx);
  assert(o.state === 'boom', 'explodes after arm timer');
  assert(events.some((e) => e.t === 'explode'), 'explode event emitted');
  for (let i = 0; i < 10; i++) updateObstacle(o, 1 / 60, ctx);
  const r = mineBlastRadius(o);
  assert(r > 100, `blast radius grows: ${r}`);
  assert(obstacleCollides(o, 360 + 80, 300, 15) === true, 'inside blast radius');
  assert(obstacleCollides(o, 360 + 300, 300, 15) === false, 'outside blast radius');
  for (let i = 0; i < 30; i++) updateObstacle(o, 1 / 60, ctx);
  assert(o.done === true);
  // Fuse explosion even without proximity
  const far = createObstacle('mine', { x: 100, y: 100, dir: 0, speed: 0, blastRadius: 100, fuse: 0.5 }, DIFF0, ARENA);
  const farCtx = { arena: ARENA, player: { x: 1000, y: 800, r: 15 }, onEvent: () => {} };
  for (let i = 0; i < 90; i++) updateObstacle(far, 1 / 60, farCtx);
  assert(far.state === 'boom' || far.done, 'fuse triggers explosion');
});

test('obstacle blade: moves, rotates, arm collision, exits arena', () => {
  const o = createObstacle('blade', { x: 100, y: 100, dir: 0, speed: 180, armLength: 96, arms: 3, rotation: 0 }, DIFF0, ARENA);
  const ctx = { arena: ARENA, player: { x: 900, y: 800, r: 15 }, onEvent: () => {} };
  const x0 = o.x; const rot0 = o.rotation;
  updateObstacle(o, 1, ctx);
  assert(o.x > x0 + 150, 'moves along direction');
  assert(o.rotation !== rot0, 'rotates');
  const tipX = o.x + Math.cos(o.rotation) * o.armLength;
  const tipY = o.y + Math.sin(o.rotation) * o.armLength;
  assert(obstacleCollides(o, tipX, tipY, 10) === true, 'tip collides');
  assert(obstacleCollides(o, o.x, o.y, 10) === true, 'hub collides');
  assert(obstacleCollides(o, 1100, 850, 10) === false, 'far point safe');
  // Exit -> done
  const ex = createObstacle('blade', { x: ARENA.w + 140, y: 450, dir: 0, speed: 180 }, DIFF0, ARENA);
  updateObstacle(ex, 0.5, ctx);
  assert(ex.done === true, 'done after leaving arena');
});

test('obstacle barrier: moves, bounces inside arena, collides, expires', () => {
  const o = createObstacle('barrier', { x: 300, y: 100, angle: 0, moveDir: Math.PI / 2, length: 200, speed: 185, life: 6 }, DIFF0, ARENA);
  const ctx = { arena: ARENA, player: { x: 1100, y: 100, r: 15 }, onEvent: () => {} };
  assert(obstacleCollides(o, 300, 100, 15) === true, 'hits bar centre');
  assert(obstacleCollides(o, 300, 124, 15) === true, 'hits near bar edge');
  assert(obstacleCollides(o, 300, 140, 15) === false, 'outside thickness');
  let minY = Infinity; let maxY = -Infinity; let bounced = false;
  let prevVy = o.vy;
  for (let i = 0; i < 420 && !o.done; i++) {
    updateObstacle(o, 1 / 60, ctx);
    minY = Math.min(minY, o.y);
    maxY = Math.max(maxY, o.y);
    if (Math.sign(o.vy) !== Math.sign(prevVy)) bounced = true;
    prevVy = o.vy;
    assert(o.y >= o.ey - 1e-6 && o.y <= ARENA.h - o.ey + 1e-6, 'stays inside vertical bounds');
  }
  assert(bounced, 'bounces at arena edges');
  assert(maxY > 500 && minY < 200, 'travels across arena');
  assert(o.done === true, 'expires after lifetime');
});

test('obstacle field: telegraph -> active -> fade -> done, danger circle', () => {
  const o = createObstacle('field', { x: 600, y: 450, radius: 140, warn: 1.0, activeTime: 1.5 }, DIFF0, ARENA);
  const ctx = { arena: ARENA, player: { x: 100, y: 100, r: 15 }, onEvent: () => {} };
  assert(obstaclePhase(o) === 'telegraph');
  assert(obstacleCollides(o, 600 + 100, 450, 15) === false, 'not lethal during telegraph');
  assert(obstacleDangerAt(o, 600 + 100, 450, 0) === true, 'danger zone known in advance');
  updateObstacle(o, 1.05, ctx);
  assert(obstaclePhase(o) === 'active');
  assert(obstacleCollides(o, 600 + 100, 450, 15) === true, 'lethal when active');
  assert(obstacleCollides(o, 600 + 200, 450, 15) === false, 'outside radius safe');
  updateObstacle(o, 1.5, ctx);
  assert(obstaclePhase(o) === 'fade');
  assert(obstacleCollides(o, 600 + 100, 450, 15) === false, 'safe during fade');
  updateObstacle(o, 0.4, ctx);
  assert(o.done === true);
});

test('obstacles: danger ratio is bounded', () => {
  const list = [
    createObstacle('laser', { axis: 'h', pos: 450, gapCenter: 300, gapWidth: 300 }, DIFF0, ARENA),
    createObstacle('mine', { x: 100, y: 100, dir: 0 }, DIFF0, ARENA),
    createObstacle('blade', { x: 100, y: 100, dir: 0 }, DIFF0, ARENA),
    createObstacle('barrier', { x: 300, y: 100, angle: 0, moveDir: Math.PI / 2 }, DIFF0, ARENA),
    createObstacle('field', { x: 600, y: 450 }, DIFF0, ARENA),
  ];
  for (const o of list) {
    const r = obstacleDangerRatio(o, ARENA);
    assert(r > 0 && r <= 0.2, `${o.kind} ratio ${r}`);
  }
});

// ======================= H. SPAWNER FAIRNESS =======================

test('spawner: 240s fairness simulation (budget, caps, gaps, all kinds)', () => {
  const rng = mulberry32(20261224);
  const sp = createSpawner(rng);
  const player = { x: 600, y: 450, vx: 0, vy: 0, r: 15 };
  const arena = ARENA;
  let dodges = 0;
  let spawnEvents = 0;
  let laserSpawned = 0;
  let maxBudget = 0;
  let firstAllKindsAt = null;

  for (let step = 0; step < 240 * 60; step++) {
    const t = step / 60;
    const diff = difficultyAt(t);
    updateSpawner(sp, 1 / 60, {
      arena, player, difficulty: diff, rng, spawnEnabled: true,
      onEvent: (type, data) => {
        if (type === 'dodge') dodges++;
        if (type === 'spawn') {
          spawnEvents++;
          const last = sp.hazards[sp.hazards.length - 1];
          assert(last, 'spawn event must correspond to a hazard');
          // Player is never inside the new hazard's danger zone.
          assert(obstacleDangerAt(last, player.x, player.y, player.r) === false,
            `hazard ${last.kind} spawned on the player at t=${t.toFixed(1)}`);
          if (last.kind === 'laser') {
            laserSpawned++;
            // Gap must be reachable for a player at their current coordinate.
            const pCoord = last.axis === 'h' ? player.x : player.y;
            const reach = 400 * last.warn + last.gapWidth * 0.5;
            assert(Math.abs(last.gapCenter - pCoord) <= reach, 'laser gap reachable');
            assert(laserGapClear(last, sp.hazards), 'laser gap clear of other hazards');
          } else {
            // A newly spawned hazard must not cover the gap of a laser that is still telegraphing.
            for (const L of sp.hazards) {
              if (L !== last && L.kind === 'laser' && L.age < L.warn) {
                assert(laserGapClear(L, [last]), `new ${last.kind} blocked telegraph gap at t=${t.toFixed(1)}`);
              }
            }
          }
        }
      },
    });
    assert(sp.hazards.length <= diff.maxHazards, `hazard cap exceeded at t=${t.toFixed(1)}`);
    const budget = computeBudget(sp.hazards, arena);
    maxBudget = Math.max(maxBudget, budget);
    assert(budget <= FAIRNESS.maxAreaBudget + 1e-6, `area budget exceeded: ${budget} at t=${t.toFixed(1)}`);
    assert(Math.abs(sp.budgetUsed - budget) < 1e-6, 'cached budget matches');
    for (const h of sp.hazards) {
      if (h.kind === 'laser') {
        // A beam must never be active while its safe gap is occupied.
        if (h.age >= h.warn && h.age < h.warn + h.activeTime) {
          assert(laserGapClear(h, sp.hazards), `active laser fired into a blocked gap at t=${t.toFixed(1)}`);
        }
      }
    }
    if (!firstAllKindsAt && OBSTACLE_KINDS.every((k) => sp.stats.byKind[k] > 0)) {
      firstAllKindsAt = t;
    }
  }
  assert(spawnEvents > 40, `enough spawns: ${spawnEvents}`);
  assert(dodges > 20, `obstacles expire and count as dodged: ${dodges}`);
  assert(firstAllKindsAt !== null && firstAllKindsAt < 60, `all 5 kinds within 60s: ${firstAllKindsAt}`);
  assert(laserSpawned > 5, 'lasers spawned');
  assert(maxBudget > 0.1 && maxBudget <= FAIRNESS.maxAreaBudget + 1e-6, `budget used: ${maxBudget.toFixed(3)}`);
  for (const k of OBSTACLE_KINDS) {
    assert(sp.stats.byKind[k] >= 5, `kind ${k} spawned ${sp.stats.byKind[k]} times`);
  }
});

// ======================= I. GAME FLOW =======================

function makeGameHarness(rng) {
  const calls = { runStart: 0, runEnd: [], stage: [], pause: [], resume: [], tutStep: [], tutHit: 0, tutDone: [] };
  const stubRenderer = {
    arena: { w: 1200, h: 900 },
    getArena() { return this.arena; },
    setQuality() { return { arenaChanged: false, arena: this.arena }; },
    applySize() { return { arenaChanged: false, arena: this.arena }; },
    render() {},
    toWorld(x, y) { return { x, y }; },
  };
  const stubAudio = {
    intensity: 0,
    suspended: false,
    setIntensity(v) { this.intensity = v; },
    suspend() { this.suspended = true; },
    resume() { this.suspended = false; },
    sfx: new Proxy({}, { get: () => () => {} }),
  };
  const steer = { fn: () => ({ x: 0, y: 0 }) };
  const stubInput = { reset() {}, getSteer(p) { return steer.fn(p); }, isCoarse: () => false };
  const game = createGame({
    renderer: stubRenderer,
    audio: stubAudio,
    input: stubInput,
    rng: rng || Math.random,
    callbacks: {
      onRunStart: () => calls.runStart++,
      onRunEnd: (s) => calls.runEnd.push(s),
      onStageChange: (i) => calls.stage.push(i),
      onPause: (s) => calls.pause.push(s),
      onResume: (r) => calls.resume.push(r),
      onTutorialStep: (s) => calls.tutStep.push(s),
      onTutorialHit: () => calls.tutHit++,
      onTutorialComplete: (d) => calls.tutDone.push(d),
    },
  });
  return { game, calls, steer, stubAudio };
}

function steerTo(p, target, dead = 8) {
  const dx = target.x - p.x;
  const dy = target.y - p.y;
  const d = Math.hypot(dx, dy);
  if (d < dead) return { x: 0, y: 0 };
  return { x: dx / d, y: dy / d };
}

test('game: tutorial flow (collect orbs -> dodge laser -> start run)', () => {
  const { game, calls, steer } = makeGameHarness();
  game.startTutorial();
  assert(game.getMode() === 'tutorial');
  assert(game.getTutorial().step === 1);
  assert(game.getCollectibles().orbs.length === 2);
  const dt = 1 / 60;
  let guard = 0;
  while (game.getTutorial().step === 1 && guard++ < 60 * 25) {
    const orbs = game.getCollectibles().orbs;
    const p = game.getPlayer();
    steer.fn = orbs.length ? (pl) => steerTo(pl, orbs[0], 4) : () => ({ x: 0, y: 0 });
    game.update(dt);
  }
  assert(game.getTutorial().step === 2, `reached step 2 (step=${game.getTutorial().step}, guard=${guard})`);
  const laser = game.getSpawner().hazards[0];
  assert(laser && laser.kind === 'laser', 'tutorial laser spawned');
  // Move into the gap before the beam fires.
  guard = 0;
  while (game.getTutorial().step === 2 && guard++ < 60 * 10) {
    steer.fn = (pl) => steerTo(pl, { x: laser.gapCenter, y: laser.pos }, 5);
    game.update(dt);
  }
  assert(game.getTutorial().step === 3, `reached step 3 (step=${game.getTutorial().step}, hits=${calls.tutHit})`);
  assert(calls.tutStep.join(',') === '1,2,3', `tutorial steps emitted: ${calls.tutStep.join(',')}`);
  assert(calls.tutHit === 0, 'tutorial completed without hits');
  steer.fn = () => ({ x: 0, y: 0 });
  const started = game.tutorialNext();
  assert(started === true);
  assert(calls.tutDone[0] === true);
  assert(calls.runStart === 1 && game.getMode() === 'run');
});

test('game: tutorial hit is forgiving (no death, core moved to gap)', () => {
  const { game, calls, steer } = makeGameHarness();
  game.startTutorial();
  const dt = 1 / 60;
  let guard = 0;
  while (game.getTutorial().step === 1 && guard++ < 60 * 25) {
    const orbs = game.getCollectibles().orbs;
    steer.fn = orbs.length ? (pl) => steerTo(pl, orbs[0], 4) : () => ({ x: 0, y: 0 });
    game.update(dt);
  }
  assert(game.getTutorial().step === 2);
  const laser = game.getSpawner().hazards[0];
  // Stay right in the beam line outside the gap on purpose.
  steer.fn = (pl) => steerTo(pl, { x: laser.gapEnd + 120, y: laser.pos }, 5);
  guard = 0;
  while (game.getTutorial().step === 2 && guard++ < 60 * 10) game.update(dt);
  assert(calls.tutHit >= 1, 'tutorial hit was triggered');
  assert(game.getMode() === 'tutorial' || game.getMode() === 'run', 'player is not killed in tutorial');
  assert(game.getTutorial().step === 3, 'tutorial still completes after a hit');
  assert(calls.runEnd.length === 0, 'no game over during tutorial');
});

test('game: run scoring, pause/resume rules, deterministic death', () => {
  const { game, calls, steer, stubAudio } = makeGameHarness();
  game.startRun();
  assert(calls.runStart === 1 && game.getMode() === 'run');
  const dt = 1 / 60;
  // 3 seconds idle (no hazard can kill that fast? clear hazards to be deterministic).
  game.getSpawner().hazards.length = 0;
  for (let i = 0; i < 180; i++) {
    game.getSpawner().hazards.length = 0;
    game.update(dt);
  }
  const hud = game.getHudState();
  assert(hud.score >= 29 && hud.score <= 31, `score after 3s: ${hud.score}`);
  assert(Math.abs(hud.time - 3) < 0.05, `time: ${hud.time}`);

  // Pause: auto resume is ignored for user pause.
  assert(game.pause('user') === true);
  assert(game.getMode() === 'paused' && game.getPauseSource() === 'user');
  assert(stubAudio.suspended === true, 'audio suspended on pause');
  assert(calls.pause[0] === 'user');
  assert(game.resume('auto') === false, 'auto resume must not resume a user pause');
  assert(game.getMode() === 'paused');
  assert(game.resume('user') === true);
  assert(game.getMode() === 'run' && calls.resume[0] === 'user');

  // Auto pause can be resumed automatically.
  assert(game.pause('auto') === true);
  assert(game.getMode() === 'paused' && game.getPauseSource() === 'auto');
  assert(game.resume('auto') === true && game.getMode() === 'run');

  // Deterministic death: a laser beam fires right on the player, gap far away.
  game.getSpawner().hazards.length = 0;
  const laser = createObstacle('laser', { axis: 'h', pos: 450, gapCenter: 80, gapWidth: 120, warn: 0.1 }, difficultyAt(0), game.getArena());
  game.getSpawner().hazards.push(laser);
  let guard = 0;
  while (game.getMode() === 'run' && guard++ < 120) game.update(dt);
  assert(game.getMode() === 'over', 'player died on active laser');
  assert(calls.runEnd.length === 1, 'run end emitted once');
  const summary = calls.runEnd[0];
  assert(summary.score >= 30 && summary.time > 3 && summary.time < 5, `summary: ${JSON.stringify(summary)}`);
  assert(summary.dodged >= 0 && summary.orbs >= 0);
  // No further score accumulation after death.
  const scoreAtDeath = game.getHudState().score;
  for (let i = 0; i < 60; i++) game.update(dt);
  assert(game.getHudState().score === scoreAtDeath, 'score frozen after game over');
  assert(calls.runEnd.length === 1, 'no duplicate run end');
  steer.fn = () => ({ x: 0, y: 0 });
});

// Predictive danger check used by the QA pilot: current position + a short look-ahead for moving hazards.
function pilotDanger(h, x, y, margin) {
  if (obstacleDangerAt(h, x, y, margin)) return true;
  const vx = h.vx || 0;
  const vy = h.vy || 0;
  if ((h.kind === 'barrier' || h.kind === 'blade' || h.kind === 'mine' || h.kind === 'field') && (vx !== 0 || vy !== 0)) {
    for (const t of [0.25, 0.5, 0.8]) {
      if (obstacleDangerAt({ ...h, x: h.x + vx * t, y: h.y + vy * t }, x, y, margin)) return true;
    }
  }
  return false;
}

function aiSteer(p, hazards, arena) {
  const TAU = Math.PI * 2;
  // Laser urgency: a charging or firing beam is dodged by standing in its gap.
  for (const h of hazards) {
    if (h.kind !== 'laser') continue;
    const firing = h.age >= h.warn && h.age < h.warn + h.activeTime;
    const charging = h.age < h.warn && (h.warn - h.age) < 1.4;
    if (!firing && !charging) continue;
    const along = h.axis === 'h' ? p.x : p.y;
    const inGap = along > h.gapStart + 36 && along < h.gapEnd - 36;
    if (inGap) break; // safe from the beam: let the sampling handle other hazards inside the gap
    const target = h.axis === 'h' ? { x: h.gapCenter, y: h.pos } : { x: h.pos, y: h.gapCenter };
    let blocked = false;
    for (const o of hazards) {
      if (o !== h && pilotDanger(o, target.x, target.y, 22)) { blocked = true; break; }
    }
    if (!blocked) return steerTo(p, target, 6);
  }
  let best = null;
  let bestScore = -Infinity;
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * TAU;
    for (const d of [0, 55, 110]) {
      const x = clamp(p.x + Math.cos(a) * d, 42, arena.w - 42);
      const y = clamp(p.y + Math.sin(a) * d, 42, arena.h - 42);
      let score = 0;
      let danger = false;
      for (const h of hazards) {
        if (pilotDanger(h, x, y, 24)) { danger = true; break; }
        if (h.kind === 'laser') continue;
        const c = obstacleCenter(h);
        score += Math.min(260, Math.hypot(x - c.x, y - c.y)) * 0.01;
      }
      if (danger) continue;
      const edge = Math.min(x, y, arena.w - x, arena.h - y);
      score += Math.min(edge, 120) * 0.02;
      score += Math.min(d, 110) * 0.003;
      if (score > bestScore) { bestScore = score; best = { x, y }; }
    }
  }
  if (!best) return { x: 0, y: 0 };
  return steerTo(p, best, 10);
}

test('game: long evasive run stays stable, fair and bounded (150s)', () => {
  const { game, calls, steer } = makeGameHarness(mulberry32(20261224));
  game.startRun();
  const dt = 1 / 60;
  steer.fn = (p) => aiSteer(p, game.getSpawner().hazards, game.getArena());
  let steps = 0;
  const maxSteps = 150 * 60;
  let maxHazards = 0;
  let maxParticles = 0;
  let maxRings = 0;
  let maxTexts = 0;
  let budgetViolations = 0;
  while (steps < maxSteps && game.getMode() === 'run') {
    game.update(dt);
    steps++;
    const sp = game.getSpawner();
    const diff = difficultyAt(steps / 60);
    maxHazards = Math.max(maxHazards, sp.hazards.length);
    maxParticles = Math.max(maxParticles, game.getParticles().activeCount());
    maxRings = Math.max(maxRings, game.getEffects().rings.length);
    maxTexts = Math.max(maxTexts, game.getEffects().texts.length);
    if (sp.hazards.length > diff.maxHazards) throw new Error('hazard cap violated in live game');
    if (computeBudget(sp.hazards, game.getArena()) > FAIRNESS.maxAreaBudget + 1e-6) budgetViolations++;
    if (game.getEffects().rings.length > 24 || game.getEffects().texts.length > 16) throw new Error('effects pool overflow');
  }
  const survived = steps / 60;
  const hud = game.getHudState();
  const stats = game.getSpawner().stats;
  console.log(`    [sim] survived ${survived.toFixed(1)}s, score ${hud.score}, stage ${hud.stageId}, spawned ${stats.spawned} ${JSON.stringify(stats.byKind)}, particles max ${maxParticles}`);
  assert(survived >= 25, `QA pilot should survive at least 25s (survived ${survived.toFixed(1)}s)`);
  assert(hud.score > 300, `score grows: ${hud.score}`);
  assert(budgetViolations === 0, 'area budget never exceeded in live game');
  assert(maxHazards <= 7, `hazards bounded: ${maxHazards}`);
  assert(maxParticles <= 460, `particles bounded: ${maxParticles}`);
  assert(maxRings <= 24 && maxTexts <= 16, 'effect pools bounded');
  assert(stats.byKind.laser > 0 && stats.byKind.mine > 0 && stats.byKind.blade > 0 && stats.byKind.barrier > 0 && stats.byKind.field > 0, 'all 5 kinds appear in live game');
  // Either the AI is still alive or it died once (no duplicate end events).
  assert(calls.runEnd.length <= 1);
});

test('game: quality switching and particles budget', () => {
  const { game } = makeGameHarness();
  const res = game.setQuality('low');
  assert(res.arenaChanged === false);
  assert(game.getQualityKey() === 'low');
  assert(game.getParticles().getBudget() === QUALITY.low.maxParticles);
  game.setQuality('high');
  assert(game.getParticles().getBudget() === QUALITY.high.maxParticles);
  game.setQuality('nonsense');
  assert(game.getQualityKey() === 'medium');
  game.setSkin('solar');
  assert(game.getPlayer().skinId === 'solar');
});

test('game: tutorial skip starts a normal run', () => {
  const { game, calls } = makeGameHarness();
  game.startTutorial();
  const skipped = game.tutorialSkip();
  assert(skipped === true);
  assert(calls.tutDone[0] === false);
  assert(calls.runStart === 1 && game.getMode() === 'run');
});

// ======================= J. PARTICLES / EFFECTS / AUDIO =======================

test('particles: pooling, budget and no growth', () => {
  const ps = createParticles(100);
  ps.setBudget(50);
  assert(ps.getBudget() === 50);
  for (let i = 0; i < 2000; i++) ps.burst(100, 100, '#fff', 5, { speed: 100 });
  assert(ps.activeCount() <= 50, 'pool respects budget');
  ps.update(5);
  assert(ps.activeCount() === 0, 'particles expire');
  ps.setBudget(5);
  assert(ps.getBudget() >= 30, 'minimum budget guard');
});

test('effects: ring and text pools bounded, decay works', () => {
  const fx = createEffects();
  for (let i = 0; i < 100; i++) {
    addRing(fx, 0, 0, { maxRadius: 100, life: 0.4 });
    addText(fx, 0, 0, '+1');
  }
  assert(fx.rings.length <= 24 && fx.texts.length <= 16);
  addShake(fx, 20);
  addFlash(fx, 0.5);
  updateEffects(fx, 2);
  assert(fx.shake === 0 && fx.flash === 0 && fx.rings.length === 0 && fx.texts.length === 0);
});

// Minimal Web Audio mock (no browser needed): enough surface for the music engine and audio facade.
function makeFakeAudio() {
  class Param {
    constructor(v = 0) { this.value = v; }
    setValueAtTime() { return this; }
    exponentialRampToValueAtTime() { return this; }
    linearRampToValueAtTime() { return this; }
    setTargetAtTime() { return this; }
  }
  class Node {
    connect() { return this; }
    disconnect() {}
  }
  class Osc extends Node {
    constructor() { super(); this.type = 'sine'; this.frequency = new Param(440); this.detune = new Param(0); this.started = 0; this.stopped = 0; }
    start() { this.started++; }
    stop() { this.stopped++; }
  }
  class Gain extends Node { constructor() { super(); this.gain = new Param(1); } }
  class Filter extends Node { constructor() { super(); this.type = 'lowpass'; this.frequency = new Param(350); this.Q = new Param(1); } }
  class BufSrc extends Node { constructor() { super(); this.buffer = null; } start() {} stop() {} }
  class FakeAudioContext {
    constructor() {
      FakeAudioContext.instances++;
      this.state = 'suspended';
      this.sampleRate = 8000;
      this.currentTime = 0;
      this.destination = new Node();
      this.nodes = 0;
      this.oscs = 0;
    }
    createGain() { this.nodes++; return new Gain(); }
    createOscillator() { this.nodes++; this.oscs++; return new Osc(); }
    createBiquadFilter() { this.nodes++; return new Filter(); }
    createBufferSource() { this.nodes++; return new BufSrc(); }
    createBuffer(ch, len) { return { getChannelData: () => new Float32Array(len) }; }
    resume() { this.state = 'running'; if (this.onstatechange) this.onstatechange(); return Promise.resolve(); }
    suspend() { this.state = 'suspended'; if (this.onstatechange) this.onstatechange(); return Promise.resolve(); }
  }
  FakeAudioContext.instances = 0;
  return FakeAudioContext;
}

test('audio: safe without AudioContext (no throws)', () => {
  const a = createAudio();
  a.unlock();
  a.setVolume(0.5);
  a.setMuted(true);
  a.setMuted(false);
  a.setMusicEnabled(false);
  a.setMusicEnabled(true);
  a.setIntensity(3);
  a.sfx.click(); a.sfx.back(); a.sfx.start(); a.sfx.pause(); a.sfx.orb(4); a.sfx.dodge();
  a.sfx.warning(); a.sfx.boom(); a.sfx.hit(); a.sfx.stageUp(); a.sfx.gameOver(); a.sfx.reward(); a.sfx.error();
  a.suspend();
  assert(a.isSuspended() === true);
  a.resume();
  assert(a.hasContext() === false, 'no AudioContext in Node');
  assert(a._internal().volume === 0.5);
  assert(a._internal().musicVolume === 0.55, 'music volume has its own default');
});

await testAsync('audio: one AudioContext, continuous music, separate volumes, suspend/resume', async () => {
  const FakeAC = makeFakeAudio();
  const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, 'window');
  const prevWindow = globalThis.window;
  globalThis.window = { AudioContext: FakeAC };
  try {
    const a = createAudio();
    a.setMusicVolume(0.4);
    a.setSfxVolume(0.6);
    assert(a.hasContext() === false, 'no AudioContext before the first gesture');
    a.unlock();
    await new Promise((r) => setTimeout(r, 0));
    let st = a.getDebugState();
    assert(st.hasContext === true && st.contextCount === 1, 'context created on gesture');
    assert(st.ctxState === 'running');
    assert(st.musicRunning === true, 'music starts automatically after unlock');
    a.unlock();
    a.unlock();
    assert(a.getDebugState().contextCount === 1, 'repeated gestures never create new contexts');
    assert(FakeAC.instances === 1);

    a.setMusicEnabled(false);
    assert(a.getDebugState().musicRunning === false, 'turning music off stops the scheduler');
    a.setMusicEnabled(true);
    st = a.getDebugState();
    assert(st.musicRunning === true && st.musicStarts >= 2, 'turning music on starts it again');
    const startsBefore = st.musicStarts;
    a.setMusicEnabled(true);
    assert(a.getDebugState().musicStarts === startsBefore, 'no double start');

    a.suspend();
    await new Promise((r) => setTimeout(r, 0));
    st = a.getDebugState();
    assert(st.ctxState === 'suspended' && st.musicRunning === false, 'suspend stops music and context');
    a.resume();
    await new Promise((r) => setTimeout(r, 0));
    st = a.getDebugState();
    assert(st.ctxState === 'running' && st.musicRunning === true, 'resume restores music');

    // Music disabled: resume must not restart the scheduler.
    a.setMusicEnabled(false);
    a.suspend();
    await new Promise((r) => setTimeout(r, 0));
    a.resume();
    await new Promise((r) => setTimeout(r, 0));
    st = a.getDebugState();
    assert(st.ctxState === 'running' && st.musicRunning === false, 'music stays off after resume when disabled');

    a.setMusicVolume(0.25);
    a.setSfxVolume(0.35);
    a.setMuted(true);
    st = a.getDebugState();
    assert(st.musicVolume === 0.25 && st.sfxVolume === 0.35 && st.muted === true);
    assert(st.musicVolume !== st.sfxVolume, 'separate music and SFX volumes');
    assert(st.contextCount === 1, 'still a single AudioContext');
  } finally {
    if (hadWindow) globalThis.window = prevWindow; else delete globalThis.window;
  }
});

await testAsync('music: loop scheduler advances, no double start, stops without leaks', async () => {
  const FakeAC = makeFakeAudio();
  const ctx = new FakeAC();
  ctx.state = 'running';
  const noise = ctx.createBuffer(1, 800);
  const dest = ctx.createGain();
  const m = createMusicEngine({ ctx, destination: dest, noiseBuffer: noise, getIntensity: () => 2 });
  assert(m.getLoopSteps() === 64, '4 bars x 16 steps');
  assert(m.start() === true);
  assert(m.start() === false, 'second start is ignored');
  assert(m.getStarts() === 1);
  await new Promise((r) => setTimeout(r, 260));
  assert(m.getStep() > 0, 'scheduler advances the loop');
  m.stop();
  const frozen = m.getStep();
  const nodesAtStop = ctx.nodes;
  await new Promise((r) => setTimeout(r, 180));
  assert(m.isRunning() === false && m.getStep() === frozen, 'no scheduling after stop (timer cleared)');
  assert(ctx.nodes === nodesAtStop, 'no new audio nodes are created while stopped');
  assert(m.start() === true && m.getStarts() === 2, 'restart works after stop');
  m.stop();
  // Scheduling while the context is not running must be a safe no-op.
  ctx.state = 'suspended';
  assert(m.start() === false, 'cannot start music on a suspended context');
});

// ======================= K. PLATFORM / ADS / LEADERBOARD (offline paths) =======================

await testAsync('sdk: offline in Node without YaGames', async () => {
  const ysdk = await initSDK(200);
  assert(ysdk === null);
  assert(getSDKStatus() === 'offline');
  assert(isSDKReady() === false);
  assert(callLoadingReady() === false);
  assert(gameplayStart() === true, 'local gameplay state still tracked');
  assert(gameplayStart() === false, 'no duplicate start');
  assert(gameplayStop() === true);
  assert(gameplayStop() === false, 'no duplicate stop');
});

await testAsync('ads: offline paths and frequency logic', async () => {
  const adsState = { runsSinceInterstitial: 0, lastInterstitialAt: 0 };
  let saves = 0;
  let before = 0; let after = 0;
  const ads = createAds({
    getAdsState: () => adsState,
    onAdsStateChange: () => saves++,
    beforeAd: () => before++,
    afterAd: () => after++,
  });
  assert(ads.canShowInterstitial() === false);
  adsState.runsSinceInterstitial = 2;
  assert(ads.canShowInterstitial() === true);
  adsState.lastInterstitialAt = Date.now();
  assert(ads.canShowInterstitial() === false, 'cooldown blocks');
  adsState.lastInterstitialAt = 0;
  const r1 = await ads.showInterstitial();
  assert(r1.shown === false && r1.reason === 'offline');
  const r2 = await ads.showRewarded();
  assert(r2.rewarded === false && r2.reason === 'offline');
  assert(before === 0 && after === 0, 'no ad hooks when SDK is offline');
  assert(ads.setBannerVisible === undefined, 'sticky banner is not managed by the ads module anymore');
  ads.noteRunFinished();
  assert(adsState.runsSinceInterstitial === 3);
  assert(saves === 1);
});

await testAsync('banner: offline, API mode, platform mode, not connected, ad busy', async () => {
  // 1. Offline: no SDK adv → nothing is called, no errors.
  const off = createBannerManager({ getAdv: () => null });
  const st0 = await off.init();
  assert(st0.mode === 'offline' && st0.stickyShowing === false && st0.showCalls === 0);
  assert((await off.ensureShown()) === false);
  assert(off.getState().hideCalls === 0);

  // 2. API control: hidden at boot → shown once, never hidden, idempotent on every screen change.
  let shown = false;
  let shows = 0;
  let hides = 0;
  const adv = {
    getBannerAdvStatus: async () => ({ stickyAdvIsShowing: shown }),
    showBannerAdv: async () => { shows++; shown = true; return { stickyAdvIsShowing: true }; },
    hideBannerAdv: async () => { hides++; shown = false; },
  };
  const m = createBannerManager({ getAdv: () => adv });
  const st1 = await m.init();
  assert(st1.mode === 'shown' && st1.stickyShowing === true && shows === 1);
  for (const screen of ['menu', 'settings', 'leaderboard', 'game', 'paused', 'gameover', 'game']) {
    await m.refresh();
    await m.ensureShown(screen);
  }
  assert(shows === 1, 'showBannerAdv is not repeated on screen changes / frames');
  assert(hides === 0 && shown === true, 'the game never hides the sticky banner');
  assert(m.getState().hideCalls === 0);

  // 3. Platform control: the banner is already showing → the game does not call show.
  let pShows = 0;
  const pAdv = {
    getBannerAdvStatus: async () => ({ stickyAdvIsShowing: true }),
    showBannerAdv: async () => { pShows++; return { stickyAdvIsShowing: true }; },
  };
  const pm = createBannerManager({ getAdv: () => pAdv });
  const pst = await pm.init();
  assert(pst.mode === 'shown' && pst.stickyShowing === true && pShows === 0, 'platform-managed banner is left alone');
  await pm.refresh();
  assert(pShows === 0);

  // 4. Not connected: reported once, no retry loop.
  let nShows = 0;
  const nAdv = {
    getBannerAdvStatus: async () => { throw { code: 'NOT_CONNECTED' }; },
    showBannerAdv: async () => { nShows++; throw { code: 'NOT_CONNECTED' }; },
  };
  const nm = createBannerManager({ getAdv: () => nAdv });
  const nst = await nm.init();
  assert(nst.mode === 'not_connected' && nst.stickyShowing === false);
  await nm.ensureShown();
  await nm.refresh();
  assert(nShows === 1, 'not connected banner is not retried in a loop');

  // 5. Fullscreen ad in progress: the banner is not touched.
  let bShows = 0;
  let busy = true;
  const bAdv = {
    getBannerAdvStatus: async () => ({ stickyAdvIsShowing: false }),
    showBannerAdv: async () => { bShows++; return { stickyAdvIsShowing: true }; },
  };
  const bm = createBannerManager({ getAdv: () => bAdv, isAdBusy: () => busy });
  await bm.init();
  assert(bShows === 0, 'banner is not shown while a fullscreen ad is busy');
  busy = false;
  await bm.ensureShown('after-ad');
  assert(bShows === 1, 'banner is restored after the ad');

  // 6. No banner API on the adv object: safe fallback.
  const noApi = createBannerManager({ getAdv: () => ({ getBannerAdvStatus: async () => ({ stickyAdvIsShowing: false }) }) });
  const nst2 = await noApi.init();
  assert(nst2.stickyShowing === false && nst2.mode === 'unavailable');
});

await testAsync('leaderboard: technical name neondodgescore', async () => {
  assert(LEADERBOARD_NAME === 'neondodgescore');
  const jsDir = fileURLToPath(new URL('../js', import.meta.url));
  const files = [];
  (function walk(dir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(p);
      else if (ent.name.endsWith('.js')) files.push(p);
    }
  })(jsDir);
  assert(files.length > 10);
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    assert(!src.includes('neon_dodge_score'), `old leaderboard id found in ${path.basename(f)}`);
  }
  const cfg = fs.readFileSync(path.join(jsDir, 'data', 'config.js'), 'utf8');
  assert(cfg.includes("'neondodgescore'"), 'config uses the new leaderboard id');
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert(!html.includes('neon_dodge_score'), 'index.html has no old leaderboard id');
});

await testAsync('leaderboard: offline paths and error classification', async () => {
  assert(classifyLeaderboardError({ code: '404' }) === 'not_configured');
  assert(classifyLeaderboardError({ code: 'LEADERBOARD_PLAYER_NOT_PRESENT' }) === 'not_ranked');
  assert(classifyLeaderboardError(new Error('Network error')) === 'network');
  assert(classifyLeaderboardError({ code: 'UNAUTHORIZED' }) === 'unauthorized');
  assert(classifyLeaderboardError(null) === 'error');
  assert(isAuthorized() === false, 'guest by default');
  const s = await submitScore(100);
  assert(s.ok === false && s.reason === 'offline');
  const l = await fetchLeaderboard();
  assert(l.ok === false && l.reason === 'offline');
  const p = await fetchPlayerEntry();
  assert(p.ok === false);
});

// ======================= L. MISC CONFIG =======================

test('config: arena aspect ratio bounded, skins valid, quality tiers', () => {
  for (const [w, h] of [[1920, 1080], [1280, 720], [1024, 768], [390, 844], [844, 390], [768, 1024], [2560, 1080]]) {
    const a = computeArena(w, h);
    const ratio = Math.max(a.w / a.h, a.h / a.w);
    assert(ratio <= 2.0 + 1e-9, `aspect ratio ${ratio} for ${w}x${h}`);
    assert(a.w >= 560 && a.w <= 1575 && a.h === 900);
  }
  assert(SKINS.length === 6);
  const costs = SKINS.map((s) => s.cost);
  assert(costs.includes(0) && Math.max(...costs) <= 3);
  for (const s of SKINS) {
    assert(getSkin(s.id).id === s.id);
    assert(/^#[0-9A-Fa-f]{6}$/.test(s.primary));
  }
  assert(getSkin('unknown').id === 'cyan');
  assert(['low', 'medium', 'high'].includes(detectQualityTier('low')));
  assert(detectQualityTier('auto') !== undefined);
  assert(ADS.interstitialEveryRuns >= 2, 'interstitial is not shown after every run');
});

test('state: bus and state machine', () => {
  const bus = createBus();
  let got = 0;
  const off = bus.on('x', (v) => { got += v; });
  bus.emit('x', 2);
  off();
  bus.emit('x', 5);
  assert(got === 2);
  const changes = [];
  const sm = (() => {
    let cur = STATE.LOADING;
    return {
      get: () => cur,
      set: (n) => { if (n === cur) return false; cur = n; changes.push(n); return true; },
    };
  })();
  sm.set(STATE.MENU); sm.set(STATE.MENU); sm.set(STATE.PLAYING);
  assert(changes.join(',') === 'menu,playing');
});

// ======================= SUMMARY =======================

const passed = results.filter((r) => r.ok).length;
console.log('\n================ NEON DODGE SMOKE TEST ================');
for (const r of results) {
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok ? '' : ` -> ${r.error}`}`);
}
console.log(`-------------------------------------------------------`);
console.log(`TOTAL: ${results.length}  PASSED: ${passed}  FAILED: ${failed}`);
console.log(`File: ${path.basename(fileURLToPath(import.meta.url))}`);
if (failed > 0) process.exit(1);
