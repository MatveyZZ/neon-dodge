// NEON DODGE — promo kit verification (screenshots, videos, contact sheet, localization audit).
// Dependency-free (node built-ins + ffmpeg for decoding). Exit code 0 = all checks passed.
// Run: node tools/verify_promo.js
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SHOT_DIR = path.join(ROOT, 'screenshot');

function findFfmpeg() {
  const candidates = [process.env.ND_FFMPEG_PATH, 'C:\\Program Files\\Agent\\dlls\\x64\\ffmpeg.exe', 'ffmpeg', '/usr/bin/ffmpeg'].filter(Boolean);
  for (const c of candidates) {
    try { if (spawnSync(c, ['-version'], { stdio: 'ignore' }).status === 0) return c; } catch (e) { /* next */ }
  }
  throw new Error('ffmpeg not found (set ND_FFMPEG_PATH)');
}
const FF = findFfmpeg();

const results = [];
let failed = 0;
function check(group, name, ok, detail = '') {
  results.push({ group, name, ok: !!ok, detail });
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  [${group}] ${name}${detail ? ' — ' + detail : ''}`);
}

function pngInfo(file) {
  const b = fs.readFileSync(file);
  const sig = b.subarray(0, 8).toString('hex');
  const isPng = sig === '89504e470d0a1a0a';
  const w = isPng ? b.readUInt32BE(16) : 0;
  const h = isPng ? b.readUInt32BE(20) : 0;
  // Decode to a small RGB raster with ffmpeg for content checks (openable / not black / not empty).
  const r = spawnSync(FF, ['-hide_banner', '-loglevel', 'error', '-i', file, '-vf', 'scale=96:-1,format=rgb24', '-f', 'rawvideo', '-'], { maxBuffer: 64 * 1024 * 1024 });
  let mean = 0, max = 0, uniq = 0, n = 0;
  if (r.status === 0 && r.stdout && r.stdout.length) {
    const px = r.stdout;
    const set = new Set();
    for (let i = 0; i < px.length; i += 3) {
      const L = (px[i] + px[i + 1] + px[i + 2]) / 3;
      mean += L; n++;
      if (L > max) max = L;
      set.add((px[i] >> 4) << 8 | (px[i + 1] >> 4) << 4 | (px[i + 2] >> 4));
    }
    mean /= n; uniq = set.size;
  }
  return { bytes: b.length, isPng, w, h, decoded: r.status === 0 && n > 0, mean, max, uniq };
}

// Samples of a video: mean brightness + "HUD strip" brightness (top 9% of the frame) + audio stream.
function videoInfo(file) {
  const meta = spawnSync(FF, ['-hide_banner', '-i', file], { encoding: 'utf8' });
  const text = (meta.stderr || '') + (meta.stdout || '');
  const durM = text.match(/Duration:\s*(\d+):(\d+):([\d.]+)/);
  const duration = durM ? +durM[1] * 3600 + +durM[2] * 60 + +durM[3] : 0;
  const vM = text.match(/Stream.*?Video:\s*([a-z0-9_]+).*?(\d{2,5})x(\d{2,5})/);
  const fpsM = text.match(/(\d+(?:\.\d+)?)\s*fps/);
  const aM = text.match(/Stream.*?Audio:\s*([a-z0-9_]+).*?(\d+)\s*Hz,\s*([a-z]+)/);
  const size = fs.statSync(file).size;
  const container = text.match(/Input #0, ([a-z0-9,]+)/);
  // Full decode pass: catches corrupted frames (non-zero exit / error lines).
  const dec = spawnSync(FF, ['-hide_banner', '-loglevel', 'error', '-v', 'error', '-i', file, '-f', 'null', '-'], { encoding: 'utf8' });
  const decErr = (dec.stderr || '').trim();
  // Volume of the audio track (if any).
  let meanVol = null, maxVol = null;
  if (aM) {
    const vol = spawnSync(FF, ['-hide_banner', '-i', file, '-map', '0:a', '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' });
    const vt = (vol.stderr || '') + (vol.stdout || '');
    const mm = vt.match(/mean_volume:\s*(-?[\d.]+)\s*dB/);
    const mx = vt.match(/max_volume:\s*(-?[\d.]+)\s*dB/);
    meanVol = mm ? +mm[1] : null; maxVol = mx ? +mx[1] : null;
  }
  return {
    bytes: size, container: container ? container[1] : '', duration,
    videoCodec: vM ? vM[1] : null, width: vM ? +vM[2] : 0, height: vM ? +vM[3] : 0,
    fps: fpsM ? +fpsM[1] : 0,
    audioCodec: aM ? aM[1] : null, audioHz: aM ? +aM[2] : 0, audioCh: aM ? aM[3] : '',
    decoded: dec.status === 0 && decErr === '', decodeErr: decErr.slice(0, 200), meanVol, maxVol,
  };
}

// Frame samples from a video (time in seconds) → mean brightness + top-strip bright pixel ratio.
function videoSample(file, ss) {
  const r = spawnSync(FF, ['-hide_banner', '-loglevel', 'error', '-ss', String(ss), '-i', file, '-frames:v', '1', '-vf', 'scale=160:-1,format=rgb24', '-f', 'rawvideo', '-'], { maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0 || !r.stdout || !r.stdout.length) return null;
  const b = r.stdout; const W = 160, H = Math.floor(b.length / (W * 3));
  let sum = 0, n = 0, hud = 0, hudN = 0;
  const y1 = Math.floor(H * 0.09);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 3;
      const L = (b[o] + b[o + 1] + b[o + 2]) / 3;
      sum += L; n++;
      if (y > 0 && y < y1) { if (L > 130) hud++; hudN++; }
    }
  }
  return { mean: sum / n, hudPct: (hud / hudN) * 100 };
}

function main() {
  console.log('NEON DODGE — promo kit verification\n');
  // ---------- structure
  const expected = [];
  for (const orient of ['desktop', 'mobile']) {
    for (const lang of ['ru', 'en']) {
      for (const frame of ['01-main-menu', '02-gameplay', '03-gameplay-hazards', '04-gameplay-energy', '05-game-over']) {
        expected.push({ orient, lang, frame, rel: `screenshot/${orient}/${lang}/${frame}.png` });
      }
    }
  }
  const stateFile = path.join(SHOT_DIR, '.promo-kit-state.json');
  const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : { shotDesc: {} };

  // ---------- screenshots
  let pngCount = 0;
  const shotRows = [];
  for (const e of expected) {
    const abs = path.join(ROOT, e.rel);
    const exists = fs.existsSync(abs);
    check('files', e.rel, exists);
    if (!exists) continue;
    pngCount++;
    const info = pngInfo(abs);
    const wantW = e.orient === 'desktop' ? 1920 : 1080;
    const wantH = e.orient === 'desktop' ? 1080 : 1920;
    check('png', `${e.rel} format`, info.isPng, 'PNG signature');
    check('png', `${e.rel} size`, info.w === wantW && info.h === wantH, `${info.w}x${info.h} (expected ${wantW}x${wantH})`);
    check('png', `${e.rel} decodable`, info.decoded && info.bytes > 20000, `${Math.round(info.bytes / 1024)} KB`);
    check('png', `${e.rel} not black/empty`, info.mean > 8 && info.max > 90 && info.uniq >= 24, `mean=${info.mean.toFixed(1)} max=${info.max.toFixed(0)} colors=${info.uniq}`);
    shotRows.push({ ...e, ...info });
  }
  check('count', 'total PNG screenshots', pngCount === 20, `${pngCount}/20`);
  for (const orient of ['desktop', 'mobile']) for (const lang of ['ru', 'en']) {
    const n = expected.filter((e) => e.orient === orient && e.lang === lang && fs.existsSync(path.join(ROOT, e.rel))).length;
    check('count', `${orient} ${lang}`, n === 5, `${n}/5`);
  }

  // ---------- localization audit (from the capture session, real DOM text)
  const langExpect = {
    ru: { title: 'НЕОН ДОДЖ', play: 'ИГРАТЬ', leaderboard: 'РЕЙТИНГ', settings: 'НАСТРОЙКИ', gameoverTitle: 'ИГРА ОКОНЧЕНА', goRetry: 'ЕЩЁ РАЗ', goMenu: 'В МЕНЮ' },
    en: { title: 'NEON DODGE', play: 'PLAY', leaderboard: 'LEADERBOARD', settings: 'SETTINGS', gameoverTitle: 'GAME OVER', goRetry: 'RETRY', goMenu: 'MENU' },
  };
  for (const orient of ['desktop', 'mobile']) for (const lang of ['ru', 'en']) {
    const audit = state.shotDesc[`${orient}-${lang}`] && state.shotDesc[`${orient}-${lang}`].audit;
    if (!audit) { check('locale', `${orient} ${lang} audit`, false, 'no audit data'); continue; }
    const exp = langExpect[lang];
    const bad = Object.entries(exp).filter(([k, v]) => audit.menu[k] !== v && audit.gameover[k] !== v).map(([k]) => k);
    check('locale', `${orient} ${lang} UI language`, audit.menu.lang === lang && bad.length === 0, bad.length ? `mismatch: ${bad.join(', ')}` : `title="${audit.menu.title}", play="${audit.menu.play}", gameover="${audit.gameover.gameoverTitle}"`);
    const go = audit.gameover;
    const statsOk = Number(go.goScore) > 0 && Number(go.goTime.replace('s', '')) > 0 && Number(go.goBest) >= Number(go.goScore);
    check('locale', `${orient} ${lang} game over stats`, statsOk, `score=${go.goScore} time=${go.goTime} orbs=${go.goOrbs} dodged=${go.goDodged} maxCombo=${go.goCombo} best=${go.goBest}`);
  }

  // ---------- videos
  const videoExpect = ['neon-dodge-ru.mp4', 'neon-dodge-en.mp4'];
  const videoRows = [];
  for (const name of videoExpect) {
    const rel = `screenshot/video/${name}`;
    const abs = path.join(ROOT, rel);
    const exists = fs.existsSync(abs);
    check('files', rel, exists);
    if (!exists) continue;
    const v = videoInfo(abs);
    check('video', `${name} container MP4`, v.container.includes('mp4'), v.container);
    check('video', `${name} codec H.264`, v.videoCodec === 'h264', v.videoCodec || 'none');
    check('video', `${name} resolution`, v.width === 1920 && v.height === 1080, `${v.width}x${v.height}`);
    check('video', `${name} aspect 16:9`, Math.abs(v.width / v.height - 16 / 9) < 0.01, `${(v.width / v.height).toFixed(4)}`);
    check('video', `${name} FPS 30`, Math.abs(v.fps - 30) < 0.5, `${v.fps} fps`);
    check('video', `${name} duration <= 28s`, v.duration > 0 && v.duration <= 28, `${v.duration.toFixed(2)} s`);
    check('video', `${name} duration ~10-12s`, v.duration >= 9 && v.duration <= 13, `${v.duration.toFixed(2)} s`);
    check('video', `${name} size <= 100 MB`, v.bytes <= 100 * 1024 * 1024, `${(v.bytes / 1024 / 1024).toFixed(2)} MB`);
    check('video', `${name} decodes end-to-end`, v.decoded, v.decodeErr || 'no errors');
    check('video', `${name} audio AAC`, v.audioCodec === 'aac' && v.audioHz === 48000, `${v.audioCodec || 'none'} ${v.audioHz}Hz ${v.audioCh}`);
    check('video', `${name} audio not silent/clipped`, v.maxVol !== null && v.maxVol > -40 && v.maxVol <= -0.1, `mean=${v.meanVol} dB, max=${v.maxVol} dB`);
    // Frame content samples: start (menu), middle (gameplay), end (gameplay).
    const s0 = videoSample(abs, 0.4);
    const sMid = videoSample(abs, v.duration * 0.5);
    const sEnd = videoSample(abs, v.duration - 0.6);
    check('video', `${name} start frame is menu (no HUD)`, s0 && s0.mean > 8 && s0.hudPct < 1.0, s0 ? `mean=${s0.mean.toFixed(1)} hudStrip=${s0.hudPct.toFixed(2)}%` : 'no frame');
    check('video', `${name} middle frame is gameplay (HUD)`, sMid && sMid.mean > 8 && sMid.hudPct > 0.3, sMid ? `mean=${sMid.mean.toFixed(1)} hudStrip=${sMid.hudPct.toFixed(2)}%` : 'no frame');
    check('video', `${name} end frame is gameplay (no black)`, sEnd && sEnd.mean > 8, sEnd ? `mean=${sEnd.mean.toFixed(1)} hudStrip=${sEnd.hudPct.toFixed(2)}%` : 'no frame');
    videoRows.push({ name, ...v, samples: { start: s0, mid: sMid, end: sEnd } });
  }
  check('count', 'total MP4 videos', videoRows.length === 2, `${videoRows.length}/2`);

  // ---------- contact sheet
  const cs = path.join(SHOT_DIR, 'CONTACT-SHEET.png');
  if (fs.existsSync(cs)) {
    const info = pngInfo(cs);
    check('contact-sheet', 'CONTACT-SHEET.png is PNG', info.isPng, `${info.w}x${info.h}`);
    check('contact-sheet', 'CONTACT-SHEET.png decodable', info.decoded && info.bytes > 50000, `${Math.round(info.bytes / 1024)} KB`);
    check('contact-sheet', 'CONTACT-SHEET.png not empty', info.mean > 8 && info.uniq >= 24, `mean=${info.mean.toFixed(1)} colors=${info.uniq}`);
  } else {
    check('contact-sheet', 'CONTACT-SHEET.png exists', false, 'missing');
  }

  // ---------- report
  check('docs', 'SCREENSHOT-REPORT.md exists', fs.existsSync(path.join(SHOT_DIR, 'SCREENSHOT-REPORT.md')));
  if (fs.existsSync(path.join(SHOT_DIR, 'SCREENSHOT-REPORT.md'))) {
    const md = fs.readFileSync(path.join(SHOT_DIR, 'SCREENSHOT-REPORT.md'), 'utf8');
    check('docs', 'report has VIDEO REPORT section', /VIDEO REPORT/i.test(md));
  }

  // ---------- summary
  const passed = results.length - failed;
  console.log(`\nSUMMARY: ${passed}/${results.length} checks passed, ${failed} failed`);
  if (failed) process.exit(1);
}

main();
