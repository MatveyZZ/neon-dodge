// NEON DODGE — global configuration (no DOM dependencies)

export const GAME_TITLE = 'NEON DODGE';
export const GAME_VERSION = '1.0.0';
// Technical leaderboard name configured in the Yandex Games Developer Console.
export const LEADERBOARD_NAME = 'neondodgescore';
export const SAVE_KEY = 'neon_dodge_save_v1';
export const SAVE_VERSION = 1;
export const CLOUD_SAVE_KEY = 'neon_dodge_save';
export const HISTORY_LIMIT = 10;

export const WORLD = {
  height: 900,
  minWidth: 560,
  maxWidth: 1575,
};

export const ARENA_PADDING = 18;

export const PLAYER = {
  radius: 15,
  accel: 2500,
  maxSpeed: 560,
  drag: 6.2,
  margin: 28,
  trailLength: 20,
  mouseDeadZone: 26,
};

export const SCORING = {
  survivalBase: 10,
  survivalPerStage: 2.5,
  orbBase: 12,
  orbComboStep: 0.25,
  comboMax: 8,
  comboTimer: 3.2,
  dodgeBonus: 3,
};

export const ADS = {
  interstitialEveryRuns: 2,
  interstitialCooldownMs: 90000,
  rewardTokens: 1,
  callbackGuardMs: 45000,
};

// Stages are difficulty phases, not finite levels.
export const STAGES = [
  { id: 'start', key: 'stage.start', time: 0, spawn: 1.75, speed: 1.0, maxHazards: 3, combo: 0, orbInterval: 2.1, gapWidth: 330, fieldRadius: 130 },
  { id: 'neon_flow', key: 'stage.neon_flow', time: 18, spawn: 1.35, speed: 1.15, maxHazards: 4, combo: 1, orbInterval: 2.0, gapWidth: 310, fieldRadius: 140 },
  { id: 'overdrive', key: 'stage.overdrive', time: 45, spawn: 1.02, speed: 1.32, maxHazards: 5, combo: 1, orbInterval: 1.9, gapWidth: 290, fieldRadius: 150 },
  { id: 'chaos', key: 'stage.chaos', time: 80, spawn: 0.78, speed: 1.5, maxHazards: 6, combo: 2, orbInterval: 1.8, gapWidth: 270, fieldRadius: 158 },
  { id: 'extreme', key: 'stage.extreme', time: 125, spawn: 0.6, speed: 1.68, maxHazards: 7, combo: 2, orbInterval: 1.7, gapWidth: 255, fieldRadius: 165 },
];

export const DIFFICULTY_CAPS = {
  minSpawn: 0.5,
  maxSpeed: 1.85,
  maxHazards: 7,
};

// Max share of arena area that may be covered by hazards at once (fairness budget).
export const FAIRNESS = {
  maxAreaBudget: 0.46,
  spawnClearance: 64,
  leadTime: 0.38,
  minReactionTime: 0.62,
  laserGapSamples: 7,
};

export const SKINS = [
  { id: 'cyan', cost: 0, shape: 'orb', primary: '#00F5FF', secondary: '#EAF6FF', accent: '#8B5CFF', trail: '#00F5FF' },
  { id: 'magenta', cost: 1, shape: 'orb', primary: '#FF2BD6', secondary: '#FFD1F5', accent: '#00F5FF', trail: '#FF2BD6' },
  { id: 'violet', cost: 1, shape: 'diamond', primary: '#8B5CFF', secondary: '#E4D9FF', accent: '#FF2BD6', trail: '#8B5CFF' },
  { id: 'solar', cost: 2, shape: 'star', primary: '#FFB020', secondary: '#FFF1C2', accent: '#FF2BD6', trail: '#FFB020' },
  { id: 'emerald', cost: 2, shape: 'hex', primary: '#2BFF9A', secondary: '#D6FFEC', accent: '#00F5FF', trail: '#2BFF9A' },
  { id: 'prism', cost: 3, shape: 'prism', primary: '#EAF6FF', secondary: '#FFFFFF', accent: '#00F5FF', trail: '#8B5CFF' },
];

export const SKIN_IDS = SKINS.map((s) => s.id);

export function getSkin(id) {
  return SKINS.find((s) => s.id === id) || SKINS[0];
}

export const OBSTACLE_KINDS = ['laser', 'mine', 'blade', 'barrier', 'field'];

export const COLORS = {
  bg: '#080B14',
  panel: '#101629',
  cyan: '#00F5FF',
  magenta: '#FF2BD6',
  purple: '#8B5CFF',
  text: '#EAF6FF',
  warning: '#FFB020',
  danger: '#FF3B5C',
  green: '#2BFF9A',
};

export const QUALITY = {
  low: { label: 'low', maxParticles: 120, trailEvery: 2, grid: false, glow: false, dpr: 1, bloom: false },
  medium: { label: 'medium', maxParticles: 260, trailEvery: 1, grid: true, glow: true, dpr: 1.5, bloom: false },
  high: { label: 'high', maxParticles: 460, trailEvery: 1, grid: true, glow: true, dpr: 2, bloom: true },
};

export function computeArena(viewW, viewH) {
  const w = Math.max(1, viewW);
  const h = Math.max(1, viewH);
  const minAspect = WORLD.minWidth / WORLD.height;
  const maxAspect = WORLD.maxWidth / WORLD.height;
  const aspect = Math.max(minAspect, Math.min(maxAspect, w / h));
  const worldH = WORLD.height;
  const worldW = Math.round(worldH * aspect);
  return { w: worldW, h: worldH };
}

export function detectQualityTier(saveSetting) {
  if (saveSetting === 'low' || saveSetting === 'medium' || saveSetting === 'high') return saveSetting;
  try {
    const nav = typeof navigator !== 'undefined' ? navigator : null;
    const cores = nav && nav.hardwareConcurrency ? nav.hardwareConcurrency : 4;
    const mem = nav && nav.deviceMemory ? nav.deviceMemory : 4;
    const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    if (coarse && (cores <= 4 || mem <= 3)) return 'low';
    if (cores <= 2 || mem <= 2) return 'low';
    if (coarse || cores <= 4) return 'medium';
    return 'high';
  } catch (e) {
    return 'medium';
  }
}
