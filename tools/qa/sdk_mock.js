// NEON DODGE — local mock of the Yandex Games SDK for automated browser QA only.
// This file is served in place of /sdk.js by tools/qa_server.js and is NEVER part of the release archive.
// It implements the same API surface the game uses and records every call in window.__mock.log.
(function () {
  const params = new URLSearchParams(location.search);
  const cfg = {
    lang: params.get('lang') || 'ru',
    auth: params.get('auth') === '1',
    authReject: params.get('authReject') === '1',
    adClose: params.get('adClose') || 'shown', // shown | hidden | error
    reward: params.get('reward') !== '0',
    lbError: params.get('lbError') || '',
    // Sticky banner mode (mirrors the Developer Console settings):
    //   api      — banner controlled through the SDK API (hidden until showBannerAdv)
    //   platform — banner shown by the platform itself (already showing at boot)
    //   off      — banner not connected (NOT_CONNECTED)
    //   reject   — showBannerAdv fails (no fill)
    //   noApi    — adv object without showBannerAdv
    banner: params.get('banner') || 'api',
  };
  const log = [];
  const listeners = {};
  const playerData = {};
  const cloud = params.get('cloud');
  if (cloud) {
    try { playerData['neon_dodge_save'] = decodeURIComponent(escape(atob(cloud))); } catch (e) { /* ignore */ }
  }

  function logPush(entry) { log.push({ t: Math.round(performance.now()), e: entry }); }

  const leaderboard = [
    { score: 9800, player: { uniqueID: 'u-1', publicName: 'NeonRider' } },
    { score: 7400, player: { uniqueID: 'u-2', publicName: 'VoidRunner' } },
    { score: 5100, player: { uniqueID: 'u-3', publicName: 'PixelFox' } },
    { score: 2600, player: { uniqueID: 'u-4', publicName: 'GlowKid' } },
  ];

  function sortedEntries() {
    return leaderboard.slice().sort((a, b) => b.score - a.score).map((e, i) => ({
      rank: i + 1,
      score: e.score,
      player: { uniqueID: e.player.uniqueID, publicName: e.player.publicName },
    }));
  }

  // The technical leaderboard name must be exactly neondodgescore (Yandex Games Console).
  const EXPECTED_LB = 'neondodgescore';
  function checkLbName(name) {
    if (name !== EXPECTED_LB) {
      logPush(`lb.WRONG_NAME:${name}`);
      return Promise.reject({ code: 'LEADERBOARD_NOT_FOUND' });
    }
    return null;
  }

  const player = {
    _auth: cfg.auth,
    _name: cfg.auth ? 'TestPlayer' : '',
    _uid: 'u-you',
    getMode() { return this._auth ? 'full' : 'lite'; },
    isAuthorized() { return this._auth; },
    getName() { return this._name; },
    getUniqueID() { return this._auth ? this._uid : ''; },
    getData(keys) {
      logPush('player.getData');
      const out = {};
      (keys || Object.keys(playerData)).forEach((k) => {
        if (playerData[k] !== undefined) out[k] = playerData[k];
      });
      return Promise.resolve(out);
    },
    setData(data) {
      Object.assign(playerData, data || {});
      logPush('player.setData');
      return Promise.resolve();
    },
    getStats() { return Promise.resolve({}); },
    setStats() { return Promise.resolve(); },
  };

  const leaderboards = {
    setScore(name, score) {
      logPush(`lb.setScore:${name}:${score}`);
      const bad = checkLbName(name);
      if (bad) return bad;
      if (!player._auth) return Promise.reject({ code: 'UNAUTHORIZED' });
      const existing = leaderboard.find((e) => e.player.uniqueID === player._uid);
      if (existing) existing.score = Math.max(existing.score, score);
      else leaderboard.push({ score, player: { uniqueID: player._uid, publicName: player._name || 'Player' } });
      return Promise.resolve();
    },
    getEntries(name, opts) {
      logPush(`lb.getEntries:${name}`);
      const bad = checkLbName(name);
      if (bad) return bad;
      if (cfg.lbError) return Promise.reject({ code: cfg.lbError });
      const all = sortedEntries();
      const entries = all.slice(0, (opts && opts.quantityTop) || 10);
      const mine = player._auth ? all.find((e) => e.player.uniqueID === player._uid) : null;
      if (mine && !entries.some((e) => e.player.uniqueID === mine.player.uniqueID)) entries.push(mine);
      return Promise.resolve({ entries, userRank: mine ? mine.rank : 0 });
    },
    getPlayerEntry(name) {
      logPush(`lb.getPlayerEntry:${name}`);
      const bad = checkLbName(name);
      if (bad) return bad;
      if (cfg.lbError) return Promise.reject({ code: cfg.lbError });
      const mine = sortedEntries().find((e) => e.player.uniqueID === player._uid);
      if (!mine) return Promise.reject({ code: 'LEADERBOARD_PLAYER_NOT_PRESENT' });
      return Promise.resolve(mine);
    },
  };

  const adv = {
    _banner: false,
    showFullscreenAdv({ callbacks }) {
      logPush('adv.interstitial');
      setTimeout(() => {
        try { callbacks.onOpen && callbacks.onOpen(); } catch (e) { /* ignore */ }
        setTimeout(() => {
          try {
            if (cfg.adClose === 'error') { callbacks.onError && callbacks.onError({ code: 'mock_error' }); return; }
            callbacks.onClose && callbacks.onClose(cfg.adClose !== 'hidden');
          } catch (e) { /* ignore */ }
        }, 180);
      }, 30);
    },
    showRewardedVideo({ callbacks }) {
      logPush('adv.rewarded');
      setTimeout(() => {
        try { callbacks.onOpen && callbacks.onOpen(); } catch (e) { /* ignore */ }
        setTimeout(() => {
          try {
            if (cfg.adClose === 'error') { callbacks.onError && callbacks.onError({ code: 'mock_error' }); return; }
            const shown = cfg.adClose !== 'hidden';
            if (shown && cfg.reward) callbacks.onRewarded && callbacks.onRewarded();
            callbacks.onClose && callbacks.onClose(shown);
          } catch (e) { /* ignore */ }
        }, 180);
      }, 30);
    },
    showBannerAdv() {
      adv._showCalls++;
      logPush('adv.showBanner');
      if (cfg.banner === 'off') return Promise.reject({ code: 'NOT_CONNECTED' });
      if (cfg.banner === 'reject') return Promise.reject({ code: 'NO_FILL' });
      if (cfg.banner === 'platform') return Promise.resolve({ stickyAdvIsShowing: true });
      adv._banner = true;
      return Promise.resolve({ stickyAdvIsShowing: true });
    },
    hideBannerAdv() {
      adv._hideCalls++;
      logPush('adv.hideBanner');
      adv._banner = false;
      return Promise.resolve();
    },
    getBannerAdvStatus() {
      adv._statusCalls++;
      logPush('adv.bannerStatus');
      if (cfg.banner === 'off') return Promise.reject({ code: 'NOT_CONNECTED' });
      if (cfg.banner === 'platform') return Promise.resolve({ stickyAdvIsShowing: true });
      return Promise.resolve({ stickyAdvIsShowing: adv._banner });
    },
  };
  adv._banner = cfg.banner === 'platform';
  adv._showCalls = 0;
  adv._hideCalls = 0;
  adv._statusCalls = 0;
  if (cfg.banner === 'noApi') delete adv.showBannerAdv;

  const ysdk = {
    environment: { i18n: { lang: cfg.lang }, app: { id: 123456 } },
    features: {
      LoadingAPI: { ready() { logPush('loading.ready'); } },
      GameplayAPI: {
        start() { logPush('gameplay.start'); },
        stop() { logPush('gameplay.stop'); },
      },
    },
    adv,
    leaderboards,
    getPlayer() { logPush('getPlayer'); return Promise.resolve(player); },
    isAvailableMethod() { return Promise.resolve(true); },
    auth: {
      openAuthDialog() {
        logPush('auth.open');
        if (cfg.authReject) return Promise.reject(new Error('user cancelled'));
        player._auth = true;
        player._name = 'TestPlayer';
        logPush('auth.ok');
        return Promise.resolve();
      },
    },
    on(ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn); },
    off(ev, fn) {
      const arr = listeners[ev] || [];
      const i = arr.indexOf(fn);
      if (i >= 0) arr.splice(i, 1);
    },
  };

  window.YaGames = {
    init() { logPush('init'); return Promise.resolve(ysdk); },
  };

  window.__mock = {
    log,
    cfg,
    player,
    leaderboard,
    playerData,
    adv,
    setConfig(patch) { Object.assign(cfg, patch); },
    emit(ev, data) { (listeners[ev] || []).slice().forEach((fn) => { try { fn(data); } catch (e) { /* ignore */ } }); },
    logText() { return log.map((l) => l.e).join('|'); },
    count(prefix) { return log.filter((l) => l.e.startsWith(prefix)).length; },
    setCloud(obj) { playerData['neon_dodge_save'] = JSON.stringify(obj); },
    resetLog() { log.length = 0; },
  };
})();
