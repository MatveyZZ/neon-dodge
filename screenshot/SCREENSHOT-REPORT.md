# NEON DODGE — отчёт по промоматериалам (скриншоты и видео)

Дата генерации: 2026-12-25

## 1. Источник и метод получения

- Материалы сняты с реальной production-сборки `dist-unpacked/` (распакованный `dist/neon-dodge-1.0.0.zip`, SHA-256 `bd1d88d83e51ff17fda4c17bf0442bc3ea275cf6a5d9c2e259bed2eb27d5bac2`).
- Запуск: локальный статический сервер `tools/qa_server.js` (mock Яндекс SDK `tools/qa/sdk_mock.js` для offline-режима и переключения языка `?lang=ru|en`; штатная локализация игры, без ручной подмены текста).
- Браузер: headless Chromium 1259 (Playwright-core 1.58.2), Desktop viewport 1920×1080 DPR 1; Mobile viewport 360×640 CSS DPR 3 (`isMobile`, `hasTouch`, `pointer: coarse`) → PNG 1080×1920. Мобильная версия — настоящая адаптивная вёрстка, не обрезка Desktop.
- Игровой процесс ведёт встроенный автопилот (`tools/promo_kit.js`): управление только реальными входными событиями (pointermove мыши / touch-джойстик) через штатную систему ввода; состояние игры не подменяется. Завершение забега — штатный `game.endRun()` (тот же путь, что при столкновении).
- Скриншоты: `page.screenshot()` (PNG). Видео: поток реальных кадров `Page.startScreencast` (JPEG q88, 1920×1080, ~30 FPS, троттлинг rAF до ~30 FPS без изменения физики) + захват реального звука игры через Web Audio tap (`MediaStreamAudioDestinationNode` + `MediaRecorder`, Opus) → FFmpeg: H.264 High, yuv420p, 30 FPS, AAC 48 kHz stereo, `+faststart`.
- Воспроизводимость: `node tools/promo_kit.js` (съёмка), `powershell -File tools/contact_sheet.ps1` (контактный лист), `node tools/verify_promo.js` (проверка), `node tools/promo_report.js` (этот отчёт).

## 2. Структура папки `screenshot/`

```
screenshot/
├── desktop/
│   ├── ru/  01-main-menu.png … 05-game-over.png   (5 PNG, 1920×1080)
│   └── en/  01-main-menu.png … 05-game-over.png   (5 PNG, 1920×1080)
├── mobile/
│   ├── ru/  01-main-menu.png … 05-game-over.png   (5 PNG, 1080×1920)
│   └── en/  01-main-menu.png … 05-game-over.png   (5 PNG, 1080×1920)
├── video/
│   ├── neon-dodge-ru.mp4
│   └── neon-dodge-en.mp4
├── CONTACT-SHEET.png
└── SCREENSHOT-REPORT.md
```

## 3. Скриншоты — список, разрешения, размеры, язык, описание кадров

| # | Файл | Разрешение | Размер | Язык | Описание кадра |
|---|------|-----------|--------|------|----------------|
| 1 | `screenshot/desktop/ru/01-main-menu.png` | 1920×1080 | 845.5 KB | RU | Главное меню / Main menu: неоновое название игры, кнопки ИГРАТЬ/РЕЙТИНГ/КОСМЕТИКА/НАСТРОЙКИ/КАК ИГРАТЬ, лучший счёт, подсказка управления. |
| 2 | `screenshot/desktop/ru/02-gameplay.png` | 1920×1080 | 864.5 KB | RU | Игровой процесс / Gameplay: энергетическое ядро, игровое поле, HUD со счётом, временем и частицами, препятствие в игре. |
| 3 | `screenshot/desktop/ru/03-gameplay-hazards.png` | 1920×1080 | 979.7 KB | RU | Опасности / Hazards: одновременно на поле несколько видов препятствий (blade, field, laser). |
| 4 | `screenshot/desktop/ru/04-gameplay-energy.png` | 1920×1080 | 976.0 KB | RU | Сбор энергии / Energy & combo: сбор энергетических сфер, комбо x3, счёт 133. |
| 5 | `screenshot/desktop/ru/05-game-over.png` | 1920×1080 | 547.4 KB | RU | Завершение забега / Game over: экран результатов со счётом, временем, частицами, пройденными препятствиями, макс. комбо, рекордом и кнопками (ЗАНОВО / РЕЙТИНГ / В МЕНЮ, награда за рекламу). |
| 6 | `screenshot/desktop/en/01-main-menu.png` | 1920×1080 | 839.6 KB | EN | Главное меню / Main menu: неоновое название игры, кнопки PLAY/LEADERBOARD/COSMETICS/SETTINGS/HOW TO PLAY, лучший счёт, подсказка управления. |
| 7 | `screenshot/desktop/en/02-gameplay.png` | 1920×1080 | 866.6 KB | EN | Игровой процесс / Gameplay: энергетическое ядро, игровое поле, HUD со счётом, временем и частицами, препятствие в игре. |
| 8 | `screenshot/desktop/en/03-gameplay-hazards.png` | 1920×1080 | 903.0 KB | EN | Опасности / Hazards: одновременно на поле несколько видов препятствий (blade, mine, barrier). |
| 9 | `screenshot/desktop/en/04-gameplay-energy.png` | 1920×1080 | 1038.1 KB | EN | Сбор энергии / Energy & combo: сбор энергетических сфер, комбо x2, счёт 282. |
| 10 | `screenshot/desktop/en/05-game-over.png` | 1920×1080 | 567.6 KB | EN | Завершение забега / Game over: экран результатов со счётом, временем, частицами, пройденными препятствиями, макс. комбо, рекордом и кнопками (RETRY / LEADERBOARD / MENU, reward ad). |
| 11 | `screenshot/mobile/ru/01-main-menu.png` | 1080×1920 | 666.8 KB | RU | Главное меню / Main menu: вертикальный адаптивный экран, название игры, кнопки ИГРАТЬ/РЕЙТИНГ/КОСМЕТИКА/НАСТРОЙКИ/КАК ИГРАТЬ, подсказка touch-управления. |
| 12 | `screenshot/mobile/ru/02-gameplay.png` | 1080×1920 | 437.8 KB | RU | Игровой процесс / Gameplay: энергетическое ядро, игровое поле, HUD со счётом, временем и частицами, препятствие в игре. |
| 13 | `screenshot/mobile/ru/03-gameplay-hazards.png` | 1080×1920 | 477.6 KB | RU | Опасности / Hazards: одновременно на поле несколько видов препятствий (blade, barrier, mine). |
| 14 | `screenshot/mobile/ru/04-gameplay-energy.png` | 1080×1920 | 464.4 KB | RU | Сбор энергии / Energy & combo: сбор энергетических сфер, комбо x3, счёт 115. |
| 15 | `screenshot/mobile/ru/05-game-over.png` | 1080×1920 | 560.0 KB | RU | Завершение забега / Game over: экран результатов со счётом, временем, частицами, пройденными препятствиями, макс. комбо, рекордом и кнопками (ЗАНОВО / РЕЙТИНГ / В МЕНЮ, награда за рекламу). |
| 16 | `screenshot/mobile/en/01-main-menu.png` | 1080×1920 | 661.8 KB | EN | Главное меню / Main menu: вертикальный адаптивный экран, название игры, кнопки PLAY/LEADERBOARD/COSMETICS/SETTINGS/HOW TO PLAY, подсказка touch-управления. |
| 17 | `screenshot/mobile/en/02-gameplay.png` | 1080×1920 | 439.7 KB | EN | Игровой процесс / Gameplay: энергетическое ядро, игровое поле, HUD со счётом, временем и частицами, препятствие в игре. |
| 18 | `screenshot/mobile/en/03-gameplay-hazards.png` | 1080×1920 | 473.1 KB | EN | Опасности / Hazards: одновременно на поле несколько видов препятствий (barrier, mine, laser). |
| 19 | `screenshot/mobile/en/04-gameplay-energy.png` | 1080×1920 | 556.5 KB | EN | Сбор энергии / Energy & combo: сбор энергетических сфер, комбо x2, счёт 114. |
| 20 | `screenshot/mobile/en/05-game-over.png` | 1080×1920 | 565.2 KB | EN | Завершение забега / Game over: экран результатов со счётом, временем, частицами, пройденными препятствиями, макс. комбо, рекордом и кнопками (RETRY / LEADERBOARD / MENU, reward ad). |

Итого: 20 PNG-скриншотов (Desktop RU 5, Desktop EN 5, Mobile RU 5, Mobile EN 5). Все Desktop — 1920×1080 (16:9), все Mobile — 1080×1920 (9:16).

## 4. Проверка локализации (штатная система локализации)

Значения считаны из DOM в момент съёмки (`.promo-kit-state.json`), без ручной правки надписей.

| Комплект | Язык (`getLang`) | `document.title` | Логотип | Кнопка старта | Экран результатов | Кнопки результатов |
|----------|------------------|------------------|---------|---------------|-------------------|--------------------|
| desktop/ru | ru | НЕОН ДОДЖ | НЕОНДОДЖ | ИГРАТЬ | ИГРА ОКОНЧЕНА | ЕЩЁ РАЗ / В МЕНЮ |
| desktop/en | en | NEON DODGE | NEONDODGE | PLAY | GAME OVER | RETRY / MENU |
| mobile/ru | ru | НЕОН ДОДЖ | НЕОНДОДЖ | ИГРАТЬ | ИГРА ОКОНЧЕНА | ЕЩЁ РАЗ / В МЕНЮ |
| mobile/en | en | NEON DODGE | NEONDODGE | PLAY | GAME OVER | RETRY / MENU |

Дополнительно (меню): desktop/ru: РЕЙТИНГ / НАСТРОЙКИ / КАК ИГРАТЬ; desktop/en: LEADERBOARD / SETTINGS / HOW TO PLAY; mobile/ru: РЕЙТИНГ / НАСТРОЙКИ / КАК ИГРАТЬ; mobile/en: LEADERBOARD / SETTINGS / HOW TO PLAY.

RU-комплекты: название **НЕОН ДОДЖ**, все кнопки и экран результатов на русском. EN-комплекты: название **NEON DODGE**, все кнопки и экран результатов на английском.

Реальная статистика на экране результатов (из DOM в момент съёмки `05-game-over.png`):

| Комплект | Счёт | Время | Частицы | Пройдено препятствий | Макс. комбо | Рекорд |
|----------|------|-------|---------|----------------------|-------------|--------|
| desktop/ru | 160 | 8.8s | 4 | 2 | 4 | 160 |
| desktop/en | 297 | 19.5s | 5 | 9 | 3 | 297 |
| mobile/ru | 117 | 7.0s | 3 | 1 | 3 | 117 |
| mobile/en | 118 | 7.2s | 3 | 2 | 2 | 118 |

## 5. Мобильная адаптация (проверено на viewport 360×640 CSS, DPR 3 → 1080×1920)

- Включены `isMobile`, `hasTouch` → `matchMedia("(pointer: coarse)") = true`; игра автоматически выбрала графический тир `medium` (штатный `detectQualityTier`).
- Горизонтальная прокрутка отсутствует: `document.documentElement.scrollWidth = 360 = innerWidth`.
- Меню: одноколоночная сетка кнопок (`.menu-grid` = `302px`), панель в пределах экрана (`top 45 … bottom 595` из 640), заголовок и кнопки читаемы, ничего не обрезано.
- HUD в игре: верхняя строка (счёт, этап/время, звук/пауза), `hud-best` скрыт на узком экране штатными стилями; HUD не перекрывает игровое поле.
- Игровое поле: мировое поле 560×900 (портретная ориентация), масштабируется в 360×640 CSS без растягивания и letterbox-полей; канвас 540×960 backing (DPR 1.5 из тира `medium`), итоговый PNG 1080×1920 за счёт deviceScaleFactor 3.
- Touch-управление: виртуальный джойстик работает (проверено: `pointerdown` + `pointermove` → ядро сместилось на 252 мировых единицы за 1.2 с); на мобильных кадрах 02–04 автопилот ведёт игру именно touch-событиями, кадр 05 — экран результатов после реального забега.
- Экран результатов на мобильном: панель результатов целиком помещается по высоте, кнопки «ЕЩЁ РАЗ / РЕЙТИНГ / В МЕНЮ» и блок награды видны, обрезаний нет.
- Замечания по адаптации: критичных проблем не выявлено; `hud-best` на мобильном скрыт (штатное решение, не дефект).

## 6. Контактный лист

- Файл: `screenshot/CONTACT-SHEET.png`, 2144×1604 px, 1405.1 KB.
- Содержит все 20 скриншотов в 4 рядах (Desktop RU, Desktop EN, Mobile RU, Mobile EN) по 5 кадров; каждый кадр подписан названием кадра и меткой языка/ориентации (`RU / DESKTOP`, `EN / DESKTOP`, `RU / MOBILE`, `EN / MOBILE`).

## 7. VIDEO REPORT

### neon-dodge-ru.mp4

- Язык: Русский (НЕОН ДОДЖ)
- Формат контейнера: MP4 (ISO BMFF), `-movflags +faststart`
- Длительность: 10.86 с (требование: около 10 с, максимум 28 с)
- Разрешение: 1920×1080 (16:9, горизонтальное, 1.7778)
- Видеокодек: H.264 / AVC (High, yuv420p, SDR BT.709, tv range)
- Частота кадров: 30 FPS
- Размер: 4.00 MB (лимит 100 МБ)
- Звук: aac 48000 Hz stereo AAC; средняя громкость -34.4 dB, пик -14.3 dB (клиппинга нет, естественная громкость игры)
- Проверка воспроизведения: полный декод FFmpeg без ошибок — OK
- Контроль кадров: начало (0.4 с) — главное меню с названием игры; середина (5.4 с) и конец (10.3 с) — активный игровой процесс с HUD; чёрных кадров нет.
- Сценарий: 0–2.4 с — главное меню и название; 2.4–4 с — старт забега, энергетическое ядро, HUD; 4–7 с — уклонение от препятствий и сбор энергии; 7–10.9 с — динамичный игровой момент, комбо/рост счёта.
- SHA-256: `328625f05a960687854c73e09d9e6dcc4c7888ff68ea00ddfec32dbf2ce29cc0`

### neon-dodge-en.mp4

- Язык: English (NEON DODGE)
- Формат контейнера: MP4 (ISO BMFF), `-movflags +faststart`
- Длительность: 10.86 с (требование: около 10 с, максимум 28 с)
- Разрешение: 1920×1080 (16:9, горизонтальное, 1.7778)
- Видеокодек: H.264 / AVC (High, yuv420p, SDR BT.709, tv range)
- Частота кадров: 30 FPS
- Размер: 4.14 MB (лимит 100 МБ)
- Звук: aac 48000 Hz stereo AAC; средняя громкость -34.3 dB, пик -14.5 dB (клиппинга нет, естественная громкость игры)
- Проверка воспроизведения: полный декод FFmpeg без ошибок — OK
- Контроль кадров: начало (0.4 с) — главное меню с названием игры; середина (5.4 с) и конец (10.3 с) — активный игровой процесс с HUD; чёрных кадров нет.
- Сценарий: 0–2.4 с — главное меню и название; 2.4–4 с — старт забега, энергетическое ядро, HUD; 4–7 с — уклонение от препятствий и сбор энергии; 7–10.9 с — динамичный игровой момент, комбо/рост счёта.
- SHA-256: `56e9473247a8a581569e4754c98d16dff35928182adba31c676ae9efba3750e2`

| Параметр | neon-dodge-ru.mp4 | neon-dodge-en.mp4 | Требование |
|----------|-------------------|-------------------|------------|
| Формат | MP4 | MP4 | MP4 |
| Кодек | h264 | h264 | H.264 / AVC |
| Разрешение | 1920×1080 | 1920×1080 | 1920×1080, 16:9 |
| Длительность | 10.86 с | 10.86 с | ≤ 28 с (около 10 с) |
| FPS | 30 | 30 | 30 FPS |
| Размер | 4.00 MB | 4.14 MB | ≤ 100 МБ |
| Звук | aac 48000 Hz stereo | aac 48000 Hz stereo | AAC (если присутствует) |
| Воспроизведение | OK | OK | корректное |

## 8. Результаты автоматической проверки

Скрипт: `tools/verify_promo.js`. Итог: **SUMMARY: 149/149 checks passed, 0 failed**

```
PASS  [files] screenshot/desktop/ru/01-main-menu.png
PASS  [png] screenshot/desktop/ru/01-main-menu.png format — PNG signature
PASS  [png] screenshot/desktop/ru/01-main-menu.png size — 1920x1080 (expected 1920x1080)
PASS  [png] screenshot/desktop/ru/01-main-menu.png decodable — 846 KB
PASS  [png] screenshot/desktop/ru/01-main-menu.png not black/empty — mean=28.8 max=170 colors=106
PASS  [files] screenshot/desktop/ru/02-gameplay.png
PASS  [png] screenshot/desktop/ru/02-gameplay.png format — PNG signature
PASS  [png] screenshot/desktop/ru/02-gameplay.png size — 1920x1080 (expected 1920x1080)
PASS  [png] screenshot/desktop/ru/02-gameplay.png decodable — 864 KB
PASS  [png] screenshot/desktop/ru/02-gameplay.png not black/empty — mean=34.2 max=227 colors=55
PASS  [files] screenshot/desktop/ru/03-gameplay-hazards.png
PASS  [png] screenshot/desktop/ru/03-gameplay-hazards.png format — PNG signature
PASS  [png] screenshot/desktop/ru/03-gameplay-hazards.png size — 1920x1080 (expected 1920x1080)
PASS  [png] screenshot/desktop/ru/03-gameplay-hazards.png decodable — 980 KB
PASS  [png] screenshot/desktop/ru/03-gameplay-hazards.png not black/empty — mean=36.5 max=219 colors=103
PASS  [files] screenshot/desktop/ru/04-gameplay-energy.png
PASS  [png] screenshot/desktop/ru/04-gameplay-energy.png format — PNG signature
PASS  [png] screenshot/desktop/ru/04-gameplay-energy.png size — 1920x1080 (expected 1920x1080)
PASS  [png] screenshot/desktop/ru/04-gameplay-energy.png decodable — 976 KB
PASS  [png] screenshot/desktop/ru/04-gameplay-energy.png not black/empty — mean=37.6 max=227 colors=98
PASS  [files] screenshot/desktop/ru/05-game-over.png
PASS  [png] screenshot/desktop/ru/05-game-over.png format — PNG signature
PASS  [png] screenshot/desktop/ru/05-game-over.png size — 1920x1080 (expected 1920x1080)
PASS  [png] screenshot/desktop/ru/05-game-over.png decodable — 547 KB
PASS  [png] screenshot/desktop/ru/05-game-over.png not black/empty — mean=21.8 max=209 colors=120
PASS  [files] screenshot/desktop/en/01-main-menu.png
PASS  [png] screenshot/desktop/en/01-main-menu.png format — PNG signature
PASS  [png] screenshot/desktop/en/01-main-menu.png size — 1920x1080 (expected 1920x1080)
PASS  [png] screenshot/desktop/en/01-main-menu.png decodable — 840 KB
PASS  [png] screenshot/desktop/en/01-main-menu.png not black/empty — mean=28.7 max=170 colors=107
PASS  [files] screenshot/desktop/en/02-gameplay.png
PASS  [png] screenshot/desktop/en/02-gameplay.png format — PNG signature
PASS  [png] screenshot/desktop/en/02-gameplay.png size — 1920x1080 (expected 1920x1080)
PASS  [png] screenshot/desktop/en/02-gameplay.png decodable — 867 KB
PASS  [png] screenshot/desktop/en/02-gameplay.png not black/empty — mean=34.1 max=193 colors=44
PASS  [files] screenshot/desktop/en/03-gameplay-hazards.png
PASS  [png] screenshot/desktop/en/03-gameplay-hazards.png format — PNG signature
PASS  [png] screenshot/desktop/en/03-gameplay-hazards.png size — 1920x1080 (expected 1920x1080)
PASS  [png] screenshot/desktop/en/03-gameplay-hazards.png decodable — 903 KB
PASS  [png] screenshot/desktop/en/03-gameplay-hazards.png not black/empty — mean=31.6 max=229 colors=112
PASS  [files] screenshot/desktop/en/04-gameplay-energy.png
PASS  [png] screenshot/desktop/en/04-gameplay-energy.png format — PNG signature
PASS  [png] screenshot/desktop/en/04-gameplay-energy.png size — 1920x1080 (expected 1920x1080)
PASS  [png] screenshot/desktop/en/04-gameplay-energy.png decodable — 1038 KB
PASS  [png] screenshot/desktop/en/04-gameplay-energy.png not black/empty — mean=31.9 max=216 colors=122
PASS  [files] screenshot/desktop/en/05-game-over.png
PASS  [png] screenshot/desktop/en/05-game-over.png format — PNG signature
PASS  [png] screenshot/desktop/en/05-game-over.png size — 1920x1080 (expected 1920x1080)
PASS  [png] screenshot/desktop/en/05-game-over.png decodable — 568 KB
PASS  [png] screenshot/desktop/en/05-game-over.png not black/empty — mean=20.3 max=185 colors=114
PASS  [files] screenshot/mobile/ru/01-main-menu.png
PASS  [png] screenshot/mobile/ru/01-main-menu.png format — PNG signature
PASS  [png] screenshot/mobile/ru/01-main-menu.png size — 1080x1920 (expected 1080x1920)
PASS  [png] screenshot/mobile/ru/01-main-menu.png decodable — 667 KB
PASS  [png] screenshot/mobile/ru/01-main-menu.png not black/empty — mean=43.6 max=224 colors=203
PASS  [files] screenshot/mobile/ru/02-gameplay.png
PASS  [png] screenshot/mobile/ru/02-gameplay.png format — PNG signature
PASS  [png] screenshot/mobile/ru/02-gameplay.png size — 1080x1920 (expected 1080x1920)
PASS  [png] screenshot/mobile/ru/02-gameplay.png decodable — 438 KB
PASS  [png] screenshot/mobile/ru/02-gameplay.png not black/empty — mean=36.7 max=255 colors=160
PASS  [files] screenshot/mobile/ru/03-gameplay-hazards.png
PASS  [png] screenshot/mobile/ru/03-gameplay-hazards.png format — PNG signature
PASS  [png] screenshot/mobile/ru/03-gameplay-hazards.png size — 1080x1920 (expected 1080x1920)
PASS  [png] screenshot/mobile/ru/03-gameplay-hazards.png decodable — 478 KB
PASS  [png] screenshot/mobile/ru/03-gameplay-hazards.png not black/empty — mean=33.0 max=255 colors=250
PASS  [files] screenshot/mobile/ru/04-gameplay-energy.png
PASS  [png] screenshot/mobile/ru/04-gameplay-energy.png format — PNG signature
PASS  [png] screenshot/mobile/ru/04-gameplay-energy.png size — 1080x1920 (expected 1080x1920)
PASS  [png] screenshot/mobile/ru/04-gameplay-energy.png decodable — 464 KB
PASS  [png] screenshot/mobile/ru/04-gameplay-energy.png not black/empty — mean=33.6 max=255 colors=247
PASS  [files] screenshot/mobile/ru/05-game-over.png
PASS  [png] screenshot/mobile/ru/05-game-over.png format — PNG signature
PASS  [png] screenshot/mobile/ru/05-game-over.png size — 1080x1920 (expected 1080x1920)
PASS  [png] screenshot/mobile/ru/05-game-over.png decodable — 560 KB
PASS  [png] screenshot/mobile/ru/05-game-over.png not black/empty — mean=40.9 max=254 colors=353
PASS  [files] screenshot/mobile/en/01-main-menu.png
PASS  [png] screenshot/mobile/en/01-main-menu.png format — PNG signature
PASS  [png] screenshot/mobile/en/01-main-menu.png size — 1080x1920 (expected 1080x1920)
PASS  [png] screenshot/mobile/en/01-main-menu.png decodable — 662 KB
PASS  [png] screenshot/mobile/en/01-main-menu.png not black/empty — mean=43.1 max=224 colors=183
PASS  [files] screenshot/mobile/en/02-gameplay.png
PASS  [png] screenshot/mobile/en/02-gameplay.png format — PNG signature
PASS  [png] screenshot/mobile/en/02-gameplay.png size — 1080x1920 (expected 1080x1920)
PASS  [png] screenshot/mobile/en/02-gameplay.png decodable — 440 KB
PASS  [png] screenshot/mobile/en/02-gameplay.png not black/empty — mean=37.6 max=255 colors=192
PASS  [files] screenshot/mobile/en/03-gameplay-hazards.png
PASS  [png] screenshot/mobile/en/03-gameplay-hazards.png format — PNG signature
PASS  [png] screenshot/mobile/en/03-gameplay-hazards.png size — 1080x1920 (expected 1080x1920)
PASS  [png] screenshot/mobile/en/03-gameplay-hazards.png decodable — 473 KB
PASS  [png] screenshot/mobile/en/03-gameplay-hazards.png not black/empty — mean=30.3 max=255 colors=246
PASS  [files] screenshot/mobile/en/04-gameplay-energy.png
PASS  [png] screenshot/mobile/en/04-gameplay-energy.png format — PNG signature
PASS  [png] screenshot/mobile/en/04-gameplay-energy.png size — 1080x1920 (expected 1080x1920)
PASS  [png] screenshot/mobile/en/04-gameplay-energy.png decodable — 556 KB
PASS  [png] screenshot/mobile/en/04-gameplay-energy.png not black/empty — mean=36.2 max=255 colors=253
PASS  [files] screenshot/mobile/en/05-game-over.png
PASS  [png] screenshot/mobile/en/05-game-over.png format — PNG signature
PASS  [png] screenshot/mobile/en/05-game-over.png size — 1080x1920 (expected 1080x1920)
PASS  [png] screenshot/mobile/en/05-game-over.png decodable — 565 KB
PASS  [png] screenshot/mobile/en/05-game-over.png not black/empty — mean=39.8 max=255 colors=361
PASS  [count] total PNG screenshots — 20/20
PASS  [count] desktop ru — 5/5
PASS  [count] desktop en — 5/5
PASS  [count] mobile ru — 5/5
PASS  [count] mobile en — 5/5
PASS  [locale] desktop ru UI language — title="НЕОН ДОДЖ", play="ИГРАТЬ", gameover="ИГРА ОКОНЧЕНА"
PASS  [locale] desktop ru game over stats — score=160 time=8.8s orbs=4 dodged=2 maxCombo=4 best=160
PASS  [locale] desktop en UI language — title="NEON DODGE", play="PLAY", gameover="GAME OVER"
PASS  [locale] desktop en game over stats — score=297 time=19.5s orbs=5 dodged=9 maxCombo=3 best=297
PASS  [locale] mobile ru UI language — title="НЕОН ДОДЖ", play="ИГРАТЬ", gameover="ИГРА ОКОНЧЕНА"
PASS  [locale] mobile ru game over stats — score=117 time=7.0s orbs=3 dodged=1 maxCombo=3 best=117
PASS  [locale] mobile en UI language — title="NEON DODGE", play="PLAY", gameover="GAME OVER"
PASS  [locale] mobile en game over stats — score=118 time=7.2s orbs=3 dodged=2 maxCombo=2 best=118
PASS  [files] screenshot/video/neon-dodge-ru.mp4
PASS  [video] neon-dodge-ru.mp4 container MP4 — mov,mp4,m4a,3gp,3g2,mj2,
PASS  [video] neon-dodge-ru.mp4 codec H.264 — h264
PASS  [video] neon-dodge-ru.mp4 resolution — 1920x1080
PASS  [video] neon-dodge-ru.mp4 aspect 16:9 — 1.7778
PASS  [video] neon-dodge-ru.mp4 FPS 30 — 30 fps
PASS  [video] neon-dodge-ru.mp4 duration <= 28s — 10.86 s
PASS  [video] neon-dodge-ru.mp4 duration ~10-12s — 10.86 s
PASS  [video] neon-dodge-ru.mp4 size <= 100 MB — 4.00 MB
PASS  [video] neon-dodge-ru.mp4 decodes end-to-end — no errors
PASS  [video] neon-dodge-ru.mp4 audio AAC — aac 48000Hz stereo
PASS  [video] neon-dodge-ru.mp4 audio not silent/clipped — mean=-34.4 dB, max=-14.3 dB
PASS  [video] neon-dodge-ru.mp4 start frame is menu (no HUD) — mean=25.6 hudStrip=0.00%
PASS  [video] neon-dodge-ru.mp4 middle frame is gameplay (HUD) — mean=27.7 hudStrip=0.80%
PASS  [video] neon-dodge-ru.mp4 end frame is gameplay (no black) — mean=32.6 hudStrip=0.71%
PASS  [files] screenshot/video/neon-dodge-en.mp4
PASS  [video] neon-dodge-en.mp4 container MP4 — mov,mp4,m4a,3gp,3g2,mj2,
PASS  [video] neon-dodge-en.mp4 codec H.264 — h264
PASS  [video] neon-dodge-en.mp4 resolution — 1920x1080
PASS  [video] neon-dodge-en.mp4 aspect 16:9 — 1.7778
PASS  [video] neon-dodge-en.mp4 FPS 30 — 30 fps
PASS  [video] neon-dodge-en.mp4 duration <= 28s — 10.86 s
PASS  [video] neon-dodge-en.mp4 duration ~10-12s — 10.86 s
PASS  [video] neon-dodge-en.mp4 size <= 100 MB — 4.14 MB
PASS  [video] neon-dodge-en.mp4 decodes end-to-end — no errors
PASS  [video] neon-dodge-en.mp4 audio AAC — aac 48000Hz stereo
PASS  [video] neon-dodge-en.mp4 audio not silent/clipped — mean=-34.3 dB, max=-14.5 dB
PASS  [video] neon-dodge-en.mp4 start frame is menu (no HUD) — mean=25.5 hudStrip=0.00%
PASS  [video] neon-dodge-en.mp4 middle frame is gameplay (HUD) — mean=27.7 hudStrip=0.54%
PASS  [video] neon-dodge-en.mp4 end frame is gameplay (no black) — mean=29.1 hudStrip=0.63%
PASS  [count] total MP4 videos — 2/2
PASS  [contact-sheet] CONTACT-SHEET.png is PNG — 2144x1604
PASS  [contact-sheet] CONTACT-SHEET.png decodable — 1405 KB
PASS  [contact-sheet] CONTACT-SHEET.png not empty — mean=28.8 colors=137
PASS  [docs] SCREENSHOT-REPORT.md exists
PASS  [docs] report has VIDEO REPORT section
```

## 9. Выявленные визуальные проблемы и замечания

- Критичных визуальных проблем (чёрные экраны, обрезанные элементы, наложения, неверная локализация, горизонтальная прокрутка) не выявлено.
- Мобильное меню: при ширине 360 CSS px кнопки выстраиваются в одну колонку — штатное адаптивное поведение, всё читаемо.
- Мобильный HUD: блок «BEST/РЕКОРД» скрыт на узком экране штатными стилями — не дефект.
- На мобильном экране результатов панель занимает почти всю высоту экрана, но полностью помещается; все кнопки и блок награды видны.
- В видео звук записан с естественной громкостью игры (musicVolume 0.55): средний уровень около −34 dB, пик около −14 dB — без клиппинга, но негромко; при необходимости громкость можно поднять в настройках игры.
- Курсор мыши в кадрах не отображается (CDP screencast и `page.screenshot()` не рисуют системный курсор); DevTools, консоль и панели браузера в кадры не попадают.
- Первый кадр видео — меню (не пустой/белый экран): запись стартует после загрузки меню, белых стартовых кадров нет.

## 10. Подтверждение

- Все 20 PNG и оба MP4 получены из реально работающей игры (production-сборка `dist-unpacked/`), без генерации изображений и имитации геймплея.
- Игровые механики, баланс, SDK, реклама, сохранения, графика и production-сборка не изменялись.
- Git commit / push / deploy не выполнялись.
