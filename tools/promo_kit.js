// NEON DODGE — promo kit generator (screenshots + gameplay videos).
// Captures the REAL production build (dist-unpacked) in headless Chromium via the QA bridge
// (window.__ND_QA__, enabled by ?qa=1): menu, gameplay, hazards, energy/combo and game over
// frames for Desktop (1920x1080) and Mobile (1080x1920, real touch layout), RU and EN.
// Videos are recorded from live screencast frames + a Web Audio tap (in-game music/SFX) and
// encoded with ffmpeg to H.264 30 FPS MP4 (16:9, ~10-12 s). No external assets, no fakes.
// Run: node tools/promo_kit.js            (full kit)
//      node tools/promo_kit.js --only=screenshots | --only=videos | --lang=ru | --lang=en
// Requires: playwright-core (node_modules), a Chromium/Edge binary, ffmpeg (see below).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { startServer } from './qa_server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'screenshot');
const GAME_ROOT = path.join(ROOT, 'dist-unpacked');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- arguments
const argv = process.argv.slice(2);
const argOf = (name, dflt) => {
  const a = argv.find((x) => x.startsWith(`--${name}=`));
  return a ? a.split('=').slice(1).join('=') : dflt;
};
const ONLY = argOf('only', 'all'); // all | screenshots | videos
const LANG_FILTER = argOf('lang', 'both'); // both | ru | en

// ---------------------------------------------------------------- tooling
function findBrowser() {
  const candidates = [
    process.env.ND_BROWSER_PATH,
    'C:\\Users\\matve\\AppData\\Local\\ms-playwright\\chromium-1259\\chrome-win64\\chrome.exe',
    'C:\\Users\\matve\\AppData\\Local\\ms-playwright\\chromium-1258\\chrome-win64\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  ].filter(Boolean);
  for (const c of candidates) if (fs.existsSync(c)) return c;
  throw new Error('No Chromium-based browser found (set ND_BROWSER_PATH)');
}

function findFfmpeg() {
  const candidates = [
    process.env.ND_FFMPEG_PATH,
    'C:\\Program Files\\Agent\\dlls\\x64\\ffmpeg.exe',
    'ffmpeg',
    '/usr/bin/ffmpeg',
  ].filter(Boolean);
  for (const c of candidates) {
    try {
      const r = spawnSync(c, ['-version'], { encoding: 'utf8', stdio: 'ignore' });
      if (r.status === 0) return c;
    } catch (e) { /* try next */ }
  }
  throw new Error('ffmpeg not found (set ND_FFMPEG_PATH)');
}

function ffmpegRun(ffmpeg, args) {
  const r = spawnSync(ffmpeg, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${(r.stderr || '').slice(0, 600)}`);
  return r.stdout || '';
}

// Parse "Duration: 00:00:10.92" / "Stream ... Video: h264 ... 1920x1080 ... 30 fps" from ffmpeg -i output.
function probeMedia(ffmpeg, file) {
  const r = spawnSync(ffmpeg, ['-hide_banner', '-i', file], { encoding: 'utf8' });
  const text = (r.stderr || '') + (r.stdout || '');
  const dur = text.match(/Duration:\s*(\d+):(\d+):([\d.]+)/);
  const vid = text.match(/Stream.*?Video:\s*([a-z0-9_]+).*?(\d{2,5})x(\d{2,5})/);
  const fps = text.match(/(\d+(?:\.\d+)?)\s*fps/);
  const aud = text.match(/Stream.*?Audio:\s*([a-z0-9_]+)/);
  return {
    duration: dur ? +dur[1] * 3600 + +dur[2] * 60 + +dur[3] : 0,
    videoCodec: vid ? vid[1] : null,
    width: vid ? +vid[2] : 0,
    height: vid ? +vid[3] : 0,
    fps: fps ? +fps[1] : 0,
    audioCodec: aud ? aud[1] : null,
    size: fs.statSync(file).size,
  };
}

// ---------------------------------------------------------------- page helpers (injected into the browser)
const RAF30_INIT = `(() => {
  // Cap the game loop at ~30 FPS so the screencast capture stays real-time at 1080p.
  // Rendering cadence only; physics is dt-based and unchanged.
  const orig = window.requestAnimationFrame.bind(window);
  let last = 0;
  window.requestAnimationFrame = function (cb) {
    return orig(function tick(ts) {
      if (ts - last >= 30) { const d = ts - last; last = ts - (d % 33.3333); cb(ts); } else orig(tick);
    });
  };
})()`;

const AUDIO_TAP_INIT = `(() => {
  // Tap the game's master output into a MediaStream so the promo recorder can capture the
  // real in-game music/SFX (no external audio). Only attaches when the audio graph is built.
  const OrigConnect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (dest, ...rest) {
    const res = OrigConnect.call(this, dest, ...rest);
    try {
      if (dest && typeof AudioDestinationNode !== 'undefined' && dest instanceof AudioDestinationNode && this.context) {
        const c = this.context;
        if (!c.__ndTap) {
          const msd = c.createMediaStreamDestination();
          const g = c.createGain();
          g.gain.value = 1;
          g.connect(msd);
          c.__ndTap = g;
          window.__ndStream = msd.stream;
        }
        OrigConnect.call(this, c.__ndTap);
      }
    } catch (e) { /* ignore */ }
    return res;
  };
})()`;

// In-page autopilot: plays the run through the game's own input model (synthetic pointermove /
// touch events only — no state mutation). Picks safe targets, prefers energy orbs.
const PILOT_INIT = `(() => {
  const QA = window.__ND_QA__;
  const pilot = {
    running: false, timer: null, moves: 0, mode: 'mouse',
    clear(px, py, hazards, arena) {
      let minC = 9999;
      for (const h of hazards) {
        let c;
        if (h.kind === 'laser') {
          const along = h.axis === 'h' ? px : py;
          const across = h.axis === 'h' ? py : px;
          const inGap = along > h.gapStart + 28 && along < h.gapEnd - 28;
          c = inGap ? 9999 : Math.abs(across - h.pos) - 34;
        } else if (h.kind === 'mine') {
          c = Math.hypot(px - h.x, py - h.y) - (h.blastRadius + 42);
        } else if (h.kind === 'blade') {
          c = Math.hypot(px - h.x, py - h.y) - (h.armLength + h.bladeR + 26);
        } else if (h.kind === 'barrier') {
          const dx = Math.cos(h.angle), dy = Math.sin(h.angle);
          const t = Math.max(-h.hx, Math.min(h.hx, (px - h.x) * dx + (py - h.y) * dy));
          const qx = h.x + dx * t, qy = h.y + dy * t;
          c = Math.hypot(px - qx, py - qy) - (h.hy + 30);
        } else if (h.kind === 'field') {
          c = Math.hypot(px - h.x, py - h.y) - (h.radius + 34);
        } else c = 9999;
        if (c < minC) minC = c;
      }
      const edge = Math.min(px - 30, py - 30, arena.w - 30 - px, arena.h - 30 - py);
      return Math.min(minC, edge + 10);
    },
    compute() {
      const g = QA.game;
      const p = g.getPlayer();
      const arena = g.getArena();
      const hazards = g.getSpawner().hazards;
      const orbs = g.getCollectibles().orbs;
      const cands = [];
      for (const o of orbs) cands.push({ x: o.x, y: o.y, orb: true });
      for (const r of [110, 230]) {
        for (let i = 0; i < 16; i++) {
          const a = (i / 16) * Math.PI * 2;
          cands.push({ x: p.x + Math.cos(a) * r, y: p.y + Math.sin(a) * r, orb: false });
        }
      }
      for (let gx = 0.2; gx <= 0.8; gx += 0.3) for (let gy = 0.2; gy <= 0.8; gy += 0.3) cands.push({ x: arena.w * gx, y: arena.h * gy, orb: false });
      let best = null, bestScore = -1e9;
      for (const c of cands) {
        if (c.x < 36 || c.y < 36 || c.x > arena.w - 36 || c.y > arena.h - 36) continue;
        const clr = this.clear(c.x, c.y, hazards, arena);
        const mx = p.x + (c.x - p.x) * 0.5, my = p.y + (c.y - p.y) * 0.5;
        const clrMid = this.clear(mx, my, hazards, arena);
        const safety = Math.min(clr, clrMid, 180);
        const d = Math.hypot(c.x - p.x, c.y - p.y);
        let score = Math.min(safety, 90) * 2.2 - d * 0.18;
        if (c.orb) score += 260 - d * 0.35;
        if (safety < 6) score -= 2000;
        if (score > bestScore) { bestScore = score; best = c; }
      }
      if (!best) best = { x: arena.w / 2, y: arena.h / 2 };
      best.x = Math.max(36, Math.min(arena.w - 36, best.x));
      best.y = Math.max(36, Math.min(arena.h - 36, best.y));
      const canvas = document.getElementById('game-canvas');
      const r = canvas.getBoundingClientRect();
      const s = Math.min(r.width / arena.w, r.height / arena.h);
      const ox = r.left + (r.width - arena.w * s) / 2;
      const oy = r.top + (r.height - arena.h * s) / 2;
      return { cx: ox + best.x * s, cy: oy + best.y * s };
    },
    playerClient() {
      const g = QA.game;
      const p = g.getPlayer();
      const arena = g.getArena();
      const canvas = document.getElementById('game-canvas');
      const r = canvas.getBoundingClientRect();
      const s = Math.min(r.width / arena.w, r.height / arena.h);
      const ox = r.left + (r.width - arena.w * s) / 2;
      const oy = r.top + (r.height - arena.h * s) / 2;
      return { x: ox + p.x * s, y: oy + p.y * s };
    },
    tick() {
      if (!pilot.running) return;
      const g = QA.game;
      if (g.getMode() !== 'run') return;
      const pt = pilot.compute();
      if (pilot.mode === 'touch') {
        // Virtual joystick: the finger stays at the anchor, the offset vector is the steer direction.
        const me = pilot.playerClient();
        const dx0 = pt.cx - me.x, dy0 = pt.cy - me.y;
        const d = Math.hypot(dx0, dy0);
        const k = d > 1 ? Math.min(1, d / 90) * 54 / d : 0;
        window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 7, pointerType: 'touch', clientX: pilot.anchorX + dx0 * k, clientY: pilot.anchorY + dy0 * k, bubbles: true, cancelable: true }));
      } else {
        window.dispatchEvent(new PointerEvent('pointermove', { clientX: pt.cx, clientY: pt.cy, pointerType: 'mouse', bubbles: true }));
      }
      pilot.moves++;
    },
    start(mode = 'mouse', anchor) {
      pilot.stop();
      pilot.mode = mode;
      if (mode === 'touch') {
        const a = anchor || { x: Math.round(innerWidth / 2), y: Math.round(innerHeight * 0.55) };
        pilot.anchorX = a.x; pilot.anchorY = a.y;
        const canvas = document.getElementById('game-canvas');
        canvas.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 7, pointerType: 'touch', clientX: a.x, clientY: a.y, bubbles: true, cancelable: true }));
      }
      pilot.running = true;
      pilot.timer = setInterval(() => pilot.tick(), 50);
    },
    stop() {
      if (pilot.running && pilot.mode === 'touch') {
        window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 7, pointerType: 'touch', clientX: 0, clientY: 0, bubbles: true, cancelable: true }));
      }
      pilot.running = false; if (pilot.timer) clearInterval(pilot.timer); pilot.timer = null;
    },
  };
  window.__pilot = pilot;
})()`;

// ---------------------------------------------------------------- capture session
class Session {
  constructor({ browser, server, viewport, touch, lang, recordVideoDir }) {
    this.browser = browser;
    this.server = server;
    this.viewport = viewport;
    this.touch = touch;
    this.lang = lang;
    this.recordVideoDir = recordVideoDir;
  }

  async open() {
    const ctxOpts = {
      viewport: this.viewport,
      deviceScaleFactor: this.touch ? 3 : 1,
      isMobile: this.touch,
      hasTouch: this.touch,
      locale: this.lang === 'ru' ? 'ru-RU' : 'en-US',
    };
    if (this.recordVideoDir) ctxOpts.recordVideo = { dir: this.recordVideoDir, size: { width: 1920, height: 1080 } };
    this.ctx = await this.browser.newContext(ctxOpts);
    await this.ctx.addInitScript(RAF30_INIT);
    await this.ctx.addInitScript(AUDIO_TAP_INIT);
    this.page = await this.ctx.newPage();
    this.page.on('pageerror', (e) => console.log(`  [pageerror:${this.lang}]`, e.message));
    this.cdp = await this.ctx.newCDPSession(this.page);
    await this.gotoMenu();
    await this.page.evaluate(PILOT_INIT);
    return this;
  }

  async gotoMenu() {
    await this.page.goto(`${this.server.url}/?qa=1&lang=${this.lang}&auth=1`);
    await this.page.waitForFunction(() => window.__ND_QA__ && window.__ND_QA__.getScreen() === 'menu', null, { timeout: 20000 });
    await sleep(400);
  }

  async evalJS(expression) {
    return this.page.evaluate(expression);
  }

  async clickXY(x, y) {
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await sleep(20);
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  }

  async clickEl(sel) {
    const c = await this.evalJS(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    if (!c) throw new Error(`missing element ${sel}`);
    await this.clickXY(c.x, c.y);
  }

  async tapEl(sel) {
    const c = await this.evalJS(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    if (!c) throw new Error(`missing element ${sel}`);
    await this.cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: c.x, y: c.y }] });
    await sleep(20);
    await this.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }

  async skipTutorial() {
    await this.evalJS(`(() => { const s = window.__ND_QA__.getSave(); s.tutorialDone = true; })()`);
  }

  async startRun() {
    if (this.touch) {
      await this.tapEl('#btn-play');
    } else {
      await this.clickEl('#btn-play');
    }
    await this.page.waitForFunction(() => window.__ND_QA__.game.getMode() === 'run', null, { timeout: 8000 });
  }

  hud() {
    return this.evalJS(`(() => { const g = window.__ND_QA__.game; const h = g.getHudState(); return { mode: h.mode, score: h.score, time: h.time, orbs: h.orbs, combo: h.combo, comboMax: h.comboMax, dodged: h.dodged, stageId: h.stageId, kinds: g.getSpawner().hazards.map(x => x.kind), orbCount: g.getCollectibles().orbs.length, moves: window.__pilot ? window.__pilot.moves : 0 }; })()`);
  }

  // Play with the in-page autopilot until `until(hud, state)` returns true (or timeout).
  async playUntil(until, state, timeoutMs = 40000) {
    const t0 = Date.now();
    await this.evalJS(`window.__pilot.start(${this.touch ? "'touch', { x: Math.round(innerWidth / 2), y: Math.round(innerHeight * 0.55) }" : "'mouse'"})`);
    let last = null;
    try {
      while (Date.now() - t0 < timeoutMs) {
        last = await this.hud();
        if (last.mode !== 'run') break;
        if (until(last, state)) return last;
        await sleep(90);
      }
    } finally {
      await this.evalJS(`window.__pilot.stop()`);
    }
    return last;
  }

  async unlockAudio() {
    if (this.touch) {
      await this.cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 18, y: 320 }] });
      await this.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else {
      await this.clickXY(40, 540);
    }
    await sleep(400);
  }

  async endRun() {
    const mode = await this.evalJS(`window.__ND_QA__.game.getMode()`);
    if (mode === 'run') await this.evalJS(`window.__ND_QA__.game.endRun()`);
    await this.page.waitForFunction(() => !document.getElementById('overlay-gameover').classList.contains('hidden'), null, { timeout: 5000 });
    await sleep(700);
  }

  async shot(file) {
    await this.page.screenshot({ path: file });
    console.log(`  saved ${path.relative(ROOT, file)}`);
  }

  // Reads the visible localization strings + real run stats for the report (no fakes).
  async audit() {
    const a = await this.evalJS(`(() => {
      const txt = (sel) => { const el = document.querySelector(sel); return el ? el.textContent.trim() : null; };
      return {
        lang: window.__ND_QA__.getLang(),
        title: document.title,
        logo: txt('.logo-xl'),
        play: txt('#btn-play span'),
        leaderboard: txt('#btn-leaderboard span'),
        settings: txt('#btn-settings span'),
        howto: txt('#btn-howto span'),
        hudScore: txt('#hud-score'),
        hudTime: txt('#hud-time'),
        gameoverTitle: txt('#overlay-gameover .panel-title'),
        goScore: txt('#go-score'),
        goTime: txt('#go-time'),
        goOrbs: txt('#go-orbs'),
        goDodged: txt('#go-dodged'),
        goCombo: txt('#go-combo'),
        goBest: txt('#go-best'),
        goRetry: txt('#btn-retry span'),
        goMenu: txt('#btn-go-menu span'),
      };
    })()`);
    return a;
  }

  async close() {
    try { if (this.ctx) await this.ctx.close(); } catch (e) { /* ignore */ }
  }
}

// ---------------------------------------------------------------- screenshot scenarios
async function captureScreenshots({ browser, server, lang, touch }) {
  const dir = path.join(OUT_DIR, touch ? 'mobile' : 'desktop', lang);
  fs.mkdirSync(dir, { recursive: true });
  const viewport = touch ? { width: 360, height: 640 } : { width: 1920, height: 1080 };
  const s = new Session({ browser, server, viewport, touch, lang });
  await s.open();
  try {
    const desc = {};
    const audit = {};
    const L = lang === 'ru'
      ? { buttons: 'ИГРАТЬ/РЕЙТИНГ/КОСМЕТИКА/НАСТРОЙКИ/КАК ИГРАТЬ', go: 'ЗАНОВО / РЕЙТИНГ / В МЕНЮ', reward: 'награда за рекламу' }
      : { buttons: 'PLAY/LEADERBOARD/COSMETICS/SETTINGS/HOW TO PLAY', go: 'RETRY / LEADERBOARD / MENU', reward: 'reward ad' };
    // 01 — main menu
    await s.shot(path.join(dir, '01-main-menu.png'));
    audit.menu = await s.audit();
    desc['01-main-menu.png'] = touch
      ? `Главное меню / Main menu: вертикальный адаптивный экран, название игры, кнопки ${L.buttons}, подсказка touch-управления.`
      : `Главное меню / Main menu: неоновое название игры, кнопки ${L.buttons}, лучший счёт, подсказка управления.`;

    await s.skipTutorial();
    // Unlock audio with a real gesture outside the menu panel (menu music starts).
    await s.unlockAudio();

    const restart = async () => {
      await s.gotoMenu();
      await s.page.evaluate(PILOT_INIT);
      await s.skipTutorial();
      await s.unlockAudio();
      await s.startRun();
    };
    // Plays with the real autopilot and takes the screenshot only if the run is still alive
    // at the wanted moment; otherwise reloads the build and retries the run.
    const capturePlay = async (file, until, timeoutMs, maxAttempts = 5) => {
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        const st = await s.hud();
        if (st.mode !== 'run') await restart();
        const h = await s.playUntil(until, {}, timeoutMs);
        if (h && h.mode === 'run') {
          await s.shot(file);
          return h;
        }
        console.log(`  retry ${attempt}: run ended before ${path.basename(file)} (score=${h ? h.score : '?'}, time=${h ? h.time.toFixed(1) : '?'})`);
      }
      throw new Error(`could not capture ${file}`);
    };

    await s.startRun();
    // 02 — core gameplay: HUD, energy core, arena, movement.
    await capturePlay(path.join(dir, '02-gameplay.png'), (h) => h.time >= 2.2 && h.kinds.length >= 1, 15000);
    desc['02-gameplay.png'] = 'Игровой процесс / Gameplay: энергетическое ядро, игровое поле, HUD со счётом, временем и частицами, препятствие в игре.';

    // 03 — hazards: at least three DIFFERENT hazard kinds on screen at once.
    const hz = await capturePlay(path.join(dir, '03-gameplay-hazards.png'), (h) => new Set(h.kinds).size >= 3 && h.time >= 5, 90000);
    const hzKinds = hz ? [...new Set(hz.kinds)] : [];
    desc['03-gameplay-hazards.png'] = `Опасности / Hazards: одновременно на поле несколько видов препятствий (${hzKinds.join(', ') || 'n/a'}).`;

    // 04 — energy collection + combo.
    const en = await capturePlay(path.join(dir, '04-gameplay-energy.png'), (h) => h.combo >= 2 && h.score >= 60, 90000);
    desc['04-gameplay-energy.png'] = `Сбор энергии / Energy & combo: сбор энергетических сфер, комбо x${en ? en.combo : '?'}, счёт ${en ? en.score : '?'}.`;

    // 05 — game over.
    await s.endRun();
    audit.gameover = await s.audit();
    await s.shot(path.join(dir, '05-game-over.png'));
    desc['05-game-over.png'] = `Завершение забега / Game over: экран результатов со счётом, временем, частицами, пройденными препятствиями, макс. комбо, рекордом и кнопками (${L.go}, ${L.reward}).`;
    return { desc, audit };
  } finally {
    await s.close();
  }
}

// ---------------------------------------------------------------- video recording
async function recordVideo({ browser, server, lang }) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nd-promo-video-'));
  const framesDir = path.join(tmp, 'frames');
  fs.mkdirSync(framesDir, { recursive: true });
  const s = new Session({ browser, server, viewport: { width: 1920, height: 1080 }, touch: false, lang });
  await s.open();
  const frames = [];
  let audioB64 = null;
  try {
    await s.skipTutorial();
    // Unlock audio (menu music) with a real gesture outside the menu panel.
    await s.clickXY(40, 540);
    await sleep(500);
    // Start the audio recorder before the visible sequence.
    await s.page.evaluate(() => {
      const rec = new MediaRecorder(window.__ndStream, { mimeType: 'audio/webm;codecs=opus' });
      const chunks = [];
      rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
      window.__ndRec = rec;
      window.__ndChunks = chunks;
      rec.start(200);
    });
    // Screencast frames (JPEG) — the real game render, no external capture.
    s.cdp.on('Page.screencastFrame', (p) => {
      frames.push({ t: p.metadata.timestamp, data: p.data });
      s.cdp.send('Page.screencastFrameAck', { sessionId: p.sessionId }).catch(() => {});
    });
    await s.cdp.send('Page.startScreencast', { format: 'jpeg', quality: 88, everyNthFrame: 1 });
    await sleep(2000); // menu with the game title

    // Click PLAY (real gesture) and pilot the run for ~8 s.
    await s.clickEl('#btn-play');
    await s.page.waitForFunction(() => window.__ND_QA__.game.getMode() === 'run', null, { timeout: 8000 });
    const t0 = Date.now();
    await s.evalJS(`window.__pilot.start('mouse')`);
    let hud = null;
    while (Date.now() - t0 < 8000) {
      await sleep(250);
      hud = await s.hud();
      if (hud.mode !== 'run') break;
    }
    await s.evalJS(`window.__pilot.stop()`);
    await sleep(400);
    await s.cdp.send('Page.stopScreencast');
    await sleep(200);

    // Stop audio recorder and pull the WebM.
    audioB64 = await s.page.evaluate(async () => {
      const rec = window.__ndRec;
      const done = new Promise((r) => { rec.onstop = r; });
      rec.stop();
      await done;
      const blob = new Blob(window.__ndChunks, { type: 'audio/webm' });
      const buf = new Uint8Array(await blob.arrayBuffer());
      let str = '';
      const CH = 0x8000;
      for (let i = 0; i < buf.length; i += CH) str += String.fromCharCode.apply(null, buf.subarray(i, i + CH));
      return { size: buf.length, b64: btoa(str) };
    });

    // Encode: frames -> H.264 MP4 30 FPS + AAC audio, faststart.
    const tStart = frames.length ? frames[0].t : 0;
    const list = [];
    for (let i = 0; i < frames.length; i++) {
      const t = frames[i].t - tStart;
      const next = i + 1 < frames.length ? frames[i + 1].t - tStart : t + 0.05;
      const dur = Math.max(0.001, Math.min(0.2, next - t));
      const name = `f${String(i).padStart(5, '0')}.jpg`;
      fs.writeFileSync(path.join(framesDir, name), Buffer.from(frames[i].data, 'base64'));
      list.push(`file '${name}'\nduration ${dur.toFixed(4)}`);
    }
    list.push(`file '${list[list.length - 1].split('\n')[0].slice(6, -1)}'`);
    fs.writeFileSync(path.join(framesDir, 'list.txt'), list.join('\n') + '\n');
    const audioFile = path.join(tmp, 'audio.webm');
    fs.writeFileSync(audioFile, Buffer.from(audioB64.b64, 'base64'));
    const out = path.join(OUT_DIR, 'video', `neon-dodge-${lang}.mp4`);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    const ffmpeg = findFfmpeg();
    ffmpegRun(ffmpeg, [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'concat', '-safe', '0', '-i', path.join(framesDir, 'list.txt'),
      '-i', audioFile,
      '-map', '0:v', '-map', '1:a?',
      '-vf', 'fps=30,scale=1920:1080:flags=lanczos,format=yuv420p',
      '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-profile:v', 'high', '-level', '4.2', '-r', '30',
      '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
      '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2',
      '-movflags', '+faststart', '-shortest', out,
    ]);
    const info = probeMedia(ffmpeg, out);
    console.log(`  video ${lang}: ${info.duration.toFixed(2)}s ${info.width}x${info.height} ${info.videoCodec} ${info.fps}fps audio=${info.audioCodec || 'none'} ${(info.size / 1024 / 1024).toFixed(2)}MB (hud: score=${hud ? hud.score : '?'}, combo=${hud ? hud.combo : '?'})`);
    return { file: out, info, hud };
  } finally {
    try { await s.close(); } catch (e) { /* ignore */ }
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  }
}

// ---------------------------------------------------------------- main
async function main() {
  if (!fs.existsSync(GAME_ROOT)) throw new Error('dist-unpacked is missing — run `npm run build` first');
  const browser = await chromium.launch({
    executablePath: findBrowser(),
    headless: true,
    args: ['--no-sandbox', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--autoplay-policy=no-user-gesture-required', '--disable-frame-rate-limit', '--disable-gpu-vsync', '--enable-begin-frame-control', '--disable-features=CalculateNativeWinOcclusion'],
  });
  const server = await startServer({ mock: true, root: GAME_ROOT });
  const langs = LANG_FILTER === 'both' ? ['ru', 'en'] : [LANG_FILTER];
  try {
    const shotDesc = {};
    if (ONLY !== 'videos') {
      for (const lang of langs) {
        console.log(`Screenshots: desktop ${lang} (1920x1080)...`);
        shotDesc[`desktop-${lang}`] = await captureScreenshots({ browser, server, lang, touch: false });
        console.log(`Screenshots: mobile ${lang} (1080x1920)...`);
        shotDesc[`mobile-${lang}`] = await captureScreenshots({ browser, server, lang, touch: true });
      }
    }
    if (ONLY !== 'screenshots') {
      for (const lang of langs) {
        console.log(`Video: ${lang}...`);
        const v = await recordVideo({ browser, server, lang });
        shotDesc[`video-${lang}`] = v;
      }
    }
    // Merge with any previously captured data so partial runs (--lang/--only) keep the rest.
    const statePath = path.join(OUT_DIR, '.promo-kit-state.json');
    let prev = { shotDesc: {} };
    try { prev = JSON.parse(fs.readFileSync(statePath, 'utf8')); } catch (e) { /* first run */ }
    const merged = { shotDesc: { ...(prev.shotDesc || {}), ...shotDesc }, at: new Date().toISOString() };
    fs.writeFileSync(statePath, JSON.stringify(merged, null, 2));
    console.log('Promo kit capture done.');
  } finally {
    await browser.close();
    await server.close();
  }
}

main().catch((e) => { console.error('Promo kit failed:', e); process.exit(2); });