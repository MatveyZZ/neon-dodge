// NEON DODGE — renders store promo materials (icon, cover, screenshots) with headless Edge/Chromium.
// Everything is drawn procedurally by the game itself / by tools/qa/promo.html — no external assets.
// Run: node tools/promo_assets.js
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startServer } from './qa_server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PROMO_DIR = path.join(ROOT, 'promo');
const SHOTS_DIR = path.join(PROMO_DIR, 'screenshots');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findBrowser() {
  const candidates = [
    process.env.ND_BROWSER_PATH,
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  ].filter(Boolean);
  for (const c of candidates) if (fs.existsSync(c)) return c;
  throw new Error('No Chromium-based browser found (set ND_BROWSER_PATH)');
}

async function launchBrowser() {
  const exe = findBrowser();
  const port = 9711 + Math.floor(Math.random() * 200);
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nd-promo-'));
  const proc = spawn(exe, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--mute-audio',
    '--hide-scrollbars', '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    `--remote-debugging-port=${port}`, `--user-data-dir=${userDir}`, 'about:blank',
  ], { stdio: 'ignore' });
  let ok = false;
  for (let i = 0; i < 120 && !ok; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/json/version`); ok = r.ok; } catch (e) { /* wait */ }
    await sleep(100);
  }
  if (!ok) { try { proc.kill(); } catch (e) { /* ignore */ } throw new Error('Browser did not start'); }
  return {
    port,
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
      this.ws.addEventListener('error', () => rej(new Error('CDP socket error')));
    });
    this.ws.addEventListener('message', (ev) => {
      let m;
      try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (m.id) {
        const p = this.pending.get(m.id);
        if (p) { this.pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); }
      } else if (m.method) {
        const hs = this.handlers.get(m.method);
        if (hs) hs.forEach((h) => { try { h(m.params); } catch (e) { /* ignore */ } });
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => { this.pending.set(id, { res, rej }); this.ws.send(JSON.stringify({ id, method, params })); });
  }
  on(method, fn) { if (!this.handlers.has(method)) this.handlers.set(method, []); this.handlers.get(method).push(fn); }
  close() { try { this.ws.close(); } catch (e) { /* ignore */ } }
}

async function main() {
  fs.mkdirSync(SHOTS_DIR, { recursive: true });
  const server = await startServer({ mock: true });
  const browser = await launchBrowser();
  const target = await (await fetch(`http://127.0.0.1:${browser.port}/json/new?url=about:blank`, { method: 'PUT' })).json();
  const cdp = new CDP(target.webSocketDebuggerUrl);
  await cdp.ready;
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  const errors = [];
  cdp.on('Runtime.exceptionThrown', (p) => errors.push((p.exceptionDetails && p.exceptionDetails.text) || 'exception'));
  cdp.on('Runtime.consoleAPICalled', (p) => { if (p.type === 'error') errors.push('console.error'); });

  const evalJS = async (expression) => {
    const res = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (res.exceptionDetails) throw new Error(`eval failed: ${(res.exceptionDetails.exception && res.exceptionDetails.exception.description) || res.exceptionDetails.text}`);
    return res.result ? res.result.value : undefined;
  };
  const waitFor = async (fn, timeout, label) => {
    const start = Date.now();
    let last;
    while (Date.now() - start < timeout) {
      try { last = await fn(); if (last) return last; } catch (e) { last = e; }
      await sleep(90);
    }
    throw new Error(`Timeout: ${label} (${last && last.message ? last.message : last})`);
  };
  const setViewport = (width, height, dpr = 1) => cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile: false });
  const navigate = async (url) => { await cdp.send('Page.navigate', { url }); await sleep(150); };
  const shot = async (file) => {
    const res = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(file, Buffer.from(res.data, 'base64'));
    console.log(`  saved ${path.relative(ROOT, file)}`);
  };
  const mouseMove = (x, y) => cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  const clickXY = async (x, y) => {
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await sleep(25);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  };
  const clickSel = async (sel) => {
    const c = await evalJS(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    if (!c) throw new Error(`missing ${sel}`);
    await clickXY(c.x, c.y);
  };
  const getState = () => evalJS(`(() => {
    const q = window.__ND_QA__; const g = q.game; const p = g.getPlayer(); const hud = g.getHudState();
    return {
      mode: g.getMode(), screen: q.getScreen(), tutorial: g.getTutorial(), score: hud.score, time: hud.time,
      player: { x: p.x, y: p.y },
      tutorialOrbs: g.getCollectibles().orbs.map(o => ({ x: o.x, y: o.y })),
      hazards: g.getSpawner().hazards.map(h => ({ kind: h.kind, x: h.x === undefined ? null : h.x, y: h.y === undefined ? null : h.y, axis: h.axis || null, pos: h.pos === undefined ? null : h.pos, gapCenter: h.gapCenter === undefined ? null : h.gapCenter, gapStart: h.gapStart === undefined ? null : h.gapStart, gapEnd: h.gapEnd === undefined ? null : h.gapEnd, radius: h.radius || 0, age: h.age, warn: h.warn || 0 })),
      arena: g.getArena(),
    };
  })()`);
  const mouseToWorld = async (wx, wy) => {
    const p = await evalJS(`(() => { const c = document.getElementById('game-canvas'); const r = c.getBoundingClientRect(); const a = window.__ND_QA__.game.getArena(); const s = Math.min(r.width / a.w, r.height / a.h); const ox = (r.width - a.w * s) / 2, oy = (r.height - a.h * s) / 2; return { x: r.left + ox + ${Number(wx)} * s, y: r.top + oy + ${Number(wy)} * s }; })()`);
    await mouseMove(p.x, p.y);
  };
  const pilotTarget = (s) => {
    const { player, hazards, arena } = s;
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
      for (const d of [90, 160]) pts.push({ x: Math.min(arena.w - 50, Math.max(50, player.x + Math.cos(a) * d)), y: Math.min(arena.h - 50, Math.max(50, player.y + Math.sin(a) * d)) });
    }
    let best = null; let bestScore = -Infinity;
    for (const pt of pts) {
      let score = 0; let danger = false;
      for (const h of hazards) {
        if (h.kind === 'laser') {
          const coord = h.axis === 'h' ? pt.y : pt.x; const along = h.axis === 'h' ? pt.x : pt.y;
          if (Math.abs(coord - h.pos) < 95 && !(along > h.gapStart + 48 && along < h.gapEnd - 48)) { danger = true; break; }
          score += Math.min(300, Math.abs(coord - h.pos) + Math.abs(along - h.gapCenter)) * 0.01;
        } else {
          const r = h.kind === 'mine' ? 175 : h.kind === 'blade' ? 175 : h.kind === 'barrier' ? 160 : h.radius + 70;
          const dd = Math.hypot(pt.x - h.x, pt.y - h.y) - r;
          if (dd < 0) { danger = true; break; }
          score += Math.min(300, dd) * 0.01;
        }
      }
      if (danger) continue;
      score += Math.min(pt.x, pt.y, arena.w - pt.x, arena.h - pt.y, 150) * 0.01;
      if (score > bestScore) { bestScore = score; best = pt; }
    }
    return best || { x: arena.w * 0.5, y: arena.h * 0.5 };
  };
  const bootToMenu = async (url) => {
    await navigate(url);
    await waitFor(() => evalJS(`!!(window.__ND_QA__ && !document.getElementById('screen-menu').classList.contains('hidden'))`), 20000, 'boot to menu');
    await sleep(500);
  };

  try {
    console.log('Rendering icon and cover...');
    await setViewport(512, 512, 1);
    await navigate(`${server.url}/tools/qa/promo.html?kind=icon`);
    await sleep(450);
    await shot(path.join(PROMO_DIR, 'icon-512.png'));

    await setViewport(800, 470, 1);
    await navigate(`${server.url}/tools/qa/promo.html?kind=cover`);
    await sleep(450);
    await shot(path.join(PROMO_DIR, 'cover-800x470.png'));

    // ---------- Russian desktop set (1920x1080)
    console.log('Capturing RU screenshots (1920x1080)...');
    await setViewport(1920, 1080, 1);
    await cdp.send('Storage.clearDataForOrigin', { origin: server.url, storageTypes: 'local_storage' }).catch(() => {});
    await bootToMenu(`${server.url}/?qa=1&lang=ru`);
    await shot(path.join(SHOTS_DIR, 'ru-01-menu-1920x1080.png'));

    // Tutorial
    await clickSel('#btn-play');
    await waitFor(async () => { const s = await getState(); return s.mode === 'tutorial' && s.tutorial.step === 1; }, 5000, 'tutorial');
    await sleep(350);
    await shot(path.join(SHOTS_DIR, 'ru-02-tutorial-1920x1080.png'));
    // Complete tutorial with the pilot.
    let guard = Date.now();
    while (Date.now() - guard < 20000) {
      const s = await getState();
      if (s.tutorial.step !== 1) break;
      if (s.tutorialOrbs.length) await mouseToWorld(s.tutorialOrbs[0].x, s.tutorialOrbs[0].y);
      await sleep(70);
    }
    guard = Date.now();
    while (Date.now() - guard < 15000) {
      const s = await getState();
      if (s.tutorial.step !== 2) break;
      const laser = s.hazards.find((h) => h.kind === 'laser');
      if (laser) await mouseToWorld(laser.gapCenter, laser.pos);
      await sleep(60);
    }
    await clickSel('#btn-tut-next');
    await waitFor(async () => (await getState()).mode === 'run', 5000, 'run');
    // Play with the pilot, capture a busy gameplay frame and a laser frame.
    let gotBusy = false; let gotLaser = false;
    const runStart = Date.now();
    while (Date.now() - runStart < 45000 && !(gotBusy && gotLaser)) {
      const s = await getState();
      if (s.mode !== 'run') break;
      const tgt = pilotTarget(s);
      await mouseToWorld(tgt.x, tgt.y);
      const laser = s.hazards.find((h) => h.kind === 'laser' && h.age > 0.35 && h.age < h.warn + 0.4);
      if (!gotLaser && laser && s.time > 4) {
        gotLaser = true;
        await shot(path.join(SHOTS_DIR, 'ru-04-gameplay-laser-1920x1080.png'));
      }
      if (!gotBusy && s.hazards.length >= 2 && s.time > 6) {
        gotBusy = true;
        await shot(path.join(SHOTS_DIR, 'ru-03-gameplay-1920x1080.png'));
      }
      await sleep(55);
    }
    if (!gotBusy) {
      // Fallback: capture whatever is on screen after a few seconds of play.
      const s = await getState();
      if (s.mode === 'run') await shot(path.join(SHOTS_DIR, 'ru-03-gameplay-1920x1080.png'));
    }
    // Game over
    if ((await getState()).mode === 'run') {
      await evalJS(`window.__ND_QA__.game.endRun()`);
      await waitFor(() => evalJS(`!document.getElementById('overlay-gameover').classList.contains('hidden')`), 4000, 'gameover');
      await sleep(650);
      await shot(path.join(SHOTS_DIR, 'ru-05-gameover-1920x1080.png'));
      await clickSel('#btn-go-menu');
      await waitFor(async () => { const s = await getState(); return s.mode === 'idle' && s.screen === 'menu'; }, 4000, 'menu');
      await sleep(400);
    }
    // Leaderboard (world tab, mock entries)
    await clickSel('#btn-leaderboard');
    await waitFor(() => evalJS(`document.querySelectorAll('#lb-list .lb-row').length >= 4`), 6000, 'leaderboard rows');
    await sleep(350);
    await shot(path.join(SHOTS_DIR, 'ru-06-leaderboard-1920x1080.png'));
    await clickSel('#screen-leaderboard .btn-back');
    await waitFor(() => evalJS(`window.__ND_QA__.getScreen() === 'menu'`), 3000, 'menu');
    // Cosmetics
    await clickSel('#btn-cosmetics');
    await waitFor(() => evalJS(`window.__ND_QA__.getScreen() === 'cosmetics'`), 3000, 'cosmetics');
    await sleep(350);
    await shot(path.join(SHOTS_DIR, 'ru-07-cosmetics-1920x1080.png'));
    await clickSel('#screen-cosmetics .btn-back');
    await waitFor(() => evalJS(`window.__ND_QA__.getScreen() === 'menu'`), 3000, 'menu');
    // Settings
    await clickSel('#btn-settings');
    await waitFor(() => evalJS(`window.__ND_QA__.getScreen() === 'settings'`), 3000, 'settings');
    await sleep(300);
    await shot(path.join(SHOTS_DIR, 'ru-08-settings-1920x1080.png'));
    await clickSel('#screen-settings .btn-back');
    await waitFor(() => evalJS(`window.__ND_QA__.getScreen() === 'menu'`), 3000, 'menu');

    // ---------- English desktop gameplay (1280x720)
    console.log('Capturing EN screenshot (1280x720)...');
    await setViewport(1280, 720, 1);
    await cdp.send('Storage.clearDataForOrigin', { origin: server.url, storageTypes: 'local_storage' }).catch(() => {});
    await bootToMenu(`${server.url}/?qa=1&lang=en`);
    await shot(path.join(SHOTS_DIR, 'en-01-menu-1280x720.png'));
    await evalJS(`(() => { const s = window.__ND_QA__.getSave(); s.tutorialDone = true; window.__ND_QA__.game.startRun(); })()`);
    // startRun is invoked via the QA hook; the UI follows onRunStart.
    await waitFor(async () => (await getState()).mode === 'run', 4000, 'en run');
    let gotEn = false;
    const enStart = Date.now();
    while (Date.now() - enStart < 30000 && !gotEn) {
      const s = await getState();
      if (s.mode !== 'run') break;
      const tgt = pilotTarget(s);
      await mouseToWorld(tgt.x, tgt.y);
      if (s.hazards.length >= 2 && s.time > 5) {
        gotEn = true;
        await shot(path.join(SHOTS_DIR, 'en-02-gameplay-1280x720.png'));
      }
      await sleep(55);
    }
    if (!gotEn) console.log('  (EN gameplay frame skipped: no suitable moment)');
  } finally {
    cdp.close();
    await browser.close();
    await server.close();
  }
  if (errors.length) {
    console.log('Page errors during promo render:', errors.slice(0, 5).join(' | '));
    process.exit(1);
  }
  console.log('Promo assets done.');
}

main().catch((e) => { console.error('Promo render failed:', e); process.exit(2); });
