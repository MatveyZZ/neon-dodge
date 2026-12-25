// NEON DODGE — application entry point: boots the SDK, wires game, UI, platform, ads and storage.
import { ADS, SKINS, detectQualityTier } from './data/config.js';
import { createStorage } from './data/storage.js';
import { applyRunToSave, buySkin, selectSkin, addTokens, mergeSaves } from './data/save-schema.js';
import { createI18n } from './data/localization.js';
import { createRenderer } from './core/renderer.js';
import { createInput } from './systems/input.js';
import { createAudio } from './systems/audio.js';
import { createLoop } from './core/loop.js';
import { createGame } from './core/game.js';

import { initSDK, callLoadingReady, gameplayStart, gameplayStop } from './platform/yandex-sdk.js';
import { initPlatformEvents } from './platform/yandex-events.js';
import { createAds } from './platform/yandex-ads.js';
import { createBannerManager } from './platform/yandex-banner.js';
import { initPlayer, isAuthorized, getPlayerName, isPlayerAvailable, openAuthDialog, getCloudSave, setCloudSave } from './platform/yandex-player.js';
import { submitScore, fetchPlayerEntry, resetLeaderboardCache } from './platform/yandex-leaderboard.js';
import { detectLanguage } from './platform/yandex-localization.js';

import { $, $$ } from './ui/dom.js';
import { createToasts } from './ui/toast.js';
import { createConfirm } from './ui/confirm.js';
import { showScreen, backScreen, currentScreen, clearStack, resetToScreen, setScreenShowListener } from './ui/screens.js';
import { createHud } from './ui/hud.js';
import { createMenu } from './ui/menu.js';
import { createGameOver } from './ui/gameover.js';
import { createLeaderboard } from './ui/leaderboard.js';
import { createSettings } from './ui/settings.js';
import { createCosmetics } from './ui/cosmetics.js';
import { createTutorial } from './ui/tutorial.js';

// ---------- DOM elements ----------

const els = {
  canvas: $('game-canvas'),
  hud: {
    root: $('hud'),
    score: $('hud-score'),
    time: $('hud-time'),
    stage: $('hud-stage'),
    best: $('hud-best'),
    combo: $('hud-combo'),
    orbs: $('hud-orbs'),
    pauseBtn: $('btn-hud-pause'),
    soundBtn: $('btn-hud-sound'),
    banner: $('stage-banner'),
  },
  menu: {
    play: $('btn-play'),
    leaderboard: $('btn-leaderboard'),
    cosmetics: $('btn-cosmetics'),
    settings: $('btn-settings'),
    howto: $('btn-howto'),
    privacy: $('btn-privacy'),
    best: $('menu-best'),
    tokens: $('menu-tokens'),
    runs: $('menu-runs'),
    hint: $('menu-hint'),
  },
  pause: {
    overlay: $('overlay-pause'),
    resume: $('btn-resume'),
    restart: $('btn-pause-restart'),
    settings: $('btn-pause-settings'),
    menu: $('btn-pause-menu'),
  },
  gameover: {
    overlay: $('overlay-gameover'),
    recordBadge: $('go-record'),
    score: $('go-score'),
    compare: $('go-compare'),
    progressFill: $('go-progress-fill'),
    time: $('go-time'),
    orbs: $('go-orbs'),
    dodged: $('go-dodged'),
    combo: $('go-combo'),
    rank: $('go-rank'),
    best: $('go-best'),
    worldNote: $('go-world-note'),
    retryBtn: $('btn-retry'),
    leaderboardBtn: $('btn-go-leaderboard'),
    menuBtn: $('btn-go-menu'),
    rewardBtn: $('btn-go-reward'),
    tokens: $('go-tokens'),
  },
  leaderboard: {
    tabWorld: $('tab-lb-world'),
    tabLocal: $('tab-lb-local'),
    worldPane: $('lb-world-pane'),
    localPane: $('lb-local-pane'),
    status: $('lb-status'),
    your: $('lb-your'),
    list: $('lb-list'),
    guest: $('lb-guest'),
    loginBtn: $('btn-lb-login'),
    refreshBtn: $('btn-lb-refresh'),
    localStats: $('lb-local-stats'),
    localHistory: $('lb-local-history'),
  },
  settings: {
    soundToggle: $('set-sound'),
    musicToggle: $('set-music'),
    volume: $('set-volume'),
    musicVolume: $('set-music-volume'),
    quality: $('set-quality'),
    lang: $('set-lang'),
    resetBtn: $('btn-reset'),
  },
  cosmetics: {
    tokens: $('cos-tokens'),
    list: $('cos-list'),
    rewardBtn: $('btn-cos-reward'),
  },
  tutorial: {
    overlay: $('overlay-tutorial'),
    stepLabel: $('tut-step-label'),
    title: $('tut-title'),
    text: $('tut-text'),
    progress: $('tut-progress'),
    skipBtn: $('btn-tut-skip'),
    nextBtn: $('btn-tut-next'),
    nextLabel: $('tut-next-label'),
  },
  confirm: {
    overlay: $('overlay-confirm'),
    textEl: $('confirm-text'),
    okBtn: $('btn-confirm-ok'),
    cancelBtn: $('btn-confirm-cancel'),
  },
  toastContainer: $('toast-container'),
};

// ---------- core state ----------

const storage = createStorage();
const loaded = storage.load();
let save = loaded.save;
const audio = createAudio();
const renderer = createRenderer(els.canvas);
const i18n = createI18n('en');
const t = (key, vars) => i18n.t(key, vars);

let sdkReady = false;
let adActive = false;
let loop = null;
let platformEvents = null;
let settingsReturn = 'menu';
let currentGameOverInfo = null;
let submitSeq = 0;
let cloudTimer = null;
let hasSubmittedThisSession = false;
let qualityTier = 'medium';
// True while the platform/browser asks us to stay paused (game_api_pause, hidden tab, blur).
// Audio must not be resumed while it is set, even if a fullscreen ad closes in the meantime.
let platformHold = false;

// ---------- UI modules ----------

const toasts = createToasts(els.toastContainer);
const confirm = createConfirm(els.confirm);

const hud = createHud({
  els: els.hud,
  t,
  getBest: () => save.bestScore,
  onPause: handleHudPause,
  onSound: toggleSound,
});

const menu = createMenu({
  els: els.menu,
  t,
  isCoarse: () => input.isCoarse(),
  onPlay: handlePlay,
  onLeaderboard: openLeaderboard,
  onCosmetics: openCosmetics,
  onSettings: () => openSettings('menu'),
  onHowto: () => openSimpleScreen('howto'),
  onPrivacy: () => openSimpleScreen('privacy'),
});

const gameover = createGameOver({
  els: els.gameover,
  t,
  onRetry: () => leaveGameOver('retry'),
  onMenu: () => leaveGameOver('menu'),
  onLeaderboard: () => { audio.sfx.click(); gameover.hide(); openLeaderboard(); },
  onReward: handleGoReward,
});

const lb = createLeaderboard({
  els: els.leaderboard,
  t,
  getSave: () => save,
  getBest: () => save.bestScore,
  getLang: () => i18n.getLang(),
  isSdkReady: () => sdkReady,
  isAuthorized: () => isAuthorized(),
  getPlayerName: () => getPlayerName(),
  onLogin: handleLogin,
});

const settings = createSettings({
  els: els.settings,
  t,
  onChange: handleSettingsChange,
  onReset: handleResetRequest,
});

const cosmetics = createCosmetics({
  els: els.cosmetics,
  t,
  onSelect: handleSkinSelect,
  onBuy: handleSkinBuy,
  onReward: handleCosReward,
});

const tutorial = createTutorial({
  els: els.tutorial,
  t,
  isCoarse: () => input.isCoarse(),
  onSkip: () => { audio.sfx.click(); game.tutorialSkip(); },
  onNext: () => { audio.sfx.click(); game.tutorialNext(); },
});

// ---------- input / game / ads / loop ----------

const input = createInput(els.canvas, {
  toWorld: (x, y) => renderer.toWorld(x, y),
  onGesture: () => audio.unlock(),
  onPauseKey: handlePauseKey,
  onMuteKey: toggleSound,
});

const game = createGame({
  renderer,
  audio,
  input,
  callbacks: {
    onRunStart: onGameRunStart,
    onRunEnd: onGameRunEnd,
    onStageChange: onGameStageChange,
    onPause: onGamePause,
    onResume: onGameResume,
    onTutorialStep: onTutorialStep,
    onTutorialHit: onTutorialHit,
    onTutorialComplete: onTutorialComplete,
  },
});

const ads = createAds({
  getAdsState: () => save.ads,
  onAdsStateChange: () => storage.save(save),
  beforeAd: adBefore,
  afterAd: adAfter,
});

// Single owner of every sticky banner call. The banner stays visible for the whole session,
// including active gameplay; screens never hide it.
const banner = createBannerManager({ isAdBusy: () => ads.isBusy() });

loop = createLoop(updateFrame, renderFrame);

// ---------- small helpers ----------

function toast(message, type = 'info') {
  toasts.show(message, type);
}

function refreshMenu() {
  menu.refresh(save);
  hud.setBest(save.bestScore);
}

function applyAudioSettings() {
  audio.setSfxVolume(save.settings.volume);
  audio.setMusicVolume(save.settings.musicVolume);
  audio.setMuted(!save.settings.sound);
  audio.setMusicEnabled(save.settings.music);
  hud.setMuted(!save.settings.sound);
}

function applyQuality() {
  qualityTier = detectQualityTier(save.settings.quality);
  game.setQuality(qualityTier);
}

function applyLanguage() {
  const lang = detectLanguage(save.settings.lang);
  i18n.setLang(lang);
  i18n.applyStatic(document);
  refreshUiTexts();
}

function applyAllFromSave() {
  applyAudioSettings();
  applyQuality();
  game.setSkin(save.cosmetics.selected);
  applyLanguage();
}

function refreshUiTexts() {
  refreshMenu();
  settings.render(save);
  cosmetics.render(save);
  lb.refreshLabels();
  tutorial.refresh();
  gameover.refresh();
  hud.resetCache();
}

function pushCloud() {
  if (!sdkReady || !isAuthorized()) return;
  if (cloudTimer) clearTimeout(cloudTimer);
  cloudTimer = setTimeout(() => {
    cloudTimer = null;
    setCloudSave(save).catch(() => {});
  }, 1200);
}

// ---------- frame loop ----------

function updateFrame(dt) {
  if (adActive) return;
  game.update(dt);
  const mode = game.getMode();
  if (mode === 'run' || mode === 'tutorial') {
    hud.update(game.getHudState());
    if (mode === 'tutorial') {
      const tut = game.getTutorial();
      if (tut.step === 1) tutorial.setProgress(tut.orbs);
    }
  }
}

function renderFrame() {
  game.render();
}

// ---------- navigation / screens ----------

function openSimpleScreen(name) {
  audio.sfx.click();
  showScreen(name);
}

function handleBack() {
  const cur = currentScreen();
  if (cur === 'settings') {
    handleSettingsBack();
    return;
  }
  if (cur === 'menu' || cur === 'loading') return;
  const prev = backScreen('menu');
  if (prev === 'menu') refreshMenu();
}

function handleSettingsBack() {
  audio.sfx.back();
  if (settingsReturn === 'pause') {
    showScreen('game', { push: false });
    els.pause.overlay.classList.remove('hidden');
  } else {
    const prev = backScreen('menu');
    if (prev === 'menu') refreshMenu();
  }
}

function openSettings(returnTo) {
  audio.sfx.click();
  settingsReturn = returnTo;
  showScreen('settings');
  settings.render(save);
}

function openCosmetics() {
  audio.sfx.click();
  showScreen('cosmetics');
  cosmetics.render(save);
}

function openLeaderboard() {
  audio.sfx.click();
  showScreen('leaderboard');
  lb.open();
}

// ---------- main menu actions ----------

function handlePlay() {
  audio.unlock();
  audio.sfx.click();
  if (!save.tutorialDone) startTutorialFlow();
  else startRunFromMenu();
}

function startTutorialFlow() {
  platformHold = false;
  tutorial.hide();
  gameover.hide();
  els.pause.overlay.classList.add('hidden');
  showScreen('game', { push: false });
  clearStack();
  hud.setVisible(true);
  hud.resetCache();
  hud.setBest(save.bestScore);
  tutorial.show();
  tutorial.setStep(1);
  tutorial.setProgress(0);
  game.startTutorial();
  gameplayStart();
}

function startRunFromMenu() {
  platformHold = false;
  tutorial.hide();
  gameover.hide();
  els.pause.overlay.classList.add('hidden');
  audio.unlock();
  audio.sfx.start();
  game.startRun();
}

function goMenu() {
  platformHold = false;
  tutorial.hide();
  gameover.hide();
  els.pause.overlay.classList.add('hidden');
  game.resetToIdle();
  hud.setVisible(false);
  resetToScreen('menu');
  refreshMenu();
  audio.setIntensity(0);
  if (!adActive && !platformHold) audio.resume();
}

// ---------- game callbacks ----------

function onGameRunStart() {
  adActive = false;
  tutorial.hide();
  gameover.hide();
  els.pause.overlay.classList.add('hidden');
  showScreen('game', { push: false });
  clearStack();
  hud.setVisible(true);
  hud.resetCache();
  hud.setBest(save.bestScore);
  audio.setIntensity(0);
  gameplayStart();
}

function onGameRunEnd(summary) {
  gameplayStop();
  const now = Date.now();
  const res = applyRunToSave(save, summary, now);
  storage.save(save);
  hud.setBest(save.bestScore);
  hud.setVisible(false);
  currentGameOverInfo = {
    summary,
    isRecord: res.isRecord,
    prevBest: res.prevBest,
    recordGain: res.recordGain,
    tokens: save.tokens,
    rank: 0,
    note: 'none',
  };
  gameover.show(currentGameOverInfo);
  pushCloud();
  submitScoreIfNeeded(summary.score, res.isRecord);
}

function onGameStageChange(idx) {
  if (idx > 0) {
    const st = game.getHudState();
    hud.showStageBanner(st.stageId);
  }
}

function onGamePause(source) {
  gameplayStop();
  if (source === 'user') {
    els.pause.overlay.classList.remove('hidden');
  }
}

function onGameResume() {
  gameplayStart();
  els.pause.overlay.classList.add('hidden');
}

function onTutorialStep(step) {
  tutorial.setStep(step);
  if (step === 1) tutorial.setProgress(0);
}

function onTutorialHit() {
  tutorial.showHitHint();
}

function onTutorialComplete() {
  save.tutorialDone = true;
  storage.save(save);
  pushCloud();
  tutorial.hide();
}

// ---------- pause / sound ----------

function handleHudPause() {
  const mode = game.getMode();
  if (mode === 'run' || mode === 'tutorial') {
    audio.unlock();
    audio.sfx.click();
    game.pause('user');
  }
}

function handlePauseKey() {
  if (confirm.isOpen()) {
    confirm.close(false);
    return;
  }
  const cur = currentScreen();
  if (cur !== 'game') {
    if (cur !== 'menu' && cur !== 'loading') handleBack();
    return;
  }
  const mode = game.getMode();
  if (mode === 'paused') {
    if (game.getPauseSource() === 'user') {
      platformHold = false; // explicit user resume releases the platform hold
      game.resume('user');
    }
    return;
  }
  if (mode === 'run' || mode === 'tutorial') {
    game.pause('user');
  }
}

function toggleSound() {
  save.settings.sound = !save.settings.sound;
  audio.unlock();
  audio.setMuted(!save.settings.sound);
  hud.setMuted(!save.settings.sound);
  if (save.settings.sound) audio.sfx.click();
  storage.save(save);
  settings.render(save);
  pushCloud();
}

function handlePauseResume() {
  audio.sfx.click();
  platformHold = false; // explicit user resume releases the platform hold
  game.resume('user');
}

function handlePauseRestart() {
  audio.sfx.click();
  platformHold = false;
  els.pause.overlay.classList.add('hidden');
  game.startRun();
}

function handlePauseSettings() {
  els.pause.overlay.classList.add('hidden');
  openSettings('pause');
}

function handlePauseMenu() {
  audio.sfx.back();
  goMenu();
}

// ---------- game over ----------

async function leaveGameOver(action) {
  if (adActive) return;
  audio.unlock();
  audio.sfx.click();
  if (ads.canShowInterstitial()) {
    await ads.showInterstitial();
  }
  if (action === 'retry') startRunFromMenu();
  else goMenu();
}

function handleGoReward() {
  if (ads.isBusy()) return;
  runRewardAd('gameover');
}

function handleCosReward() {
  if (ads.isBusy()) return;
  runRewardAd('cosmetics');
}

async function runRewardAd(source) {
  audio.unlock();
  audio.sfx.click();
  if (source === 'gameover') gameover.setRewardBusy(true);
  else cosmetics.setRewardBusy(true);
  let res;
  try {
    res = await ads.showRewarded();
  } catch (e) {
    res = { rewarded: false, shown: false, reason: 'error' };
  }
  if (source === 'gameover') gameover.setRewardBusy(false);
  else cosmetics.setRewardBusy(false);

  if (res && res.rewarded) {
    addTokens(save, ADS.rewardTokens);
    storage.save(save);
    pushCloud();
    audio.sfx.reward();
    toast(t('toast.rewardOk'), 'ok');
    if (source === 'gameover') gameover.setTokens(save.tokens);
    else cosmetics.render(save);
    refreshMenu();
  } else if (res && (res.reason === 'offline' || res.reason === 'error' || res.reason === 'exception')) {
    audio.sfx.error();
    toast(t('toast.adError'), 'warn');
  } else if (res && res.reason !== 'busy') {
    toast(t('toast.rewardFail'), 'warn');
  }
}

async function submitScoreIfNeeded(score, isRecord) {
  if (!sdkReady || !isPlayerAvailable()) {
    gameover.setWorldNote('offline');
    return;
  }
  if (!isAuthorized()) {
    gameover.setWorldNote('guest');
    return;
  }
  if (score <= 0) {
    gameover.setWorldNote('none');
    return;
  }
  if (!isRecord && hasSubmittedThisSession) {
    gameover.setWorldNote('none');
    return;
  }
  const seq = ++submitSeq;
  gameover.setWorldNote('sending');
  const r = await submitScore(score);
  if (seq !== submitSeq) return;
  if (r && r.ok) {
    hasSubmittedThisSession = true;
    gameover.setWorldNote('sent');
    const entry = await fetchPlayerEntry({ force: true });
    if (seq !== submitSeq) return;
    if (entry && entry.ok && entry.rank > 0) {
      gameover.setRank(entry.rank);
      if (currentGameOverInfo) currentGameOverInfo.rank = entry.rank;
    }
  } else {
    const reason = r ? r.reason : 'error';
    let note = 'error';
    if (reason === 'unauthorized') note = 'guest';
    else if (reason === 'not_configured') note = 'notConfigured';
    else if (reason === 'network' || reason === 'offline' || reason === 'unavailable') note = 'offline';
    gameover.setWorldNote(note);
  }
}

// ---------- leaderboard / auth / cloud ----------

async function handleLogin() {
  audio.unlock();
  audio.sfx.click();
  const res = await openAuthDialog();
  if (!res || !res.ok) {
    toast(t('toast.authFail'), 'warn');
    return { ok: false };
  }
  toast(t('toast.authOk'), 'ok');
  audio.sfx.reward();
  await syncCloudAfterAuth();
  if (save.bestScore > 0) {
    const r = await submitScore(save.bestScore);
    if (r && r.ok) {
      hasSubmittedThisSession = true;
      if (gameover.isVisible()) gameover.setWorldNote('sent');
      const entry = await fetchPlayerEntry({ force: true });
      if (entry && entry.ok && entry.rank > 0) {
        gameover.setRank(entry.rank);
        if (currentGameOverInfo) currentGameOverInfo.rank = entry.rank;
      }
    }
  }
  return { ok: true, name: getPlayerName() };
}

async function syncCloudAfterAuth() {
  let cloud = null;
  try {
    cloud = await getCloudSave();
  } catch (e) {
    cloud = null;
  }
  if (cloud && typeof cloud === 'object') {
    save = mergeSaves(save, cloud, Date.now());
    storage.save(save);
    applyAllFromSave();
    if (gameover.isVisible()) {
      gameover.setTokens(save.tokens);
      gameover.refresh();
    }
  }
  setCloudSave(save).catch(() => {});
}

async function syncCloudOnBoot() {
  if (!sdkReady || !isAuthorized()) return;
  let cloud = null;
  try {
    cloud = await getCloudSave();
  } catch (e) {
    cloud = null;
  }
  if (cloud && typeof cloud === 'object') {
    save = mergeSaves(save, cloud, Date.now());
    storage.save(save);
    applyAllFromSave();
    refreshMenu();
  } else {
    setCloudSave(save).catch(() => {});
  }
}

// ---------- settings ----------

function handleSettingsChange(key, value) {
  audio.unlock();
  if (key === 'sound') {
    save.settings.sound = !!value;
    audio.setMuted(!save.settings.sound);
    hud.setMuted(!save.settings.sound);
    if (save.settings.sound) audio.sfx.click();
  } else if (key === 'music') {
    save.settings.music = !!value;
    audio.setMusicEnabled(save.settings.music);
  } else if (key === 'volume') {
    save.settings.volume = value;
    audio.setSfxVolume(value);
  } else if (key === 'musicVolume') {
    save.settings.musicVolume = value;
    audio.setMusicVolume(value);
  } else if (key === 'quality') {
    save.settings.quality = value;
    applyQuality();
  } else if (key === 'lang') {
    save.settings.lang = value;
    applyLanguage();
  } else {
    return;
  }
  storage.save(save);
  settings.render(save);
  pushCloud();
}

async function handleResetRequest() {
  const ok = await confirm.open(t('settings.resetConfirm'));
  if (!ok) return;
  save = storage.reset();
  applyAllFromSave();
  storage.save(save);
  resetLeaderboardCache();
  refreshMenu();
  settings.render(save);
  cosmetics.render(save);
  toast(t('toast.reset'), 'ok');
  pushCloud();
}

// ---------- cosmetics ----------

function handleSkinSelect(id) {
  audio.unlock();
  if (!selectSkin(save, id)) return;
  game.setSkin(id);
  audio.sfx.click();
  storage.save(save);
  cosmetics.render(save);
  refreshMenu();
  pushCloud();
}

async function handleSkinBuy(id) {
  audio.unlock();
  const skin = SKINS.find((s) => s.id === id);
  if (!skin) return;
  const ok = await confirm.open(`${t(`skin.${skin.id}.name`)} — ${t('cosmetics.buy', { n: skin.cost })}`);
  if (!ok) return;
  const res = buySkin(save, id);
  if (res.ok) {
    game.setSkin(id);
    audio.sfx.reward();
    storage.save(save);
    toast(t('toast.bought'), 'ok');
    cosmetics.render(save);
    refreshMenu();
    pushCloud();
  } else {
    audio.sfx.error();
    toast(t('toast.notEnough'), 'warn');
  }
}

// ---------- ads hooks ----------

function adBefore() {
  adActive = true;
  audio.suspend();
  gameplayStop();
  if (loop) loop.stop();
  const mode = game.getMode();
  if (mode === 'run' || mode === 'tutorial') game.pause('ad');
}

function adAfter() {
  adActive = false;
  if (loop) loop.start();
  const mode = game.getMode();
  const userPaused = mode === 'paused' && game.getPauseSource() === 'user';
  if (!userPaused && !platformHold) {
    audio.resume();
    if (mode === 'paused' && game.getPauseSource() === 'auto') game.resume('auto');
  }
  // The sticky banner must be back right after a fullscreen ad, independently of audio state.
  setTimeout(() => { banner.refresh().catch(() => {}); }, 300);
}

// ---------- platform pause/resume (SDK events + browser) ----------

function handleAutoPause(source) {
  platformHold = true;
  if (adActive) return;
  const mode = game.getMode();
  if (mode === 'run' || mode === 'tutorial') {
    game.pause('auto'); // pauses the game and suspends audio inside game.js
    return;
  }
  audio.suspend();
}

function handleAutoResume(source) {
  platformHold = false;
  if (adActive) return;
  if (typeof document !== 'undefined' && document.hidden) return;
  const mode = game.getMode();
  if (mode === 'paused') {
    game.resume('auto'); // resumes audio only for auto-pauses
    return;
  }
  if (mode === 'idle' || mode === 'over') {
    audio.resume();
    return;
  }
  // Run/tutorial without an auto-pause (e.g. focus returned quickly): keep audio in sync.
  audio.resume();
}

// ---------- resize / global listeners ----------

function onResize() {
  game.resize();
}

window.addEventListener('resize', onResize);
window.addEventListener('orientationchange', () => setTimeout(onResize, 60));
window.addEventListener('fullscreenchange', () => {
  setTimeout(onResize, 60);
  setTimeout(() => { banner.refresh().catch(() => {}); }, 350);
});
if (typeof window !== 'undefined' && window.visualViewport) {
  window.visualViewport.addEventListener('resize', onResize);
  window.visualViewport.addEventListener('scroll', onResize);
}
if (typeof ResizeObserver !== 'undefined') {
  // The game area follows the real iframe size, whatever the platform reserves for ads.
  const ro = new ResizeObserver(() => onResize());
  ro.observe(document.documentElement);
}
window.addEventListener('pointerdown', () => audio.unlock(), { passive: true });
window.addEventListener('keydown', () => audio.unlock());
document.addEventListener('contextmenu', (e) => e.preventDefault());
document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('dblclick', (e) => e.preventDefault(), { passive: false });

// Static back buttons.
$$('[data-back]').forEach((btn) => {
  btn.addEventListener('click', () => {
    audio.sfx.back();
    handleBack();
  });
});

// Pause overlay buttons.
if (els.pause.resume) els.pause.resume.addEventListener('click', handlePauseResume);
if (els.pause.restart) els.pause.restart.addEventListener('click', handlePauseRestart);
if (els.pause.settings) els.pause.settings.addEventListener('click', handlePauseSettings);
if (els.pause.menu) els.pause.menu.addEventListener('click', handlePauseMenu);

// ---------- boot ----------

async function boot() {
  // Apply the pre-SDK language (saved preference / browser) before the first paint of the
  // menu, so the localized title is correct even before the Yandex SDK answers.
  i18n.setLang(detectLanguage(save.settings.lang));
  i18n.applyStatic(document);

  const ysdk = await initSDK(6000);
  sdkReady = !!ysdk;
  if (sdkReady) {
    await initPlayer();
  }

  // The Yandex Games language wins over the browser language when the SDK is available.
  i18n.setLang(detectLanguage(save.settings.lang));
  i18n.applyStatic(document);

  applyAudioSettings();
  applyQuality();
  game.setSkin(save.cosmetics.selected);
  game.resize();

  platformEvents = initPlatformEvents({ onPause: handleAutoPause, onResume: handleAutoResume });

  loop.start();

  refreshMenu();
  settings.render(save);
  cosmetics.render(save);
  resetToScreen('menu');
  hud.setVisible(false);
  audio.setIntensity(0);

  // Game Ready: all modules are loaded, loading screen is hidden, menu is interactive.
  callLoadingReady();

  // Sticky banner: shown for the whole session, including gameplay. Never hidden by the game.
  setScreenShowListener((name) => {
    if (name !== 'loading') banner.refresh().catch(() => {});
  });
  banner.init()
    .then(() => banner.ensureShown('boot'))
    .catch(() => {});

  // Read-only QA bridge, enabled only with ?qa=1 (used by automated browser checks; not needed for players).
  if (typeof location !== 'undefined' && /[?&]qa=1/.test(location.search)) {
    window.__ND_QA__ = {
      game,
      ads,
      banner,
      audio,
      getSave: () => save,
      getLang: () => i18n.getLang(),
      getScreen: () => currentScreen(),
      getAudioState: () => audio.getDebugState(),
    };
  }

  if (sdkReady) {
    syncCloudOnBoot().catch(() => {});
  }
}

boot().catch((err) => {
  try {
    const lt = document.querySelector('#screen-loading .loading-text');
    if (lt) lt.textContent = i18n.t('loading.failed');
  } catch (e) { /* ignore */ }
  // Do not leave the player on an infinite loading screen: expose the menu anyway.
  try {
    resetToScreen('menu');
    refreshMenu();
  } catch (e) { /* ignore */ }
});
