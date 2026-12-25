// NEON DODGE — smooth endless difficulty curve with caps.
import { STAGES, DIFFICULTY_CAPS } from '../data/config.js';

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function lerp(a, b, p) {
  return a + (b - a) * p;
}

export function stageIndexAt(time) {
  const t = Math.max(0, Number(time) || 0);
  let idx = 0;
  for (let i = 0; i < STAGES.length; i++) {
    if (t >= STAGES[i].time) idx = i;
    else break;
  }
  return idx;
}

export function stageProgress(time) {
  const t = Math.max(0, Number(time) || 0);
  const idx = stageIndexAt(t);
  const cur = STAGES[idx];
  const next = STAGES[idx + 1];
  if (!next) return { index: idx, progress: 1, nextIn: null };
  const span = Math.max(0.001, next.time - cur.time);
  return { index: idx, progress: clamp((t - cur.time) / span, 0, 1), nextIn: Math.max(0, next.time - t) };
}

// Returns interpolated difficulty parameters. Values are capped so late game stays fair.
export function difficultyAt(time) {
  const t = Math.max(0, Number(time) || 0);
  const idx = stageIndexAt(t);
  const cur = STAGES[idx];
  const next = STAGES[idx + 1];
  const p = next ? clamp((t - cur.time) / Math.max(0.001, next.time - cur.time), 0, 1) : 1;
  const target = next || cur;

  const spawnInterval = clamp(lerp(cur.spawn, target.spawn, p), DIFFICULTY_CAPS.minSpawn, 10);
  const speedMul = clamp(lerp(cur.speed, target.speed, p), 0.5, DIFFICULTY_CAPS.maxSpeed);
  const maxHazards = clamp(Math.round(lerp(cur.maxHazards, target.maxHazards, p)), 1, DIFFICULTY_CAPS.maxHazards);
  const combo = Math.floor(lerp(cur.combo, target.combo, p) + 1e-6);
  const orbInterval = clamp(lerp(cur.orbInterval, target.orbInterval, p), 1.2, 5);
  const gapWidth = clamp(lerp(cur.gapWidth, target.gapWidth, p), 220, 420);
  const fieldRadius = clamp(lerp(cur.fieldRadius, target.fieldRadius, p), 110, 180);

  return {
    time: t,
    stageIndex: idx,
    stage: cur,
    progress: p,
    spawnInterval,
    speedMul,
    maxHazards,
    combo,
    orbInterval,
    gapWidth,
    fieldRadius,
    comboUnlocked: idx >= 1,
  };
}

export function formatTime(seconds) {
  const s = Math.max(0, Number(seconds) || 0);
  const m = Math.floor(s / 60);
  const rest = s - m * 60;
  const whole = Math.floor(rest);
  const tenths = Math.floor((rest - whole) * 10);
  if (m > 0) return `${m}:${String(whole).padStart(2, '0')}.${tenths}`;
  return `${whole}.${tenths}s`;
}
