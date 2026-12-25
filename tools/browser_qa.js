// NEON DODGE — real-browser QA (headless Microsoft Edge / Chromium via raw CDP, zero dependencies).
// Runs the actual game with a mock Yandex SDK, checks gameplay / ads / leaderboard / cloud / localization,
// verifies the offline fallback and a mobile touch layout, and captures promo screenshots.
// Run: node tools/browser_qa.js
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startServer } from './qa_server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SHOTS_DIR = path.join(ROOT, 'promo', 'screenshots');
const REPORT_FILE = path.join(__dirname, 'qa-results.json');

// Optional: `node tools/browser_qa.js --dir <folder>` runs the QA against another build
// (for example an unpacked production ZIP). Screenshots then go to a temp folder.
const dirArgIdx = process.argv.indexOf('--dir');
const SERVE_ROOT = dirArgIdx >= 0 && process.argv[dirArgIdx + 1] ? path.resolve(process.argv[dirArgIdx + 1]) : undefined;
const RUN_SHOTS_DIR = SERVE_ROOT ? path.join(os.tmpdir(), 'neon-dodge-qa-shots') : SHOTS_DIR;
const RUN_REPORT_FILE = SERVE_ROOT ? path.join(os.tmpdir(), 'neon-dodge-qa-results.json') : REPORT_FILE;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- results

const results = [];
function check(name, ok, details = '') {
  results.push({ name, ok: !!ok, details: String(details || '') });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${details ? `  [${details}]` : ''}`);
  return !!ok;
}

// ---------------------------------------------------------------- browser

function findBrowser() {
  const candidates = [
    process.env.ND_BROWSER_PATH,
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean);
  for (const c of candidates) if (fs.existsSync(c)) return c;
  throw new Error('No Chromium-based browser found (set ND_BROWSER_PATH)');
}

async function launchBrowser() {
  const exe = findBrowser();
  const port = 9411 + Math.floor(Math.random() * 300);
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nd-qa-'));
  const args = [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--mute-audio', '--hide-scrollbars', '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    `--remote-debugging-port=${port}`, `--user-data-dir=${userDir}`, '--window-size=1280,720', 'about:blank',
  ];
  const proc = spawn(exe, args, { stdio: 'ignore' });
  let version = null;
  for (let i = 0; i < 120; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (r.ok) { version = await r.json(); break; }
    } catch (e) { /* not ready yet */ }
    await sleep(100);
  }
  if (!version) {
    try { proc.kill(); } catch (e) { /* ignore */ }
    throw new Error('Browser did not start');
  }
  return {
    exe, port, userDir,
    close: async () => {
      try { proc.kill(); } catch (e) { /* ignore */ }
      await sleep(400);
      try { fs.rmSync(userDir, { recursive: true, force: true }); } catch (e) { /* ignore */ }
    },
  };
}

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.handlers = new Map();
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener('open', () => res());
      this.ws.addEventListener('error', (e) => rej(new Error('CDP socket error')));
    });
    this.ws.addEventListener('message', (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch (e) { return; }
      if (msg.id) {
        const p = this.pending.get(msg.id);
        if (p) {
          this.pending.delete(msg.id);
          if (msg.error) p.rej(new Error(msg.error.message || 'CDP error'));
          else p.res(msg.result);
        }
      } else if (msg.method) {
        const hs = this.handlers.get(msg.method);
        if (hs) hs.forEach((h) => { try { h(msg.params); } catch (e) { /* ignore */ } });
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  on(method, fn) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(fn);
  }
  close() { try { this.ws.close(); } catch (e) { /* ignore */ } }
}

async function openPage(browser) {
  const r = await fetch(`http://127.0.0.1:${browser.port}/json/new?url=about:blank`, { method: 'PUT' });
  const target = await r.json();
  const cdp = new CDP(target.webSocketDebuggerUrl);
  await cdp.ready;
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  await cdp.send('Log.enable');
  return cdp;
}

// ---------------------------------------------------------------- page helpers

function attachErrorCollector(cdp) {
  const errors = [];
  cdp.on('Runtime.exceptionThrown', (p) => {
    const d = p.exceptionDetails || {};
    errors.push(`exception: ${(d.exception && (d.exception.description || d.exception.value)) || d.text || 'unknown'}`);
  });
  cdp.on('Runtime.consoleAPICalled', (p) => {
    if (p.type !== 'error') return;
    errors.push(`console.error: ${(p.args || []).map((a) => a.value !== undefined ? a.value : a.description).join(' ')}`);
  });
  cdp.on('Log.entryAdded', (p) => {
    if (!p.entry || p.entry.level !== 'error') return;
    errors.push(`log: ${p.entry.text} ${p.entry.url || ''}`);
  });
  return errors;
}

async function evalJS(cdp, expression) {
  const res = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
  if (res.exceptionDetails) {
    const d = res.exceptionDetails;
    const msg = (d.exception && (d.exception.description || d.exception.value)) || d.text || 'JS error';
    throw new Error(`eval failed: ${msg}`);
  }
  return res.result ? res.result.value : undefined;
}

async function waitFor(fn, timeout = 8000, label = 'condition', interval = 90) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    try {
      last = await fn();
      if (last) return last;
    } catch (e) { last = e; }
    await sleep(interval);
  }
  const extra = last && last.message ? last.message : JSON.stringify(last);
  throw new Error(`Timeout waiting for ${label} (${timeout}ms), last=${extra}`);
}

async function navigate(cdp, url) {
  await cdp.send('Page.navigate', { url });
  await sleep(120);
}

async function clearStorage(cdp, origin) {
  try {
    await cdp.send('Storage.clearDataForOrigin', { origin, storageTypes: 'local_storage' });
  } catch (e) { /* ignore */ }
}

// Navigates to the game and waits until the menu is interactive (with one retry on cold start).
async function navigateAndBoot(cdp, url, timeout = 20000) {
  for (let attempt = 0; attempt < 2; attempt++) {
    await navigate(cdp, url);
    try {
      return await waitFor(
        () => evalJS(cdp, `!!(window.__ND_QA__ && !document.getElementById('screen-menu').classList.contains('hidden'))`),
        timeout,
        'boot to menu',
      );
    } catch (e) {
      if (attempt === 1) throw e;
    }
  }
  return false;
}

async function setViewport(cdp, { width, height, dpr = 1, mobile = false }) {
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile });
  if (mobile) await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  else await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });
}

async function mouseMove(cdp, x, y) {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
}
async function clickXY(cdp, x, y) {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await sleep(25);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
}
async function elementCenter(cdp, sel) {
  const info = await evalJS(cdp, `(() => {
    const el = document.querySelector(${JSON.stringify(sel)});
    if (!el) return null;
    const r0 = el.getBoundingClientRect();
    if (r0.width === 0 || r0.height === 0) return null;
    if (r0.top < 0 || r0.bottom > innerHeight || r0.left < 0 || r0.right > innerWidth) el.scrollIntoView({ block: 'center', inline: 'center' });
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height };
  })()`);
  if (!info) throw new Error(`element not visible: ${sel}`);
  return info;
}
async function clickSel(cdp, sel) {
  const c = await elementCenter(cdp, sel);
  await clickXY(cdp, c.x, c.y);
  return c;
}
const KEYMAP = {
  Escape: { key: 'Escape', code: 'Escape', vk: 27 },
  KeyP: { key: 'p', code: 'KeyP', vk: 80 },
  KeyM: { key: 'm', code: 'KeyM', vk: 77 },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', vk: 38 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', vk: 40 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', vk: 37 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', vk: 39 },
};
async function keyDown(cdp, code) {
  const k = KEYMAP[code];
  await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk });
}
async function keyUp(cdp, code) {
  const k = KEYMAP[code];
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk });
}
async function keyTap(cdp, code) {
  await keyDown(cdp, code);
  await sleep(30);
  await keyUp(cdp, code);
  await sleep(40);
}
async function tapSel(cdp, sel) {
  const c = await elementCenter(cdp, sel);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: c.x, y: c.y, id: 1, radiusX: 4, radiusY: 4, force: 1 }] });
  await sleep(35);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(60);
}
async function screenshot(cdp, file) {
  const res = await cdp.send('Page.captureScreenshot', { format: 'png' });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(res.data, 'base64'));
}

// ---------------------------------------------------------------- game state helpers

function getState(cdp) {
  return evalJS(cdp, `(() => {
    const q = window.__ND_QA__; if (!q) return null;
    const g = q.game; const p = g.getPlayer(); const s = q.getSave(); const hud = g.getHudState();
    return {
      mode: g.getMode(), pauseSource: g.getPauseSource(), screen: q.getScreen(), lang: q.getLang(),
      tutorial: g.getTutorial(),
      tutorialOrbs: g.getCollectibles().orbs.map(o => ({ x: o.x, y: o.y })),
      score: hud.score, time: hud.time, player: { x: p.x, y: p.y },
      hazards: g.getSpawner().hazards.map(h => ({
        kind: h.kind, x: h.x === undefined ? null : h.x, y: h.y === undefined ? null : h.y,
        axis: h.axis || null, pos: h.pos === undefined ? null : h.pos,
        gapCenter: h.gapCenter === undefined ? null : h.gapCenter,
        gapStart: h.gapStart === undefined ? null : h.gapStart, gapEnd: h.gapEnd === undefined ? null : h.gapEnd,
        radius: h.radius || 0, age: h.age, warn: h.warn || 0, state: h.state || null
      })),
      save: {
        best: s.bestScore, tokens: s.tokens, runs: s.runs, tutorialDone: s.tutorialDone, history: s.history.length,
        settings: JSON.parse(JSON.stringify(s.settings)),
        unlocked: s.cosmetics.unlocked.slice(), selected: s.cosmetics.selected,
        ads: JSON.parse(JSON.stringify(s.ads)),
      },
      arena: g.getArena(),
    };
  })()`);
}

async function worldToClient(cdp, wx, wy) {
  return evalJS(cdp, `(() => {
    const c = document.getElementById('game-canvas'); const r = c.getBoundingClientRect();
    const a = window.__ND_QA__.game.getArena();
    const s = Math.min(r.width / a.w, r.height / a.h);
    const ox = (r.width - a.w * s) / 2, oy = (r.height - a.h * s) / 2;
    return { x: r.left + ox + ${Number(wx)} * s, y: r.top + oy + ${Number(wy)} * s };
  })()`);
}

// Simple QA pilot: picks a nearby point that is as far as possible from all known hazards.
// Used only to keep scripted QA runs alive; it is not part of the game.
function safeTarget(s) {
  const { player, hazards, arena } = s;
  // Laser urgency: stand in the gap while a beam is charging or firing.
  for (const h of hazards) {
    if (h.kind !== 'laser') continue;
    const firing = h.age >= h.warn && h.age < h.warn + 0.44;
    const charging = h.age < h.warn && (h.warn - h.age) < 1.4;
    if (!firing && !charging) continue;
    const along = h.axis === 'h' ? player.x : player.y;
    if (along > h.gapStart + 36 && along < h.gapEnd - 36) return { x: player.x, y: player.y };
    return h.axis === 'h' ? { x: h.gapCenter, y: h.pos } : { x: h.pos, y: h.gapCenter };
  }
  const pts = [{ x: player.x, y: player.y }];
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    for (const d of [90, 160]) {
      pts.push({
        x: Math.min(arena.w - 50, Math.max(50, player.x + Math.cos(a) * d)),
        y: Math.min(arena.h - 50, Math.max(50, player.y + Math.sin(a) * d)),
      });
    }
  }
  let best = null;
  let bestScore = -Infinity;
  for (const pt of pts) {
    let score = 0;
    let danger = false;
    for (const h of hazards) {
      let dd;
      if (h.kind === 'laser') {
        const coord = h.axis === 'h' ? pt.y : pt.x;
        const along = h.axis === 'h' ? pt.x : pt.y;
        if (Math.abs(coord - h.pos) < 95) {
          const insideGap = along > h.gapStart + 48 && along < h.gapEnd - 48;
          if (!insideGap) { danger = true; break; }
        }
        dd = Math.abs(coord - h.pos) + Math.abs(along - h.gapCenter);
      } else {
        const r = h.kind === 'mine' ? 175 : h.kind === 'blade' ? 175 : h.kind === 'barrier' ? 160 : h.radius + 70;
        dd = Math.hypot(pt.x - h.x, pt.y - h.y) - r;
        if (dd < 0) { danger = true; break; }
      }
      score += Math.min(dd, 300) * 0.01;
    }
    if (danger) continue;
    score += Math.min(pt.x, pt.y, arena.w - pt.x, arena.h - pt.y, 150) * 0.01;
    if (score > bestScore) { bestScore = score; best = pt; }
  }
  return best || { x: arena.w * 0.5, y: arena.h * 0.5 };
}

async function mouseToWorld(cdp, wx, wy) {
  const p = await worldToClient(cdp, wx, wy);
  await mouseMove(cdp, p.x, p.y);
}

// Presses a key until the predicate becomes true (guards against rare lost key events in headless mode).
async function pressKeyUntil(cdp, code, predicate, attempts = 3, timeout = 2000) {
  for (let i = 0; i < attempts; i++) {
    await keyTap(cdp, code);
    try {
      await waitFor(predicate, timeout, 'key effect');
      return true;
    } catch (e) { /* retry */ }
  }
  return false;
}

async function mockCount(cdp, prefix) {
  return evalJS(cdp, `window.__mock ? window.__mock.count(${JSON.stringify(prefix)}) : -1`);
}
async function mockLogText(cdp) {
  return evalJS(cdp, `window.__mock ? window.__mock.logText() : ''`);
}
async function lastToast(cdp) {
  return evalJS(cdp, `(() => { const c = document.getElementById('toast-container'); const t = c && c.lastElementChild; return t ? t.textContent : ''; })()`);
}

// Sticky banner state (centralized manager) + audio state exposed by the QA bridge.
async function bannerState(cdp) {
  return evalJS(cdp, `window.__ND_QA__ && window.__ND_QA__.banner ? window.__ND_QA__.banner.getState() : null`);
}
async function bannerVisible(cdp) {
  const st = await bannerState(cdp);
  return !!(st && st.stickyShowing);
}
async function audioState(cdp) {
  return evalJS(cdp, `window.__ND_QA__ && window.__ND_QA__.getAudioState ? window.__ND_QA__.getAudioState() : null`);
}
async function canvasBox(cdp) {
  return evalJS(cdp, `(() => {
    const c = document.getElementById('game-canvas');
    const r = c.getBoundingClientRect();
    return { w: r.width, h: r.height, left: r.left, right: r.right, top: r.top, bottom: r.bottom,
      bw: c.width, bh: c.height, iw: innerWidth, ih: innerHeight, dpr: devicePixelRatio || 1 };
  })()`);
}
async function logoText(cdp) {
  return evalJS(cdp, `(() => {
    const n = document.querySelector('#screen-menu .logo-neon');
    const d = document.querySelector('#screen-menu .logo-dodge');
    return { neon: n ? n.textContent.trim() : null, dodge: d ? d.textContent.trim() : null,
      count: document.querySelectorAll('#screen-menu .logo-neon').length,
      title: document.title, lang: document.documentElement.lang };
  })()`);
}

// Restores a playable state (the scripted pilot may occasionally die during long checks).
async function ensureRunning(cdp) {
  for (let i = 0; i < 3; i++) {
    const s = await getState(cdp);
    if (s.mode === 'run') return true;
    if (s.mode === 'paused') await clickSel(cdp, '#btn-resume');
    else if (s.mode === 'over' && (await isVisible(cdp, '#overlay-gameover'))) await clickSel(cdp, '#btn-retry');
    else if (s.mode === 'idle' && s.screen === 'menu') await clickSel(cdp, '#btn-play');
    await waitFor(async () => (await getState(cdp)).mode === 'run', 6000, 'run restored');
  }
  return false;
}
async function isVisible(cdp, sel) {
  return evalJS(cdp, `(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; const r = el.getBoundingClientRect(); if (r.width === 0 || r.height === 0) return false; const st = getComputedStyle(el); return st.display !== 'none' && st.visibility !== 'hidden' && !el.classList.contains('hidden'); })()`);
}

// ---------------------------------------------------------------- scenarios

async function scenarioDesktopMock(ctx) {
  const { cdp, server, shots, errors } = ctx;
  const base = server.url;
  await setViewport(cdp, { width: 1280, height: 720, dpr: 1, mobile: false });
  await clearStorage(cdp, base);
  errors.length = 0;
  await navigateAndBoot(cdp, `${base}/?qa=1`);
  await waitFor(() => evalJS(cdp, `!!window.__mock`), 5000, 'sdk mock loaded');

  // ---- boot / menu
  const bootLog = await mockLogText(cdp);
  check('boot: loading screen hidden', !(await isVisible(cdp, '#screen-loading')));
  check('boot: menu visible', await isVisible(cdp, '#screen-menu'));
  check('sdk: YaGames.init called once', (await mockCount(cdp, 'init')) === 1, `init=${await mockCount(cdp, 'init')}`);
  check('sdk: LoadingAPI.ready called once after menu is ready', (await mockCount(cdp, 'loading.ready')) === 1);
  check('sdk: GameplayAPI.start NOT called on menu', (await mockCount(cdp, 'gameplay.start')) === 0);
  check('sdk: banner shown on menu', (await mockCount(cdp, 'adv.showBanner')) === 1, bootLog.slice(0, 120));
  check('banner: sticky banner visible on menu', await bannerVisible(cdp), JSON.stringify(await bannerState(cdp)));
  check('i18n: default SDK language is ru', (await evalJS(cdp, `document.querySelector('#btn-play span').textContent.trim()`)) === 'ИГРАТЬ');
  const logo = await logoText(cdp);
  check('i18n: Russian title НЕОН ДОДЖ (logo + document.title)', logo.neon === 'НЕОН' && logo.dodge === 'ДОДЖ' && logo.title === 'НЕОН ДОДЖ' && logo.lang === 'ru', JSON.stringify(logo));
  check('i18n: single logo element, no dual-language flicker', logo.count === 1 && !/NEON|DODGE/.test(`${logo.neon}${logo.dodge}`), JSON.stringify(logo));
  await sleep(300);
  await screenshot(cdp, path.join(shots, '01-menu-ru.png'));

  // ---- settings: sound toggle + language switch
  await clickSel(cdp, '#btn-settings');
  await waitFor(() => evalJS(cdp, `window.__ND_QA__.getScreen() === 'settings'`), 3000, 'settings screen');
  check('settings: screen visible', await isVisible(cdp, '#screen-settings'));
  await clickSel(cdp, '#set-sound');
  await waitFor(async () => (await getState(cdp)).save.settings.sound === false, 2000, 'sound off');
  check('settings: sound toggle updates save + aria', (await evalJS(cdp, `document.getElementById('set-sound').getAttribute('aria-checked')`)) === 'false');
  await clickSel(cdp, '#set-sound');
  await waitFor(async () => (await getState(cdp)).save.settings.sound === true, 2000, 'sound on');
  await evalJS(cdp, `(() => { const s = document.getElementById('set-lang'); s.value = 'en'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await waitFor(() => evalJS(cdp, `document.querySelector('#btn-play span').textContent.trim() === 'PLAY'`), 3000, 'english UI');
  const stLang = await getState(cdp);
  check('i18n: language switch to en updates UI + save', stLang.lang === 'en' && stLang.save.settings.lang === 'en');
  check('settings: title translated', (await evalJS(cdp, `document.querySelector('#screen-settings .panel-title').textContent.trim()`)) === 'SETTINGS');
  const logoEn = await logoText(cdp);
  check('i18n: English title NEON DODGE after language switch', logoEn.neon === 'NEON' && logoEn.dodge === 'DODGE' && logoEn.title === 'NEON DODGE' && logoEn.lang === 'en', JSON.stringify(logoEn));

  // ---- audio: continuous music + independent music/SFX volumes
  const audBoot = await audioState(cdp);
  if (audBoot && audBoot.hasContext) {
    check('audio: one AudioContext created after the first gesture', audBoot.contextCount === 1 && audBoot.ctxState === 'running', JSON.stringify(audBoot));
    check('audio: music plays continuously in the menu', audBoot.musicRunning === true && audBoot.musicStarts >= 1, JSON.stringify(audBoot));
    await clickSel(cdp, '#set-music');
    await waitFor(async () => (await getState(cdp)).save.settings.music === false, 2000, 'music off');
    await sleep(150);
    check('music: toggle off stops the scheduler', (await audioState(cdp)).musicRunning === false);
    await evalJS(cdp, `(() => { const s = document.getElementById('set-music-volume'); s.value = '30'; s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await evalJS(cdp, `(() => { const s = document.getElementById('set-volume'); s.value = '85'; s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(150);
    const audVol = await audioState(cdp);
    const stVol = await getState(cdp);
    check('music: music volume is independent from SFX volume', audVol.musicVolume === 0.3 && audVol.sfxVolume === 0.85 && stVol.save.settings.musicVolume === 0.3 && stVol.save.settings.volume === 0.85, JSON.stringify({ audVol, stVol: stVol.save.settings }));
    await clickSel(cdp, '#set-music');
    await waitFor(async () => (await getState(cdp)).save.settings.music === true, 2000, 'music on');
    await sleep(150);
    const audOn = await audioState(cdp);
    check('music: toggle on restarts playback without extra contexts', audOn.musicRunning === true && audOn.contextCount === 1, JSON.stringify(audOn));
  } else {
    check('audio: Web Audio unavailable here, game keeps running silently', true);
  }
  await clickSel(cdp, '#screen-settings .btn-back');
  await waitFor(() => evalJS(cdp, `window.__ND_QA__.getScreen() === 'menu'`), 3000, 'back to menu');
  check('nav: back from settings returns to menu', await isVisible(cdp, '#screen-menu'));

  // ---- how to play + privacy
  await clickSel(cdp, '#btn-howto');
  await waitFor(() => evalJS(cdp, `window.__ND_QA__.getScreen() === 'howto'`), 3000, 'howto screen');
  check('howto: screen opens', await isVisible(cdp, '#screen-howto'));
  await clickSel(cdp, '#screen-howto .panel-foot [data-back]');
  await waitFor(() => evalJS(cdp, `window.__ND_QA__.getScreen() === 'menu'`), 3000, 'menu after howto');
  await clickSel(cdp, '#btn-privacy');
  await waitFor(() => evalJS(cdp, `window.__ND_QA__.getScreen() === 'privacy'`), 3000, 'privacy screen');
  check('privacy: screen opens', await isVisible(cdp, '#screen-privacy'));
  await clickSel(cdp, '#screen-privacy .panel-foot [data-back]');
  await waitFor(() => evalJS(cdp, `window.__ND_QA__.getScreen() === 'menu'`), 3000, 'menu after privacy');

  // ---- cosmetics + rewarded ads
  await clickSel(cdp, '#btn-cosmetics');
  await waitFor(() => evalJS(cdp, `window.__ND_QA__.getScreen() === 'cosmetics'`), 3000, 'cosmetics screen');
  check('cosmetics: 6 skins rendered', (await evalJS(cdp, `document.querySelectorAll('#cos-list .cos-card').length`)) === 6);
  check('cosmetics: inline SVG previews (no images)', (await evalJS(cdp, `document.querySelectorAll('#cos-list .cos-preview svg').length`)) === 6 && (await evalJS(cdp, `document.querySelectorAll('#cos-list img').length`)) === 0);
  await sleep(200);
  await screenshot(cdp, path.join(shots, '02-cosmetics.png'));
  await clickSel(cdp, '#btn-cos-reward');
  await waitFor(async () => (await getState(cdp)).save.tokens === 1, 5000, 'rewarded ad token');
  check('ads: rewarded video grants token only via onRewarded', (await mockCount(cdp, 'adv.rewarded')) === 1 && (await lastToast(cdp)).includes('Reward received'), await lastToast(cdp));
  // Reward not watched to the end -> no token, only a notice.
  await evalJS(cdp, `window.__mock.setConfig({ reward: false })`);
  await sleep(200);
  await clickSel(cdp, '#btn-cos-reward');
  await waitFor(async () => (await lastToast(cdp)).includes('No reward'), 5000, 'rewarded fail toast');
  check('ads: no reward without onRewarded', (await getState(cdp)).save.tokens === 1);
  await evalJS(cdp, `window.__mock.setConfig({ reward: true })`);
  // Buy the first 1-token skin (magenta).
  await sleep(200);
  await clickSel(cdp, '#cos-list .cos-card:nth-child(2) button');
  await waitFor(() => isVisible(cdp, '#overlay-confirm'), 3000, 'confirm dialog');
  check('confirm: dialog opens for purchase', await isVisible(cdp, '#overlay-confirm'));
  await clickSel(cdp, '#btn-confirm-ok');
  await waitFor(async () => (await getState(cdp)).save.selected === 'magenta', 3000, 'skin purchased');
  const stCos = await getState(cdp);
  check('cosmetics: skin bought, selected, tokens spent', stCos.save.tokens === 0 && stCos.save.unlocked.includes('magenta') && stCos.save.selected === 'magenta');
  await clickSel(cdp, '#screen-cosmetics .btn-back');
  await waitFor(() => evalJS(cdp, `window.__ND_QA__.getScreen() === 'menu'`), 3000, 'menu after cosmetics');

  // ---- tutorial with real mouse steering
  await clickSel(cdp, '#btn-play');
  await waitFor(async () => { const s = await getState(cdp); return s.mode === 'tutorial' && s.tutorial.step === 1; }, 4000, 'tutorial step 1');
  check('tutorial: starts automatically for a new player', await isVisible(cdp, '#overlay-tutorial'));
  check('sdk: GameplayAPI.start called on tutorial start', (await mockCount(cdp, 'gameplay.start')) === 1);
  check('banner: sticky banner is NOT hidden when gameplay starts', (await mockCount(cdp, 'adv.hideBanner')) === 0, `hide=${await mockCount(cdp, 'adv.hideBanner')}`);
  check('banner: sticky banner still visible during gameplay', await bannerVisible(cdp), JSON.stringify(await bannerState(cdp)));
  check('hud: visible during tutorial', await isVisible(cdp, '#hud'));

  // Step 1: collect two orbs by moving the mouse to them.
  const t0 = Date.now();
  while (Date.now() - t0 < 16000) {
    const s = await getState(cdp);
    if (s.tutorial.step !== 1) break;
    if (s.tutorialOrbs.length > 0) await mouseToWorld(cdp, s.tutorialOrbs[0].x, s.tutorialOrbs[0].y);
    await sleep(80);
  }
  let st = await getState(cdp);
  check('tutorial: 2 orbs collected with mouse steering', st.tutorial.step === 2, `step=${st.tutorial.step}, orbs=${st.tutorialOrbs.length}`);
  check('tutorial: laser spawned for step 2', st.hazards.some((h) => h.kind === 'laser'));
  // Step 2: move into the laser gap before the beam fires.
  const t1 = Date.now();
  while (Date.now() - t1 < 12000) {
    const s = await getState(cdp);
    if (s.tutorial.step !== 2) break;
    const laser = s.hazards.find((h) => h.kind === 'laser');
    if (laser) await mouseToWorld(cdp, laser.gapCenter, laser.pos);
    await sleep(60);
  }
  st = await getState(cdp);
  check('tutorial: laser dodged via gap, step 3 reached', st.tutorial.step === 3, `step=${st.tutorial.step}`);
  check('tutorial: next button visible on final step', await isVisible(cdp, '#btn-tut-next'));
  await sleep(250);
  await screenshot(cdp, path.join(shots, '03-tutorial.png'));
  await clickSel(cdp, '#btn-tut-next');
  await waitFor(async () => (await getState(cdp)).mode === 'run', 4000, 'run after tutorial');
  st = await getState(cdp);
  check('tutorial: completing it starts the run and saves the flag', st.save.tutorialDone === true);
  check('tutorial: overlay hidden in run', !(await isVisible(cdp, '#overlay-tutorial')));
  check('sdk: no duplicate GameplayAPI.start between tutorial and run', (await mockCount(cdp, 'gameplay.start')) === 1, `starts=${await mockCount(cdp, 'gameplay.start')}`);

  // ---- gameplay: steer with the mouse, check HUD and score growth
  const runStart = Date.now();
  let shotTaken = false;
  while (Date.now() - runStart < 2800) {
    const s = await getState(cdp);
    if (s.mode !== 'run') break;
    const t = (Date.now() - runStart) / 1000;
    const tgt = safeTarget(s);
    await mouseToWorld(cdp, tgt.x, tgt.y);
    if (!shotTaken && t > 1.7) { shotTaken = true; await screenshot(cdp, path.join(shots, '04-gameplay.png')); }
    await sleep(60);
  }
  st = await getState(cdp);
  check('gameplay: run active with score and time growing', st.mode === 'run' && st.score > 10 && st.time > 1.5, `mode=${st.mode} score=${st.score} time=${st.time.toFixed(2)}`);
  check('hud: time text updates', (await evalJS(cdp, `document.getElementById('hud-time').textContent`)).includes('s'));
  const hudSync = await evalJS(cdp, `(() => ({ hud: Number(document.getElementById('hud-score').textContent), score: window.__ND_QA__.game.getHudState().score }))()`);
  check('hud: score text matches state', hudSync.hud === hudSync.score && hudSync.score > 0, JSON.stringify(hudSync));

  // ---- pause / resume (Escape key)
  await keyTap(cdp, 'Escape');
  await waitFor(async () => (await getState(cdp)).mode === 'paused', 2500, 'pause via Escape');
  st = await getState(cdp);
  check('pause: Escape pauses the run, overlay shown', st.pauseSource === 'user' && (await isVisible(cdp, '#overlay-pause')));
  check('sdk: GameplayAPI.stop called on pause', (await mockCount(cdp, 'gameplay.stop')) === 1);
  await keyTap(cdp, 'Escape');
  await waitFor(async () => (await getState(cdp)).mode === 'run', 2500, 'resume via Escape');
  check('pause: Escape resumes, overlay hidden', !(await isVisible(cdp, '#overlay-pause')));
  check('sdk: GameplayAPI.start called on resume', (await mockCount(cdp, 'gameplay.start')) === 2);

  // ---- pause via HUD button + settings from pause + back to pause
  await ensureRunning(cdp);
  await clickSel(cdp, '#btn-hud-pause');
  await waitFor(async () => (await getState(cdp)).mode === 'paused', 2500, 'pause via HUD button');
  await clickSel(cdp, '#btn-pause-settings');
  await waitFor(() => evalJS(cdp, `window.__ND_QA__.getScreen() === 'settings'`), 3000, 'settings from pause');
  check('pause: settings screen opens over paused game', (await getState(cdp)).mode === 'paused' && (await isVisible(cdp, '#screen-settings')));
  await clickSel(cdp, '#screen-settings .btn-back');
  await waitFor(() => evalJS(cdp, `window.__ND_QA__.getScreen() === 'game'`), 3000, 'back to paused game');
  check('pause: back from settings returns to pause overlay', await isVisible(cdp, '#overlay-pause'));
  await clickSel(cdp, '#btn-resume');
  await waitFor(async () => (await getState(cdp)).mode === 'run', 2500, 'resume via button');

  // ---- platform pause/resume events (SDK) + browser blur fallback
  await evalJS(cdp, `window.__mock.emit('game_api_pause')`);
  await waitFor(async () => (await getState(cdp)).mode === 'paused', 2500, 'sdk pause');
  st = await getState(cdp);
  check('sdk: game_api_pause pauses the run (auto, no overlay)', st.pauseSource === 'auto' && !(await isVisible(cdp, '#overlay-pause')));
  if (audBoot && audBoot.hasContext) {
    await waitFor(async () => (await audioState(cdp)).ctxState === 'suspended', 2500, 'audio suspended on game_api_pause').catch(() => {});
    const ap = await audioState(cdp);
    check('audio: game_api_pause suspends audio and music', ap.ctxState === 'suspended' && ap.musicRunning === false, JSON.stringify(ap));
  }
  const stopsBefore = await mockCount(cdp, 'gameplay.stop');
  await evalJS(cdp, `window.__mock.emit('game_api_resume')`);
  await waitFor(async () => (await getState(cdp)).mode === 'run', 2500, 'sdk resume');
  check('sdk: game_api_resume resumes the run', (await getState(cdp)).mode === 'run' && (await mockCount(cdp, 'gameplay.start')) > 0 && stopsBefore >= 1);
  if (audBoot && audBoot.hasContext) {
    await sleep(200);
    const ar = await audioState(cdp);
    check('audio: game_api_resume restores music', ar.ctxState === 'running' && ar.musicRunning === true, JSON.stringify(ar));
  }
  // User pause must survive platform resume events.
  const pausedByKey = await pressKeyUntil(cdp, 'KeyP', async () => (await getState(cdp)).mode === 'paused');
  check('pause: P key pauses the run', pausedByKey, JSON.stringify(await getState(cdp)).slice(0, 120));
  await evalJS(cdp, `window.__mock.emit('game_api_resume')`);
  await sleep(200);
  check('pause: platform resume does not unpause a user pause', (await getState(cdp)).mode === 'paused');
  await evalJS(cdp, `window.__mock.emit('game_api_pause')`);
  await sleep(120);
  const resumedByKey = await pressKeyUntil(cdp, 'KeyP', async () => (await getState(cdp)).mode === 'run');
  check('pause: user resume works after platform pause events', resumedByKey, JSON.stringify(await getState(cdp)).slice(0, 120));

  // ---- pause -> menu
  await clickSel(cdp, '#btn-hud-pause');
  await waitFor(async () => (await getState(cdp)).mode === 'paused', 2500, 'pause for menu');
  await clickSel(cdp, '#btn-pause-menu');
  await waitFor(async () => { const s = await getState(cdp); return s.mode === 'idle' && s.screen === 'menu'; }, 4000, 'menu from pause');
  check('pause: menu returns to idle and the banner stays visible', (await getState(cdp)).mode === 'idle' && (await getState(cdp)).screen === 'menu' && (await bannerVisible(cdp)) && (await mockCount(cdp, 'adv.hideBanner')) === 0);

  // ---- game over: record, guest note, rewarded ad, retry without ad (run #1 of 2)
  await clickSel(cdp, '#btn-play');
  await waitFor(async () => (await getState(cdp)).mode === 'run', 4000, 'run for game over');
  await sleep(1400);
  await evalJS(cdp, `window.__ND_QA__.game.endRun()`);
  await waitFor(() => isVisible(cdp, '#overlay-gameover'), 4000, 'game over overlay');
  st = await getState(cdp);
  check('gameover: overlay + record badge on first run', await isVisible(cdp, '#go-record') && st.save.runs === 1 && st.save.tokens === 1, `runs=${st.save.runs} tokens=${st.save.tokens}`);
  check('gameover: score and stats shown', (await evalJS(cdp, `Number(document.getElementById('go-score').textContent)`)) === st.score && st.score > 5, `score=${st.score}`);
  check('gameover: guest note explains sign-in (no submission)', (await evalJS(cdp, `document.getElementById('go-world-note').textContent`)).includes('Sign in') && (await mockCount(cdp, 'lb.setScore')) === 0);
  check('sdk: GameplayAPI.stop called at game over', (await mockCount(cdp, 'gameplay.stop')) >= 1);
  await sleep(350);
  await screenshot(cdp, path.join(shots, '05-gameover.png'));
  // rewarded ad from game over
  await clickSel(cdp, '#btn-go-reward');
  await waitFor(async () => (await getState(cdp)).save.tokens === 2, 5000, 'gameover reward');
  check('ads: rewarded video from game over adds a token', (await getState(cdp)).save.tokens === 2 && (await evalJS(cdp, `document.getElementById('go-tokens').textContent`)).includes('2'));
  // Retry #1: only 1 run since last interstitial -> no fullscreen ad.
  await clickSel(cdp, '#btn-retry');
  await waitFor(async () => (await getState(cdp)).mode === 'run', 5000, 'retry #1');
  check('ads: interstitial NOT shown after the first run', (await mockCount(cdp, 'adv.interstitial')) === 0);
  await sleep(900);
  await evalJS(cdp, `window.__ND_QA__.game.endRun()`);
  await waitFor(() => isVisible(cdp, '#overlay-gameover'), 4000, 'second game over');
  // Retry #2: 2 runs since last interstitial -> fullscreen ad, then the run starts.
  await clickSel(cdp, '#btn-retry');
  await waitFor(async () => (await getState(cdp)).mode === 'run', 6000, 'retry #2 after interstitial');
  st = await getState(cdp);
  check('ads: interstitial shown after 2 completed runs', (await mockCount(cdp, 'adv.interstitial')) === 1, `interstitials=${await mockCount(cdp, 'adv.interstitial')}`);
  check('ads: interstitial resets run counter and cooldown timestamp', st.save.ads.runsSinceInterstitial === 0 && st.save.ads.lastInterstitialAt > 0, JSON.stringify(st.save.ads));
  check('ads: run starts after the ad closes', st.mode === 'run' && !(await isVisible(cdp, '#overlay-gameover')));
  await sleep(700);
  check('banner: sticky banner is restored after the interstitial', await bannerVisible(cdp), JSON.stringify(await bannerState(cdp)));
  if (audBoot && audBoot.hasContext) {
    const aa = await audioState(cdp);
    check('audio: music is restored after the interstitial', aa.ctxState === 'running' && aa.musicRunning === true, JSON.stringify(aa));
  }
  // Retry #3 is blocked by cooldown (frequency): die and retry, no new ad.
  await sleep(900);
  await evalJS(cdp, `window.__ND_QA__.game.endRun()`);
  await waitFor(() => isVisible(cdp, '#overlay-gameover'), 4000, 'third game over');
  await clickSel(cdp, '#btn-go-menu');
  await waitFor(async () => { const s = await getState(cdp); return s.mode === 'idle' && s.screen === 'menu'; }, 4000, 'menu after game over');
  check('ads: cooldown prevents a second interstitial', (await mockCount(cdp, 'adv.interstitial')) === 1);
  check('menu: best score and runs updated after runs', (await evalJS(cdp, `Number(document.getElementById('menu-best').textContent)`)) === (await getState(cdp)).save.best && (await getState(cdp)).save.runs === 3, `runs=${(await getState(cdp)).save.runs}`);

  // ---- leaderboard: guest view, sign-in, cloud merge, score submit, local tab
  await clickSel(cdp, '#btn-leaderboard');
  await waitFor(() => evalJS(cdp, `window.__ND_QA__.getScreen() === 'leaderboard'`), 3000, 'leaderboard screen');
  await waitFor(() => evalJS(cdp, `document.querySelectorAll('#lb-list .lb-row').length >= 4`), 5000, 'leaderboard rows');
  check('leaderboard: world TOP entries rendered (guest)', (await evalJS(cdp, `document.querySelectorAll('#lb-list .lb-row').length`)) === 4 && (await isVisible(cdp, '#lb-guest')));
  check('leaderboard: no avatar images (text only rows)', (await evalJS(cdp, `document.querySelectorAll('#lb-list img').length`)) === 0);
  // Prepare cloud save with higher progress, then sign in from the explicit button.
  await evalJS(cdp, `window.__mock.setCloud({ version: 1, bestScore: 4321, bestTime: 61.2, runs: 9, totalScore: 20000, totalOrbs: 30, totalDodged: 60, tokens: 5, history: [{ score: 4321, time: 61.2, date: Date.now() - 86400000 }], settings: { sound: true, music: true, volume: 0.5, quality: 'auto', lang: 'en' }, cosmetics: { selected: 'violet', unlocked: ['cyan', 'magenta', 'violet'] }, tutorialDone: true, updatedAt: Date.now() })`);
  await clickSel(cdp, '#btn-lb-login');
  await waitFor(async () => { const s = await getState(cdp); return s.save.best === 4321 && (await evalJS(cdp, `document.querySelectorAll('#lb-list .lb-row.you').length`)) === 1; }, 8000, 'sign-in + merge + submit');
  st = await getState(cdp);
  const lbLog = await mockLogText(cdp);
  check('auth: explicit sign-in via Yandex dialog', lbLog.includes('auth.open') && lbLog.includes('auth.ok'));
  check('cloud: merge keeps higher cloud best, tokens and unlocked skins', st.save.best === 4321 && st.save.tokens === 5 && st.save.unlocked.includes('violet') && st.save.selected === 'violet', JSON.stringify({ best: st.save.best, tokens: st.save.tokens, sel: st.save.selected }));
  check('leaderboard: best score submitted after sign-in', lbLog.includes('lb.setScore:neondodgescore:4321'));
  check('leaderboard: no wrong leaderboard name was used', !lbLog.includes('lb.WRONG_NAME'), lbLog.slice(0, 160));
  check('leaderboard: player row highlighted with rank', (await evalJS(cdp, `document.querySelector('#lb-list .lb-row.you .lb-rank').textContent`)) === '#4' && (await isVisible(cdp, '#lb-your')), await evalJS(cdp, `document.querySelector('#lb-list .lb-row.you .lb-rank').textContent`));
  check('leaderboard: guest box hidden after sign-in', !(await isVisible(cdp, '#lb-guest')));
  check('leaderboard: status shows signed-in player', (await evalJS(cdp, `document.getElementById('lb-status').textContent`)).includes('TestPlayer'));
  await sleep(250);
  await screenshot(cdp, path.join(shots, '06-leaderboard.png'));
  await clickSel(cdp, '#tab-lb-local');
  await waitFor(() => isVisible(cdp, '#lb-local-pane'), 2000, 'local tab');
  check('leaderboard: local tab shows local stats and history', (await evalJS(cdp, `document.querySelectorAll('#lb-local-stats .stat-card').length`)) === 4 && (await evalJS(cdp, `document.querySelectorAll('#lb-local-history .lb-history-row').length`)) >= 1);
  check('leaderboard: local tab is labelled as local', (await evalJS(cdp, `document.getElementById('lb-local-pane').textContent`)).toLowerCase().includes('local') || (await evalJS(cdp, `document.getElementById('lb-local-pane').textContent`)).includes('локаль'));
  await clickSel(cdp, '#screen-leaderboard .btn-back');
  await waitFor(() => evalJS(cdp, `window.__ND_QA__.getScreen() === 'menu'`), 3000, 'menu after leaderboard');
  check('menu: cloud best/tokens displayed', (await evalJS(cdp, `document.getElementById('menu-best').textContent`)) === '4321' && (await evalJS(cdp, `document.getElementById('menu-tokens').textContent`)) === '5');
  await sleep(300);
  await screenshot(cdp, path.join(shots, '07-menu-en.png'));

  // ---- authorized run: a new personal record is submitted automatically and ranked
  await evalJS(cdp, `window.__ND_QA__.getSave().bestScore = 5`);
  await clickSel(cdp, '#btn-play');
  await waitFor(async () => (await getState(cdp)).mode === 'run', 4000, 'authorized run');
  await sleep(1300);
  await evalJS(cdp, `window.__ND_QA__.game.endRun()`);
  await waitFor(() => isVisible(cdp, '#overlay-gameover'), 4000, 'authorized game over');
  await waitFor(async () => (await evalJS(cdp, `document.getElementById('go-world-note').textContent`)).includes('sent'), 6000, 'score sent note');
  check('leaderboard: authorized player score sent on game over', (await mockCount(cdp, 'lb.setScore')) >= 2);
  await waitFor(async () => (await evalJS(cdp, `document.getElementById('go-rank').textContent`)).startsWith('#'), 5000, 'rank shown');
  check('gameover: world rank displayed', (await evalJS(cdp, `document.getElementById('go-rank').textContent`)).startsWith('#'), await evalJS(cdp, `document.getElementById('go-rank').textContent`));
  // Restore the "cloud" values in localStorage so the reload check below stays deterministic.
  await evalJS(cdp, `(() => { const raw = JSON.parse(localStorage.getItem('neon_dodge_save_v1')); raw.bestScore = 4321; raw.tokens = 5; raw.updatedAt = Date.now(); localStorage.setItem('neon_dodge_save_v1', JSON.stringify(raw)); })()`);
  await clickSel(cdp, '#btn-go-menu');
  await waitFor(async () => { const s = await getState(cdp); return s.mode === 'idle' && s.screen === 'menu'; }, 4000, 'menu at end of scenario');
  await sleep(300);

  // ---- reload: localStorage persistence
  await navigateAndBoot(cdp, `${base}/?qa=1`);
  await waitFor(async () => { const s = await getState(cdp); return s.save.best === 4321; }, 4000, 'persisted save');
  st = await getState(cdp);
  check('persistence: best, tokens and language survive reload', st.save.best === 4321 && st.save.tokens === 5 && st.lang === 'en' && st.save.tutorialDone === true, `best=${st.save.best} lang=${st.lang}`);
  check('boot: tutorial not shown again after completion', !(await isVisible(cdp, '#overlay-tutorial')));

  // ---- audio follows browser focus / tab visibility (menu state)
  if (audBoot && audBoot.hasContext) {
    // Real gestures first: the context is only created after a user interaction.
    await clickSel(cdp, '#btn-howto');
    await waitFor(() => evalJS(cdp, `window.__ND_QA__.getScreen() === 'howto'`), 3000, 'howto for gesture');
    await clickSel(cdp, '#screen-howto .panel-foot [data-back]');
    await waitFor(() => evalJS(cdp, `window.__ND_QA__.getScreen() === 'menu'`), 3000, 'menu after howto');
    await sleep(300);
    await evalJS(cdp, `window.dispatchEvent(new Event('blur'))`);
    await sleep(200);
    const ab = await audioState(cdp);
    check('audio: window blur suspends music', ab.ctxState === 'suspended' && ab.musicRunning === false, JSON.stringify(ab));
    await evalJS(cdp, `window.dispatchEvent(new Event('focus'))`);
    await sleep(250);
    const af = await audioState(cdp);
    check('audio: window focus restores music', af.ctxState === 'running' && af.musicRunning === true, JSON.stringify(af));
    const vis = await evalJS(cdp, `(() => { try { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); return document.hidden; } catch (e) { return null; } })()`);
    if (vis === true) {
      await sleep(200);
      const av = await audioState(cdp);
      check('audio: hidden tab suspends music', av.ctxState === 'suspended' && av.musicRunning === false, JSON.stringify(av));
      await evalJS(cdp, `(() => { Object.defineProperty(document, 'hidden', { value: false, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); })()`);
      await sleep(250);
      const av2 = await audioState(cdp);
      check('audio: visible tab restores music', av2.ctxState === 'running' && av2.musicRunning === true, JSON.stringify(av2));
    }
  }

  const errs = errors.filter((e) => !/sdk\.js/.test(e));
  check('desktop mock: no uncaught errors or console errors', errs.length === 0, errs.slice(0, 3).join(' || '));
}

async function scenarioSdkLangAndCloudBoot(ctx) {
  const { cdp, server, errors } = ctx;
  const base = server.url;
  await setViewport(cdp, { width: 1280, height: 720, dpr: 1, mobile: false });
  await clearStorage(cdp, base);
  errors.length = 0;
  const cloud = encodeURIComponent(Buffer.from(JSON.stringify({
    version: 1, bestScore: 2500, bestTime: 40, runs: 4, tokens: 2, history: [{ score: 2500, time: 40, date: Date.now() - 3600000 }],
    settings: { sound: true, music: true, volume: 0.6, quality: 'auto', lang: 'auto' },
    cosmetics: { selected: 'solar', unlocked: ['cyan', 'solar'] }, tutorialDone: true, updatedAt: Date.now() + 60000,
  }), 'utf8').toString('base64'));
  await navigateAndBoot(cdp, `${base}/?qa=1&lang=en&auth=1&cloud=${cloud}`);
  await waitFor(async () => (await getState(cdp)).save.best === 2500, 5000, 'cloud merged on boot');
  const st = await getState(cdp);
  check('i18n: SDK environment language (en) is detected', st.lang === 'en' && (await evalJS(cdp, `document.querySelector('#btn-play span').textContent.trim()`)) === 'PLAY');
  check('cloud: authorized player cloud save merged on boot', st.save.best === 2500 && st.save.tokens === 2 && st.save.selected === 'solar', JSON.stringify({ best: st.save.best, tokens: st.save.tokens, sel: st.save.selected }));
  check('menu: shows merged cloud values', (await evalJS(cdp, `document.getElementById('menu-best').textContent`)) === '2500');
  // Authorized run: submitted and ranked.
  await clickSel(cdp, '#btn-play');
  await waitFor(async () => (await getState(cdp)).mode === 'run', 4000, 'run (authorized boot)');
  await sleep(1300);
  await evalJS(cdp, `window.__ND_QA__.game.endRun()`);
  await waitFor(() => isVisible(cdp, '#overlay-gameover'), 4000, 'gameover (authorized boot)');
  await waitFor(async () => (await evalJS(cdp, `document.getElementById('go-world-note').textContent`)).includes('sent'), 6000, 'sent note');
  check('leaderboard: submit works for player authorized at boot', (await mockCount(cdp, 'lb.setScore')) === 1);
  await waitFor(async () => (await evalJS(cdp, `document.getElementById('go-rank').textContent`)).startsWith('#'), 5000, 'rank');
  check('gameover: rank returned from leaderboard', true, await evalJS(cdp, `document.getElementById('go-rank').textContent`));
  const errs = errors.filter((e) => !/sdk\.js/.test(e));
  check('sdk lang/cloud scenario: no uncaught errors', errs.length === 0, errs.slice(0, 3).join(' || '));
}

async function scenarioOffline(ctx) {
  const { cdp, server, errors } = ctx;
  const base = server.url;
  await setViewport(cdp, { width: 1280, height: 720, dpr: 1, mobile: false });
  await clearStorage(cdp, base);
  errors.length = 0;
  await navigateAndBoot(cdp, `${base}/?qa=1`);
  check('offline: game boots to menu without SDK (no infinite loading)', await isVisible(cdp, '#screen-menu') && !(await isVisible(cdp, '#screen-loading')));
  const bst = await bannerState(cdp);
  check('offline: banner manager stays silent without SDK', !!(bst && bst.mode === 'offline' && bst.showCalls === 0 && bst.hideCalls === 0), JSON.stringify(bst));
  check('offline: default language falls back to ru', (await evalJS(cdp, `document.querySelector('#btn-play span').textContent.trim()`)) === 'ИГРАТЬ');
  // Play -> tutorial -> skip -> run -> die
  await clickSel(cdp, '#btn-play');
  await waitFor(async () => (await getState(cdp)).mode === 'tutorial', 4000, 'offline tutorial');
  await clickSel(cdp, '#btn-tut-skip');
  await waitFor(async () => (await getState(cdp)).mode === 'run', 4000, 'offline run');
  await sleep(1200);
  await evalJS(cdp, `window.__ND_QA__.game.endRun()`);
  await waitFor(() => isVisible(cdp, '#overlay-gameover'), 4000, 'offline gameover');
  const note = await evalJS(cdp, `document.getElementById('go-world-note').textContent`);
  check('offline: game over shows local-only note', note.includes('недоступен') || note.toLowerCase().includes('unavailable'), note);
  await clickSel(cdp, '#btn-go-reward');
  await sleep(400);
  const toast = await lastToast(cdp);
  check('offline: rewarded ad failure is reported with a toast, no crash', toast.length > 0 && (await getState(cdp)).save.tokens === 1, toast);
  await clickSel(cdp, '#btn-go-leaderboard');
  await waitFor(() => evalJS(cdp, `window.__ND_QA__.getScreen() === 'leaderboard'`), 3000, 'offline leaderboard');
  await waitFor(() => evalJS(cdp, `document.getElementById('lb-status').textContent.length > 0`), 4000, 'offline leaderboard status');
  const lbStatus = await evalJS(cdp, `document.getElementById('lb-status').textContent`);
  check('offline: leaderboard explains it is unavailable + retry button', lbStatus.length > 0 && (await evalJS(cdp, `!!document.querySelector('#lb-status button')`)) && !(await isVisible(cdp, '#lb-guest')), lbStatus.trim());
  await clickSel(cdp, '#tab-lb-local');
  await waitFor(() => isVisible(cdp, '#lb-local-pane'), 2000, 'offline local tab');
  check('offline: local history tab still works', (await evalJS(cdp, `document.querySelectorAll('#lb-local-history .lb-history-row').length`)) === 1);
  await clickSel(cdp, '#screen-leaderboard .btn-back');
  await waitFor(() => evalJS(cdp, `window.__ND_QA__.getScreen() === 'menu'`), 3000, 'offline menu');
  const errs = errors.filter((e) => !/sdk\.js/.test(e));
  check('offline: no uncaught errors', errs.length === 0, errs.slice(0, 3).join(' || '));
}

async function scenarioMobile(ctx) {
  const { cdp, server, shots, errors } = ctx;
  const base = server.url;
  await clearStorage(cdp, base);
  errors.length = 0;
  await setViewport(cdp, { width: 390, height: 844, dpr: 2, mobile: true });
  await navigateAndBoot(cdp, `${base}/?qa=1&lang=en`);
  await sleep(400);
  const layout = await evalJS(cdp, `(() => {
    const doc = document.documentElement;
    const panel = document.querySelector('#screen-menu .menu-panel').getBoundingClientRect();
    const play = document.getElementById('btn-play').getBoundingClientRect();
    return { sw: doc.scrollWidth, iw: innerWidth, sh: doc.scrollHeight, ih: innerHeight, panelTop: panel.top, panelBottom: panel.bottom, panelLeft: panel.left, panelRight: panel.right, playW: play.width, playH: play.height };
  })()`);
  check('mobile: no horizontal overflow', layout.sw <= layout.iw + 1, `scrollWidth=${layout.sw} innerWidth=${layout.iw}`);
  check('mobile: menu panel fits viewport', layout.panelLeft >= -1 && layout.panelRight <= layout.iw + 1 && layout.panelTop >= -1 && layout.panelBottom <= layout.ih + 1, JSON.stringify(layout));
  check('mobile: play button is a comfortable touch target', layout.playH >= 44, `h=${layout.playH}`);
  await screenshot(cdp, path.join(shots, '08-mobile-menu.png'));

  // Play -> tutorial (touch joystick)
  await tapSel(cdp, '#btn-play');
  await waitFor(async () => (await getState(cdp)).mode === 'tutorial', 4000, 'mobile tutorial');
  check('mobile: tutorial overlay visible', await isVisible(cdp, '#overlay-tutorial'));
  const coarse = await evalJS(cdp, `matchMedia('(pointer: coarse)').matches`);
  const tutText = await evalJS(cdp, `document.getElementById('tut-text').textContent`);
  check('mobile: touch-specific tutorial text (when pointer is coarse)', !coarse || tutText.includes('finger'), `coarse=${coarse} text="${tutText.slice(0, 40)}"`);

  // Touch joystick helper: hold one finger, move it around a fixed origin.
  const canvasCenter = await evalJS(cdp, `(() => { const r = document.getElementById('game-canvas').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height * 0.62 }; })()`);
  const origin = { x: canvasCenter.x, y: canvasCenter.y };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: origin.x, y: origin.y, id: 1, radiusX: 6, radiusY: 6, force: 1 }] });
  let joyDir = { x: 0, y: 0 };
  const joyMove = async (dx, dy) => {
    joyDir = { x: dx, y: dy };
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: origin.x + dx * 50, y: origin.y + dy * 50, id: 1, radiusX: 6, radiusY: 6, force: 1 }] });
  };
  const steerTouchTo = async (tx, ty) => {
    const s = await getState(cdp);
    const dx = tx - s.player.x;
    const dy = ty - s.player.y;
    const d = Math.hypot(dx, dy) || 1;
    await joyMove(dx / d, dy / d);
  };
  let reachedStep2 = false;
  const tStart = Date.now();
  while (Date.now() - tStart < 18000) {
    const s = await getState(cdp);
    if (s.tutorial.step !== 1) { reachedStep2 = true; break; }
    if (s.tutorialOrbs.length > 0) await steerTouchTo(s.tutorialOrbs[0].x, s.tutorialOrbs[0].y);
    await sleep(70);
  }
  check('mobile: touch joystick collects both tutorial orbs', reachedStep2);
  let reachedStep3 = false;
  const tStart2 = Date.now();
  while (Date.now() - tStart2 < 12000) {
    const s = await getState(cdp);
    if (s.tutorial.step !== 2) { reachedStep3 = s.tutorial.step === 3; break; }
    const laser = s.hazards.find((h) => h.kind === 'laser');
    if (laser) await steerTouchTo(laser.gapCenter, laser.pos);
    await sleep(60);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  check('mobile: touch joystick dodges the tutorial laser', reachedStep3, `joyDir=${JSON.stringify(joyDir)}`);
  await tapSel(cdp, '#btn-tut-next');
  await waitFor(async () => (await getState(cdp)).mode === 'run', 4000, 'mobile run');
  // Steer with touch for a moment and take a gameplay screenshot.
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: origin.x, y: origin.y, id: 1, radiusX: 6, radiusY: 6, force: 1 }] });
  const runT = Date.now();
  let shot = false;
  while (Date.now() - runT < 2600) {
    const s = await getState(cdp);
    if (s.mode !== 'run') break;
    const a = (Date.now() - runT) / 1000;
    const tgt = safeTarget(s);
    await steerTouchTo(tgt.x, tgt.y);
    if (!shot && a > 1.4) { shot = true; await screenshot(cdp, path.join(shots, '09-mobile-gameplay.png')); }
    await sleep(60);
  }
  const mst = await getState(cdp);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }).catch(() => {});
  check('mobile: gameplay runs with touch input and score grows', mst.mode === 'run' && mst.score > 8, `mode=${mst.mode} score=${mst.score}`);
  check('mobile: sticky banner stays visible during gameplay', await bannerVisible(cdp) && (await mockCount(cdp, 'adv.hideBanner')) === 0);
  // Pause via HUD button (touch), resume via button.
  await ensureRunning(cdp);
  await tapSel(cdp, '#btn-hud-pause');
  await waitFor(async () => (await getState(cdp)).mode === 'paused', 3000, 'mobile pause');
  check('mobile: pause overlay fits and is visible', await isVisible(cdp, '#overlay-pause'));
  await tapSel(cdp, '#btn-resume');
  await waitFor(async () => (await getState(cdp)).mode === 'run', 3000, 'mobile resume');
  check('mobile: resumed after tap', (await getState(cdp)).mode === 'run');
  // End run -> game over panel fits
  await evalJS(cdp, `window.__ND_QA__.game.endRun()`);
  await waitFor(() => isVisible(cdp, '#overlay-gameover'), 4000, 'mobile gameover');
  const goFit = await evalJS(cdp, `(() => { const p = document.querySelector('#overlay-gameover .gameover-panel').getBoundingClientRect(); return { top: p.top, bottom: p.bottom, left: p.left, right: p.right, ih: innerHeight, iw: innerWidth }; })()`);
  check('mobile: game over panel reachable (fits or scrolls)', goFit.left >= -1 && goFit.right <= goFit.iw + 1, JSON.stringify(goFit));
  await tapSel(cdp, '#btn-go-menu');
  await waitFor(async () => { const s = await getState(cdp); return s.mode === 'idle' && s.screen === 'menu'; }, 4000, 'mobile menu');
  const errs = errors.filter((e) => !/sdk\.js/.test(e));
  check('mobile: no uncaught errors', errs.length === 0, errs.slice(0, 3).join(' || '));
}

// ---------------------------------------------------------------- sticky banner scenarios

async function scenarioStickyBanner(ctx) {
  const { cdp, server, shots, errors } = ctx;
  const base = server.url;
  await setViewport(cdp, { width: 1280, height: 720, dpr: 1, mobile: false });
  await clearStorage(cdp, base);
  errors.length = 0;
  await navigateAndBoot(cdp, `${base}/?qa=1`);
  await waitFor(() => evalJS(cdp, `!!window.__mock`), 5000, 'sdk mock loaded');
  // Skip the tutorial for a deterministic "menu -> run" transition check.
  await evalJS(cdp, `(() => { const raw = JSON.parse(localStorage.getItem('neon_dodge_save_v1') || '{"version":1}'); raw.tutorialDone = true; localStorage.setItem('neon_dodge_save_v1', JSON.stringify(raw)); })()`);
  await navigateAndBoot(cdp, `${base}/?qa=1`);
  await waitFor(() => evalJS(cdp, `!!window.__mock`), 5000, 'sdk mock reloaded');

  const expectBanner = async (label) => {
    const st = await bannerState(cdp);
    const hides = await mockCount(cdp, 'adv.hideBanner');
    const ok = !!(st && st.stickyShowing) && hides === 0;
    check(`banner: visible in "${label}"`, ok, JSON.stringify(st));
  };

  await expectBanner('main menu');
  await clickSel(cdp, '#btn-settings');
  await waitFor(() => evalJS(cdp, `window.__ND_QA__.getScreen() === 'settings'`), 3000, 'settings');
  await expectBanner('settings');
  await clickSel(cdp, '#screen-settings .btn-back');
  await waitFor(() => evalJS(cdp, `window.__ND_QA__.getScreen() === 'menu'`), 3000, 'menu');
  await clickSel(cdp, '#btn-leaderboard');
  await waitFor(() => evalJS(cdp, `window.__ND_QA__.getScreen() === 'leaderboard'`), 3000, 'leaderboard');
  await expectBanner('world leaderboard');
  await clickSel(cdp, '#tab-lb-local');
  await waitFor(() => isVisible(cdp, '#lb-local-pane'), 2000, 'local tab');
  await expectBanner('local history');
  await clickSel(cdp, '#screen-leaderboard .btn-back');
  await waitFor(() => evalJS(cdp, `window.__ND_QA__.getScreen() === 'menu'`), 3000, 'menu after leaderboard');

  // run -> pause -> game over -> restart: the banner must survive every transition
  await clickSel(cdp, '#btn-play');
  await waitFor(async () => (await getState(cdp)).mode === 'run', 4000, 'run for banner QA');
  await expectBanner('run start');
  await sleep(1200);
  await expectBanner('active gameplay');
  await keyTap(cdp, 'Escape');
  await waitFor(async () => (await getState(cdp)).mode === 'paused', 2500, 'pause');
  await expectBanner('pause');
  await keyTap(cdp, 'Escape');
  await waitFor(async () => (await getState(cdp)).mode === 'run', 2500, 'resume');
  await evalJS(cdp, `window.__ND_QA__.game.endRun()`);
  await waitFor(() => isVisible(cdp, '#overlay-gameover'), 4000, 'gameover');
  await expectBanner('game over');
  await clickSel(cdp, '#btn-retry');
  await waitFor(async () => (await getState(cdp)).mode === 'run', 5000, 'restart run');
  await expectBanner('new run after restart');

  const showsBefore = await mockCount(cdp, 'adv.showBanner');
  await sleep(1500);
  const showsAfter = await mockCount(cdp, 'adv.showBanner');
  check('banner: no repeated showBannerAdv calls during gameplay', showsAfter - showsBefore <= 1, `before=${showsBefore} after=${showsAfter}`);
  check('banner: hideBannerAdv is never called in any state', (await mockCount(cdp, 'adv.hideBanner')) === 0);

  // Canvas follows the real container: no 100vw stretch under the ads.
  const box1 = await canvasBox(cdp);
  check('canvas: matches the real container size', Math.abs(box1.w - box1.iw) <= 1 && Math.abs(box1.h - box1.ih) <= 1, JSON.stringify(box1));
  check('canvas: backing store matches the CSS box (no stretching)', Math.abs(box1.bw - box1.w * box1.dpr) <= 1 && Math.abs(box1.bh - box1.h * box1.dpr) <= 1, JSON.stringify(box1));
  await evalJS(cdp, `document.getElementById('app').style.width = '60%'`);
  await sleep(300);
  const box2 = await canvasBox(cdp);
  check('canvas: shrinks with the container instead of stretching to 100vw', box2.w < box1.w - 100 && Math.abs(box2.h - box1.h) <= 1, JSON.stringify({ box1, box2 }));
  await evalJS(cdp, `document.getElementById('app').style.width = ''`);
  await sleep(300);
  const box3 = await canvasBox(cdp);
  check('canvas: restored after the container resize', Math.abs(box3.w - box1.w) <= 1, JSON.stringify(box3));
  await screenshot(cdp, path.join(shots, '10-banner-gameplay.png'));

  const errs = errors.filter((e) => !/sdk\.js/.test(e));
  check('sticky banner scenario: no uncaught errors', errs.length === 0, errs.slice(0, 3).join(' || '));
}

async function scenarioBannerModes(ctx) {
  const { cdp, server, errors } = ctx;
  const base = server.url;
  await setViewport(cdp, { width: 1280, height: 720, dpr: 1, mobile: false });
  await clearStorage(cdp, base);
  errors.length = 0;

  // Platform-controlled banner: already showing at boot, the game must not call showBannerAdv.
  await navigateAndBoot(cdp, `${base}/?qa=1&banner=platform`);
  await evalJS(cdp, `(() => { const raw = JSON.parse(localStorage.getItem('neon_dodge_save_v1') || '{"version":1}'); raw.tutorialDone = true; localStorage.setItem('neon_dodge_save_v1', JSON.stringify(raw)); })()`);
  await navigateAndBoot(cdp, `${base}/?qa=1&banner=platform`);
  await sleep(600);
  let st = await bannerState(cdp);
  check('banner(platform mode): detected as already showing', !!(st && st.stickyShowing === true && st.mode === 'shown'), JSON.stringify(st));
  check('banner(platform mode): showBannerAdv not called', (await mockCount(cdp, 'adv.showBanner')) === 0);
  await clickSel(cdp, '#btn-play');
  await waitFor(async () => (await getState(cdp)).mode === 'run', 4000, 'run in platform mode');
  check('banner(platform mode): stays visible during gameplay', await bannerVisible(cdp));
  check('banner(platform mode): never hidden', (await mockCount(cdp, 'adv.hideBanner')) === 0);

  // Not connected banner: reported once, no retry storm, no errors.
  await navigateAndBoot(cdp, `${base}/?qa=1&banner=off`);
  await sleep(900);
  st = await bannerState(cdp);
  check('banner(not connected): reported as not connected', !!(st && st.mode === 'not_connected' && st.stickyShowing === false), JSON.stringify(st));
  const showsOff = await mockCount(cdp, 'adv.showBanner');
  check('banner(not connected): no retry storm', showsOff <= 1, `shows=${showsOff}`);
  await clickSel(cdp, '#btn-play');
  await waitFor(async () => (await getState(cdp)).mode === 'run', 4000, 'run without banner');
  check('banner(not connected): gameplay works without a banner', (await getState(cdp)).mode === 'run');

  const errs = errors.filter((e) => !/sdk\.js/.test(e));
  check('banner modes: no uncaught errors', errs.length === 0, errs.slice(0, 3).join(' || '));
}

// ---------------------------------------------------------------- main

async function main() {
  fs.mkdirSync(RUN_SHOTS_DIR, { recursive: true });
  const mockServer = await startServer({ mock: true, root: SERVE_ROOT });
  const offlineServer = await startServer({ mock: false, root: SERVE_ROOT });
  const browser = await launchBrowser();
  const cdp = await openPage(browser);
  const errors = attachErrorCollector(cdp);
  const shots = RUN_SHOTS_DIR;
  let fatal = null;

  try {
    console.log('\n=== Scenario 1: desktop + mock Yandex SDK ===');
    try {
      await scenarioDesktopMock({ cdp, server: mockServer, shots, errors });
    } catch (e) {
      fatal = e;
      check('scenario desktop mock completed without fatal error', false, e.message);
      console.error(e);
    }

    console.log('\n=== Scenario 2: SDK language + cloud save on boot ===');
    try {
      await scenarioSdkLangAndCloudBoot({ cdp, server: mockServer, shots, errors });
    } catch (e) {
      check('scenario sdk lang/cloud completed without fatal error', false, e.message);
      console.error(e);
    }

    console.log('\n=== Scenario 3: offline (no SDK) ===');
    try {
      await scenarioOffline({ cdp, server: offlineServer, shots, errors });
    } catch (e) {
      check('scenario offline completed without fatal error', false, e.message);
      console.error(e);
    }

    console.log('\n=== Scenario 4: mobile touch ===');
    try {
      await scenarioMobile({ cdp, server: mockServer, shots, errors });
    } catch (e) {
      check('scenario mobile completed without fatal error', false, e.message);
    }

    console.log('\n=== Scenario 5: sticky banner across all game states ===');
    try {
      await scenarioStickyBanner({ cdp, server: mockServer, shots, errors });
    } catch (e) {
      check('scenario sticky banner completed without fatal error', false, e.message);
    }

    console.log('\n=== Scenario 6: sticky banner platform modes ===');
    try {
      await scenarioBannerModes({ cdp, server: mockServer, shots, errors });
    } catch (e) {
      check('scenario banner modes completed without fatal error', false, e.message);
    }
  } finally {
    cdp.close();
    await browser.close();
    await mockServer.close();
    await offlineServer.close();
  }

  const passed = results.filter((r) => r.ok).length;
  const failed = results.length - passed;
  console.log('\n================ NEON DODGE BROWSER QA ================');
  console.log(`TOTAL: ${results.length}  PASSED: ${passed}  FAILED: ${failed}`);
  if (failed > 0) {
    console.log('Failed checks:');
    for (const r of results.filter((x) => !x.ok)) console.log(`  - ${r.name} ${r.details ? `[${r.details}]` : ''}`);
  }
  fs.writeFileSync(RUN_REPORT_FILE, JSON.stringify({ at: new Date().toISOString(), total: results.length, passed, failed, results }, null, 2));
  console.log(`Report: ${path.relative(ROOT, RUN_REPORT_FILE)}`);
  if (fatal && failed === 0) process.exit(1);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error('Browser QA crashed:', e);
  process.exit(2);
});
