// NEON DODGE — scoring, combo and run statistics. Score lives only in JS state,
// the DOM displays a read-only projection (no data attributes that could be edited to change it).
import { SCORING } from '../data/config.js';

export function createScoring() {
  let score = 0;
  let orbs = 0;
  let combo = 0;
  let comboTimer = 0;
  let maxCombo = 0;
  let dodged = 0;
  let time = 0;
  let lastOrbGain = 0;

  function reset() {
    score = 0;
    orbs = 0;
    combo = 0;
    comboTimer = 0;
    maxCombo = 0;
    dodged = 0;
    time = 0;
    lastOrbGain = 0;
  }

  function tick(dt, stageIndex = 0) {
    if (dt <= 0) return;
    time += dt;
    score += dt * (SCORING.survivalBase + stageIndex * SCORING.survivalPerStage);
    if (comboTimer > 0) {
      comboTimer -= dt;
      if (comboTimer <= 0) {
        comboTimer = 0;
        combo = 0;
      }
    }
  }

  function comboMultiplier() {
    return 1 + Math.max(0, combo - 1) * SCORING.orbComboStep;
  }

  function collectOrb() {
    combo = Math.min(SCORING.comboMax, combo + 1);
    comboTimer = SCORING.comboTimer;
    maxCombo = Math.max(maxCombo, combo);
    orbs += 1;
    const gain = Math.round(SCORING.orbBase * comboMultiplier());
    score += gain;
    lastOrbGain = gain;
    return gain;
  }

  function dodge() {
    dodged += 1;
    score += SCORING.dodgeBonus;
  }

  function snapshot() {
    return {
      score: Math.floor(score),
      rawScore: score,
      time: Math.round(time * 10) / 10,
      orbs,
      combo,
      maxCombo,
      comboTimer,
      dodged,
      lastOrbGain,
    };
  }

  return { reset, tick, collectOrb, dodge, snapshot, comboMultiplier };
}
