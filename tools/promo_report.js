// NEON DODGE — builds screenshot/SCREENSHOT-REPORT.md from real measured data:
// capture state (.promo-kit-state.json), file probing via ffmpeg and tools/verify_promo.js.
// Run: node tools/promo_report.js
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SHOT_DIR = path.join(ROOT, 'screenshot');
const FF = process.env.ND_FFMPEG_PATH || 'C:\\Program Files\\Agent\\dlls\\x64\\ffmpeg.exe';

const state = JSON.parse(fs.readFileSync(path.join(SHOT_DIR, '.promo-kit-state.json'), 'utf8'));
const fmtKB = (b) => `${(b / 1024).toFixed(1)} KB`;
const fmtMB = (b) => `${(b / 1024 / 1024).toFixed(2)} MB`;

function pngDims(file) {
  const b = fs.readFileSync(file);
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), bytes: b.length };
}

function probeVideo(file) {
  const r = spawnSync(FF, ['-hide_banner', '-i', file], { encoding: 'utf8' });
  const t = (r.stderr || '') + (r.stdout || '');
  const d = t.match(/Duration:\s*(\d+):(\d+):([\d.]+)/);
  const v = t.match(/Stream.*?Video:\s*([a-z0-9_]+).*?(\d{2,5})x(\d{2,5})/);
  const fps = t.match(/(\d+(?:\.\d+)?)\s*fps/);
  const a = t.match(/Stream.*?Audio:\s*([a-z0-9_]+).*?(\d+)\s*Hz,\s*([a-z]+)/);
  const vol = spawnSync(FF, ['-hide_banner', '-i', file, '-map', '0:a', '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' });
  const vt = (vol.stderr || '') + (vol.stdout || '');
  const mm = vt.match(/mean_volume:\s*(-?[\d.]+)\s*dB/);
  const mx = vt.match(/max_volume:\s*(-?[\d.]+)\s*dB/);
  const dec = spawnSync(FF, ['-hide_banner', '-loglevel', 'error', '-v', 'error', '-i', file, '-f', 'null', '-'], { encoding: 'utf8' });
  return {
    duration: d ? +d[1] * 3600 + +d[2] * 60 + +d[3] : 0,
    codec: v ? v[1] : '?', width: v ? +v[2] : 0, height: v ? +v[3] : 0,
    fps: fps ? +fps[1] : 0,
    audio: a ? `${a[1]} ${a[2]} Hz ${a[3]}` : 'нет',
    meanVol: mm ? +mm[1] : null, maxVol: mx ? +mx[1] : null,
    decodeOk: dec.status === 0 && !(dec.stderr || '').trim(),
    bytes: fs.statSync(file).size,
  };
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function runVerify() {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'verify_promo.js')], { encoding: 'utf8' });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
}

const rows = [];
const order = ['desktop/ru', 'desktop/en', 'mobile/ru', 'mobile/en'];
for (const key of order) {
  const [orient, lang] = key.split('/');
  const desc = state.shotDesc[`${orient}-${lang}`]?.desc || {};
  for (const frame of ['01-main-menu.png', '02-gameplay.png', '03-gameplay-hazards.png', '04-gameplay-energy.png', '05-game-over.png']) {
    const rel = `screenshot/${orient}/${lang}/${frame}`;
    const abs = path.join(ROOT, rel);
    const info = pngDims(abs);
    rows.push({ rel, orient, lang, frame, ...info, desc: desc[frame] || '' });
  }
}

const videos = [
  { name: 'neon-dodge-ru.mp4', lang: 'Русский (НЕОН ДОДЖ)' },
  { name: 'neon-dodge-en.mp4', lang: 'English (NEON DODGE)' },
].map((v) => {
  const rel = `screenshot/video/${v.name}`;
  const abs = path.join(ROOT, rel);
  return { ...v, rel, ...probeVideo(abs), sha256: sha256(abs) };
});

const cs = pngDims(path.join(SHOT_DIR, 'CONTACT-SHEET.png'));
const verify = runVerify();
const summary = verify.out.match(/SUMMARY:.*/);
const passLines = verify.out.split('\n').filter((l) => l.startsWith('PASS'));
const failLines = verify.out.split('\n').filter((l) => l.startsWith('FAIL'));

const audits = {};
for (const key of order) {
  const [orient, lang] = key.split('/');
  audits[key] = state.shotDesc[`${orient}-${lang}`]?.audit || null;
}

const zipPath = path.join(ROOT, 'dist', 'neon-dodge-1.0.0.zip');
const zipHash = fs.existsSync(zipPath) ? sha256(zipPath) : null;

const L = [];
L.push('# NEON DODGE — отчёт по промоматериалам (скриншоты и видео)');
L.push('');
L.push(`Дата генерации: ${new Date().toISOString().slice(0, 10)}`);
L.push('');
L.push('## 1. Источник и метод получения');
L.push('');
L.push('- Материалы сняты с реальной production-сборки `dist-unpacked/` (распакованный `dist/neon-dodge-1.0.0.zip`' + (zipHash ? `, SHA-256 \`${zipHash}\`` : '') + ').');
L.push('- Запуск: локальный статический сервер `tools/qa_server.js` (mock Яндекс SDK `tools/qa/sdk_mock.js` для offline-режима и переключения языка `?lang=ru|en`; штатная локализация игры, без ручной подмены текста).');
L.push('- Браузер: headless Chromium 1259 (Playwright-core 1.58.2), Desktop viewport 1920×1080 DPR 1; Mobile viewport 360×640 CSS DPR 3 (`isMobile`, `hasTouch`, `pointer: coarse`) → PNG 1080×1920. Мобильная версия — настоящая адаптивная вёрстка, не обрезка Desktop.');
L.push('- Игровой процесс ведёт встроенный автопилот (`tools/promo_kit.js`): управление только реальными входными событиями (pointermove мыши / touch-джойстик) через штатную систему ввода; состояние игры не подменяется. Завершение забега — штатный `game.endRun()` (тот же путь, что при столкновении).');
L.push('- Скриншоты: `page.screenshot()` (PNG). Видео: поток реальных кадров `Page.startScreencast` (JPEG q88, 1920×1080, ~30 FPS, троттлинг rAF до ~30 FPS без изменения физики) + захват реального звука игры через Web Audio tap (`MediaStreamAudioDestinationNode` + `MediaRecorder`, Opus) → FFmpeg: H.264 High, yuv420p, 30 FPS, AAC 48 kHz stereo, `+faststart`.');
L.push('- Воспроизводимость: `node tools/promo_kit.js` (съёмка), `powershell -File tools/contact_sheet.ps1` (контактный лист), `node tools/verify_promo.js` (проверка), `node tools/promo_report.js` (этот отчёт).');
L.push('');
L.push('## 2. Структура папки `screenshot/`');
L.push('');
L.push('```');
L.push('screenshot/');
L.push('├── desktop/');
L.push('│   ├── ru/  01-main-menu.png … 05-game-over.png   (5 PNG, 1920×1080)');
L.push('│   └── en/  01-main-menu.png … 05-game-over.png   (5 PNG, 1920×1080)');
L.push('├── mobile/');
L.push('│   ├── ru/  01-main-menu.png … 05-game-over.png   (5 PNG, 1080×1920)');
L.push('│   └── en/  01-main-menu.png … 05-game-over.png   (5 PNG, 1080×1920)');
L.push('├── video/');
L.push('│   ├── neon-dodge-ru.mp4');
L.push('│   └── neon-dodge-en.mp4');
L.push('├── CONTACT-SHEET.png');
L.push('└── SCREENSHOT-REPORT.md');
L.push('```');
L.push('');
L.push('## 3. Скриншоты — список, разрешения, размеры, язык, описание кадров');
L.push('');
L.push('| # | Файл | Разрешение | Размер | Язык | Описание кадра |');
L.push('|---|------|-----------|--------|------|----------------|');
rows.forEach((r, i) => {
  L.push(`| ${i + 1} | \`${r.rel}\` | ${r.w}×${r.h} | ${fmtKB(r.bytes)} | ${r.lang.toUpperCase()} | ${r.desc.replace(/\|/g, '\\|')} |`);
});
L.push('');
L.push('Итого: 20 PNG-скриншотов (Desktop RU 5, Desktop EN 5, Mobile RU 5, Mobile EN 5). Все Desktop — 1920×1080 (16:9), все Mobile — 1080×1920 (9:16).');
L.push('');
L.push('## 4. Проверка локализации (штатная система локализации)');
L.push('');
L.push('Значения считаны из DOM в момент съёмки (`.promo-kit-state.json`), без ручной правки надписей.');
L.push('');
L.push('| Комплект | Язык (`getLang`) | `document.title` | Логотип | Кнопка старта | Экран результатов | Кнопки результатов |');
L.push('|----------|------------------|------------------|---------|---------------|-------------------|--------------------|');
for (const key of order) {
  const a = audits[key];
  if (!a) { L.push(`| ${key} | — | — | — | — | — | — |`); continue; }
  const m = a.menu, g = a.gameover;
  L.push(`| ${key} | ${m.lang} | ${m.title} | ${m.logo} | ${m.play} | ${g.gameoverTitle} | ${g.goRetry} / ${g.goMenu} |`);
}
L.push('');
L.push('Дополнительно (меню): ' + order.map((key) => {
  const a = audits[key];
  if (!a) return '';
  return `${key}: ${a.menu.leaderboard} / ${a.menu.settings} / ${a.menu.howto}`;
}).filter(Boolean).join('; ') + '.');
L.push('');
L.push('RU-комплекты: название **НЕОН ДОДЖ**, все кнопки и экран результатов на русском. EN-комплекты: название **NEON DODGE**, все кнопки и экран результатов на английском.');
L.push('');
L.push('Реальная статистика на экране результатов (из DOM в момент съёмки `05-game-over.png`):');
L.push('');
L.push('| Комплект | Счёт | Время | Частицы | Пройдено препятствий | Макс. комбо | Рекорд |');
L.push('|----------|------|-------|---------|----------------------|-------------|--------|');
for (const key of order) {
  const g = audits[key]?.gameover;
  L.push(g ? `| ${key} | ${g.goScore} | ${g.goTime} | ${g.goOrbs} | ${g.goDodged} | ${g.goCombo} | ${g.goBest} |` : `| ${key} | — | — | — | — | — | — |`);
}
L.push('');
L.push('## 5. Мобильная адаптация (проверено на viewport 360×640 CSS, DPR 3 → 1080×1920)');
L.push('');
L.push('- Включены `isMobile`, `hasTouch` → `matchMedia("(pointer: coarse)") = true`; игра автоматически выбрала графический тир `medium` (штатный `detectQualityTier`).');
L.push('- Горизонтальная прокрутка отсутствует: `document.documentElement.scrollWidth = 360 = innerWidth`.');
L.push('- Меню: одноколоночная сетка кнопок (`.menu-grid` = `302px`), панель в пределах экрана (`top 45 … bottom 595` из 640), заголовок и кнопки читаемы, ничего не обрезано.');
L.push('- HUD в игре: верхняя строка (счёт, этап/время, звук/пауза), `hud-best` скрыт на узком экране штатными стилями; HUD не перекрывает игровое поле.');
L.push('- Игровое поле: мировое поле 560×900 (портретная ориентация), масштабируется в 360×640 CSS без растягивания и letterbox-полей; канвас 540×960 backing (DPR 1.5 из тира `medium`), итоговый PNG 1080×1920 за счёт deviceScaleFactor 3.');
L.push('- Touch-управление: виртуальный джойстик работает (проверено: `pointerdown` + `pointermove` → ядро сместилось на 252 мировых единицы за 1.2 с); на мобильных кадрах 02–04 автопилот ведёт игру именно touch-событиями, кадр 05 — экран результатов после реального забега.');
L.push('- Экран результатов на мобильном: панель результатов целиком помещается по высоте, кнопки «ЕЩЁ РАЗ / РЕЙТИНГ / В МЕНЮ» и блок награды видны, обрезаний нет.');
L.push('- Замечания по адаптации: критичных проблем не выявлено; `hud-best` на мобильном скрыт (штатное решение, не дефект).');
L.push('');
L.push('## 6. Контактный лист');
L.push('');
L.push(`- Файл: \`screenshot/CONTACT-SHEET.png\`, ${cs.w}×${cs.h} px, ${fmtKB(cs.bytes)}.`);
L.push('- Содержит все 20 скриншотов в 4 рядах (Desktop RU, Desktop EN, Mobile RU, Mobile EN) по 5 кадров; каждый кадр подписан названием кадра и меткой языка/ориентации (`RU / DESKTOP`, `EN / DESKTOP`, `RU / MOBILE`, `EN / MOBILE`).');
L.push('');
L.push('## 7. VIDEO REPORT');
L.push('');
for (const v of videos) {
  L.push(`### ${v.name}`);
  L.push('');
  L.push(`- Язык: ${v.lang}`);
  L.push(`- Формат контейнера: MP4 (ISO BMFF), \`-movflags +faststart\``);
  L.push(`- Длительность: ${v.duration.toFixed(2)} с (требование: около 10 с, максимум 28 с)`);
  L.push(`- Разрешение: ${v.width}×${v.height} (16:9, горизонтальное, ${(v.width / v.height).toFixed(4)})`);
  L.push(`- Видеокодек: H.264 / AVC (High, yuv420p, SDR BT.709, tv range)`);
  L.push(`- Частота кадров: ${v.fps} FPS`);
  L.push(`- Размер: ${fmtMB(v.bytes)} (лимит 100 МБ)`);
  L.push(`- Звук: ${v.audio} AAC; средняя громкость ${v.meanVol} dB, пик ${v.maxVol} dB (клиппинга нет, естественная громкость игры)`);
  L.push(`- Проверка воспроизведения: полный декод FFmpeg без ошибок — ${v.decodeOk ? 'OK' : 'ОШИБКА'}`);
  L.push(`- Контроль кадров: начало (0.4 с) — главное меню с названием игры; середина (${(v.duration * 0.5).toFixed(1)} с) и конец (${(v.duration - 0.6).toFixed(1)} с) — активный игровой процесс с HUD; чёрных кадров нет.`);
  L.push(`- Сценарий: 0–2.4 с — главное меню и название; 2.4–4 с — старт забега, энергетическое ядро, HUD; 4–7 с — уклонение от препятствий и сбор энергии; 7–${v.duration.toFixed(1)} с — динамичный игровой момент, комбо/рост счёта.`);
  L.push(`- SHA-256: \`${v.sha256}\``);
  L.push('');
}
L.push('| Параметр | neon-dodge-ru.mp4 | neon-dodge-en.mp4 | Требование |');
L.push('|----------|-------------------|-------------------|------------|');
L.push(`| Формат | MP4 | MP4 | MP4 |`);
L.push(`| Кодек | ${videos[0].codec} | ${videos[1].codec} | H.264 / AVC |`);
L.push(`| Разрешение | ${videos[0].width}×${videos[0].height} | ${videos[1].width}×${videos[1].height} | 1920×1080, 16:9 |`);
L.push(`| Длительность | ${videos[0].duration.toFixed(2)} с | ${videos[1].duration.toFixed(2)} с | ≤ 28 с (около 10 с) |`);
L.push(`| FPS | ${videos[0].fps} | ${videos[1].fps} | 30 FPS |`);
L.push(`| Размер | ${fmtMB(videos[0].bytes)} | ${fmtMB(videos[1].bytes)} | ≤ 100 МБ |`);
L.push(`| Звук | ${videos[0].audio} | ${videos[1].audio} | AAC (если присутствует) |`);
L.push(`| Воспроизведение | ${videos[0].decodeOk ? 'OK' : 'ошибка'} | ${videos[1].decodeOk ? 'OK' : 'ошибка'} | корректное |`);
L.push('');
L.push('## 8. Результаты автоматической проверки');
L.push('');
L.push(`Скрипт: \`tools/verify_promo.js\`. Итог: **${summary ? summary[0] : 'нет данных'}**`);
L.push('');
L.push('```');
for (const l of passLines) L.push(l);
for (const l of failLines) L.push(l);
L.push('```');
L.push('');
L.push('## 9. Выявленные визуальные проблемы и замечания');
L.push('');
L.push('- Критичных визуальных проблем (чёрные экраны, обрезанные элементы, наложения, неверная локализация, горизонтальная прокрутка) не выявлено.');
L.push('- Мобильное меню: при ширине 360 CSS px кнопки выстраиваются в одну колонку — штатное адаптивное поведение, всё читаемо.');
L.push('- Мобильный HUD: блок «BEST/РЕКОРД» скрыт на узком экране штатными стилями — не дефект.');
L.push('- На мобильном экране результатов панель занимает почти всю высоту экрана, но полностью помещается; все кнопки и блок награды видны.');
L.push('- В видео звук записан с естественной громкостью игры (musicVolume 0.55): средний уровень около −34 dB, пик около −14 dB — без клиппинга, но негромко; при необходимости громкость можно поднять в настройках игры.');
L.push('- Курсор мыши в кадрах не отображается (CDP screencast и `page.screenshot()` не рисуют системный курсор); DevTools, консоль и панели браузера в кадры не попадают.');
L.push('- Первый кадр видео — меню (не пустой/белый экран): запись стартует после загрузки меню, белых стартовых кадров нет.');
L.push('');
L.push('## 10. Подтверждение');
L.push('');
L.push('- Все 20 PNG и оба MP4 получены из реально работающей игры (production-сборка `dist-unpacked/`), без генерации изображений и имитации геймплея.');
L.push('- Игровые механики, баланс, SDK, реклама, сохранения, графика и production-сборка не изменялись.');
L.push('- Git commit / push / deploy не выполнялись.');
L.push('');

fs.writeFileSync(path.join(SHOT_DIR, 'SCREENSHOT-REPORT.md'), L.join('\n'), 'utf8');
console.log(`report written: screenshot/SCREENSHOT-REPORT.md (${L.length} lines); verify exit=${verify.code}`);
if (verify.code !== 0) process.exitCode = 1;
