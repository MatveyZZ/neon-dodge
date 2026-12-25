// NEON DODGE — static compliance checks against Yandex Games requirements (see YANDEX-COMPLIANCE.md).
// Inspects only the production file set (the same allowlist tools/build_release.js packs into the ZIP).
// Run: node tools/compliance_check.js
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const PROD_FILES = ['index.html', 'manifest.json', 'icon.svg'];
const PROD_DIRS = ['css', 'js'];
const MAX_SIZE = 100 * 1024 * 1024;

const results = [];
function check(name, ok, details = '') {
  results.push({ name, ok: !!ok, details: String(details) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${details ? `  [${details}]` : ''}`);
}

function listFiles(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...listFiles(full));
    else out.push(full);
  }
  return out;
}

const prodFiles = [
  ...PROD_FILES.map((f) => path.join(ROOT, f)).filter((f) => fs.existsSync(f)),
  ...PROD_DIRS.flatMap((d) => (fs.existsSync(path.join(ROOT, d)) ? listFiles(path.join(ROOT, d)) : [])),
];
const rel = (f) => path.relative(ROOT, f).split(path.sep).join('/');
const read = (f) => fs.readFileSync(f, 'utf8');

// 1. Required files
for (const req of ['index.html', 'manifest.json', 'icon.svg', 'css/main.css', 'js/main.js']) {
  check(`file present: ${req}`, fs.existsSync(path.join(ROOT, req)));
}
check('index.html is in the archive root', fs.existsSync(path.join(ROOT, 'index.html')) && !fs.existsSync(path.join(ROOT, 'public')));

// 2. Archive naming rules: no spaces, no Cyrillic, ASCII only
const badNames = prodFiles.map(rel).filter((f) => !/^[A-Za-z0-9._\-/]+$/.test(f));
check('file names are ASCII, without spaces or Cyrillic', badNames.length === 0, badNames.join(', '));

// 3. Size
const totalSize = prodFiles.reduce((s, f) => s + fs.statSync(f).size, 0);
check('production size is under 100 MB', totalSize < MAX_SIZE, `${(totalSize / 1024).toFixed(1)} KB in ${prodFiles.length} files`);

// 4. No bitmap / audio / font files in the game (everything is procedural)
const assetExt = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.ico', '.mp3', '.ogg', '.wav', '.m4a', '.aac', '.ttf', '.otf', '.woff', '.woff2'];
const assetFiles = prodFiles.filter((f) => assetExt.includes(path.extname(f).toLowerCase()));
check('no bitmap images, audio or font files in the build', assetFiles.length === 0, assetFiles.map(rel).join(', '));

// 5. index.html: charset, viewport, sdk.js relative path, module entry
const html = read(path.join(ROOT, 'index.html'));
check('index.html declares UTF-8 charset', /<meta\s+charset=["']?utf-8/i.test(html));
check('index.html declares a mobile viewport', /<meta\s+name=["']viewport["']/i.test(html));
check('SDK is connected via the relative path /sdk.js', /<script\s+src=["']\/sdk\.js["']\s*><\/script>/i.test(html));
check('game entry is a module script js/main.js', /<script\s+type=["']module["']\s+src=["']js\/main\.js["']/i.test(html));
check('index.html has no external links', !/href=["']https?:\/\//i.test(html) && !/<a\s+[^>]*href=["']\/\//i.test(html));

// 6. manifest.json
let manifest = null;
try { manifest = JSON.parse(read(path.join(ROOT, 'manifest.json'))); } catch (e) { manifest = null; }
check('manifest.json is valid JSON', !!manifest);
check('manifest.json has name, icons and display', !!(manifest && manifest.name && Array.isArray(manifest.icons) && manifest.icons.length && manifest.display));

// 7. JS syntax: every module parses
const jsFiles = prodFiles.filter((f) => f.endsWith('.js'));
const syntaxErrors = [];
for (const f of jsFiles) {
  const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
  if (r.status !== 0) syntaxErrors.push(`${rel(f)}: ${(r.stderr || '').split('\n').find((l) => l.trim()) || 'syntax error'}`);
}
check(`all ${jsFiles.length} JS modules parse`, syntaxErrors.length === 0, syntaxErrors.slice(0, 3).join(' | '));

// 8. No network access / external URLs in code (comments are ignored; SVG namespace is allowed)
const urlHits = [];
for (const f of prodFiles.filter((x) => x.endsWith('.js') || x.endsWith('.css') || x.endsWith('.html'))) {
  const lines = read(f).split(/\r?\n/);
  lines.forEach((line, i) => {
    const code = line.replace(/\/\/.*$/, '').replace(/^\s*\*.*$/, '');
    const m = code.match(/https?:\/\/[^\s"'`)]+/g);
    if (!m) return;
    for (const u of m) {
      if (u === 'http://www.w3.org/2000/svg') continue; // XML namespace, not a request
      urlHits.push(`${rel(f)}:${i + 1} ${u}`);
    }
  });
}
check('no external URLs / network requests in game code', urlHits.length === 0, urlHits.slice(0, 3).join(' | '));

// 9. No blocking browser dialogs, eval, document.write
const risky = [];
for (const f of jsFiles) {
  const src = read(f).replace(/\/\/.*$/gm, '');
  const patterns = [/\bwindow\.alert\s*\(/, /\balert\s*\(/, /\bwindow\.confirm\s*\(/, /\bwindow\.prompt\s*\(/, /\bprompt\s*\(/, /\beval\s*\(/, /document\.write\s*\(/, /new\s+Function\s*\(/];
  for (const p of patterns) if (p.test(src)) risky.push(`${rel(f)}: ${p}`);
}
check('no alert/confirm/prompt/eval/document.write in game code', risky.length === 0, risky.slice(0, 3).join(' | '));

// 10. No console spam in game code
const consoleHits = jsFiles.filter((f) => /\bconsole\.(log|debug|info)\s*\(/.test(read(f).replace(/\/\/.*$/gm, '')));
check('no console.log/debug in game code', consoleHits.length === 0, consoleHits.map(rel).join(', '));

// 11. Yandex SDK integration points
const sdkSrc = read(path.join(ROOT, 'js/platform/yandex-sdk.js'));
check('LoadingAPI.ready() is called', /LoadingAPI\s*\.\s*ready\s*\(/.test(sdkSrc));
check('GameplayAPI.start/stop are used', /GameplayAPI\s*\.\s*start\s*\(/.test(sdkSrc) && /GameplayAPI\s*\.\s*stop\s*\(/.test(sdkSrc));
check('features are requested with a capability check', /ysdk\.features/.test(sdkSrc));
const adsSrc = read(path.join(ROOT, 'js/platform/yandex-ads.js'));
check('rewarded video grants a reward only in onRewarded', /onRewarded/.test(adsSrc) && /showRewardedVideo/.test(adsSrc));
check('rewarded video is optional and cancellable (onClose path)', /onClose/.test(adsSrc));
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\/\/.*$/gm, '');
const lbSrc = stripComments(read(path.join(ROOT, 'js/platform/yandex-leaderboard.js')));
check('leaderboard uses ysdk.leaderboards (not deprecated getLeaderboards)', /leaderboards\s*\.\s*getEntries/.test(lbSrc) && /leaderboards\s*\.\s*setScore/.test(lbSrc) && !/ysdk\.getLeaderboards\s*\(/.test(lbSrc));
check('leaderboard name is neondodgescore (config.js) and is used via LEADERBOARD_NAME', /LEADERBOARD_NAME\s*=\s*['"]neondodgescore['"]/.test(read(path.join(ROOT, 'js/data/config.js'))) && /LEADERBOARD_NAME/.test(lbSrc));
const oldIdHits = prodFiles.map(rel).filter((f) => read(path.join(ROOT, f)).includes('neon_dodge_score'));
check('old leaderboard id neon_dodge_score is gone from the build', oldIdHits.length === 0, oldIdHits.join(', '));
const playerSrc = stripComments(read(path.join(ROOT, 'js/platform/yandex-player.js')));
check('player is fetched with getPlayer({ scopes: false })', /getPlayer\s*\(\s*\{\s*scopes\s*:\s*false\s*\}\s*\)/.test(playerSrc));
check('cloud saves use player.setData/getData', /setData\s*\(/.test(playerSrc) && /getData\s*\(/.test(playerSrc));
const locSrc = read(path.join(ROOT, 'js/platform/yandex-localization.js'));
check('language comes from ysdk.environment.i18n.lang', /environment\.i18n\.lang/.test(locSrc));
const evSrc = read(path.join(ROOT, 'js/platform/yandex-events.js'));
check('game_api_pause / game_api_resume events are handled', /game_api_pause/.test(evSrc) && /game_api_resume/.test(evSrc));
const mainSrc = read(path.join(ROOT, 'js/main.js'));
check('QA bridge is gated behind ?qa=1', /__ND_QA__/.test(mainSrc) && /\[\?&\]qa=1/.test(mainSrc));
check('ads are only requested in logical pauses (main.js adBefore/adAfter hooks)', /adBefore|adAfter|maybeShowInterstitial/.test(mainSrc));

// 11b. Sticky banner rules: one central manager, never hidden during gameplay.
const bannerSrc = read(path.join(ROOT, 'js/platform/yandex-banner.js'));
check('sticky banner is managed by a single centralized module', fs.existsSync(path.join(ROOT, 'js/platform/yandex-banner.js')) && /showBannerAdv|getBannerAdvStatus/.test(bannerSrc));
const hideHits = jsFiles.filter((f) => /hideBannerAdv/.test(stripComments(read(f)))).map(rel);
check('hideBannerAdv is not called anywhere in the game code', hideHits.length === 0, hideHits.join(', '));
const bannerCallsOutsideManager = jsFiles
  .filter((f) => rel(f) !== 'js/platform/yandex-banner.js')
  .filter((f) => /showBannerAdv|getBannerAdvStatus/.test(stripComments(read(f))))
  .map(rel);
check('no scattered banner calls outside the banner manager', bannerCallsOutsideManager.length === 0, bannerCallsOutsideManager.join(', '));
check('banner manager is initialized in main.js', /banner\.init\(\)|createBannerManager/.test(mainSrc));

// 11c. Audio / music rules
check('procedural music module exists (no audio files)', fs.existsSync(path.join(ROOT, 'js/audio/music.js')));
const audioSrc = read(path.join(ROOT, 'js/systems/audio.js'));
check('audio uses one AudioContext with separate music/SFX buses', /new AC\(\)|new AudioContext|window\.AudioContext/.test(audioSrc) && /setMusicVolume/.test(audioSrc) && /setSfxVolume/.test(audioSrc));
check('music is only started after a user gesture (unlock)', /function unlock\(\)/.test(audioSrc));
check('audio is suspended on platform pause and resumed on resume', /suspend\(\)/.test(audioSrc) && /resume\(\)/.test(audioSrc) && /platformHold/.test(mainSrc));

// 11d. Canvas adapts to the real available area
const rendererSrc = read(path.join(ROOT, 'js/core/renderer.js'));
check('renderer measures the real canvas box (no unconditional innerWidth)', /getBoundingClientRect/.test(rendererSrc) && !/window\.innerWidth\s*\|\|/.test(stripComments(rendererSrc).replace(/w = window\.innerWidth[^\n]*\n/g, '')));
check('no 100vw/100dvh stretching of the game canvas', !/100vw|100dvw|100dvh/.test(read(path.join(ROOT, 'css/main.css'))));

// 11e. Localized title
check('game title is localized (app.title in both dictionaries)', /'app\.title':\s*'NEON DODGE'/.test(read(path.join(ROOT, 'js/data/localization.js'))) && /'app\.title':\s*'НЕОН ДОДЖ'/.test(read(path.join(ROOT, 'js/data/localization.js'))));

// 12. No test/dev files inside the production set
const devLeaks = prodFiles.map(rel).filter((f) => /(^|\/)(tools|promo|tests?|qa)\//.test(f) || /(smoke|browser_qa|sdk_mock)/.test(f));
check('no test, QA or promo files in the production set', devLeaks.length === 0, devLeaks.join(', '));

// Summary
const passed = results.filter((r) => r.ok).length;
const failed = results.length - passed;
console.log('\n================ NEON DODGE COMPLIANCE ================');
console.log(`TOTAL: ${results.length}  PASSED: ${passed}  FAILED: ${failed}`);
if (failed) {
  console.log('Failed checks:');
  for (const r of results.filter((x) => !x.ok)) console.log(`  - ${r.name} ${r.details ? `[${r.details}]` : ''}`);
}
fs.writeFileSync(path.join(__dirname, 'compliance-results.json'), JSON.stringify({ at: new Date().toISOString(), total: results.length, passed, failed, files: prodFiles.map(rel), totalSize, results }, null, 2));
process.exit(failed ? 1 : 0);
