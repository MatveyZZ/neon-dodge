// NEON DODGE — HUD (read-only projection of game state).
import { setText, toggleClass } from './dom.js';
import { formatTime } from '../core/difficulty.js';

export function createHud({ els, t, getBest, onPause, onSound }) {
  const cache = { score: null, time: null, stage: null, combo: null, orbs: null, best: null, muted: null };
  let bannerTimer = null;

  function update(state) {
    if (cache.score !== state.score) {
      cache.score = state.score;
      setText(els.score, state.score);
    }
    const timeStr = formatTime(state.time);
    if (cache.time !== timeStr) {
      cache.time = timeStr;
      setText(els.time, timeStr);
    }
    const stageName = t(`stage.${state.stageId}`);
    if (cache.stage !== stageName) {
      cache.stage = stageName;
      setText(els.stage, stageName);
    }
    const best = Math.max(getBest(), state.score);
    if (cache.best !== best) {
      cache.best = best;
      setText(els.best, best);
    }
    if (cache.orbs !== state.orbs) {
      cache.orbs = state.orbs;
      setText(els.orbs, state.orbs);
    }
    // Combo: visible when at least 2 orbs collected in a chain.
    let comboText = '';
    if (state.combo >= 2) {
      const mult = 1 + (state.combo - 1) * 0.25;
      const label = mult % 1 === 0 ? mult.toFixed(0) : mult.toFixed(2).replace(/0$/, '');
      comboText = `COMBO x${label}`;
    }
    if (cache.combo !== comboText) {
      cache.combo = comboText;
      setText(els.combo, comboText);
      toggleClass(els.combo, 'hidden', comboText === '');
    }
  }

  function resetCache() {
    cache.score = null;
    cache.time = null;
    cache.stage = null;
    cache.combo = null;
    cache.orbs = null;
    cache.best = null;
  }

  function setBest(best) {
    if (cache.best !== best) {
      cache.best = best;
      setText(els.best, best);
    }
  }

  function setMuted(muted) {
    if (cache.muted === muted) return;
    cache.muted = muted;
    toggleClass(els.soundBtn, 'muted', muted);
    if (els.soundBtn) els.soundBtn.setAttribute('aria-pressed', muted ? 'true' : 'false');
  }

  function setVisible(visible) {
    toggleClass(els.root, 'hidden', !visible);
    if (els.root) els.root.setAttribute('aria-hidden', visible ? 'false' : 'true');
  }

  function showStageBanner(stageId) {
    if (!els.banner) return;
    const el = els.banner;
    el.textContent = `${t('stage.up')} — ${t(`stage.${stageId}`)}`;
    el.classList.remove('hidden');
    el.style.animation = 'none';
    void el.offsetWidth;
    el.style.animation = '';
    if (bannerTimer) clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => {
      el.classList.add('hidden');
      bannerTimer = null;
    }, 1900);
  }

  if (els.pauseBtn) els.pauseBtn.addEventListener('click', (e) => { e.stopPropagation(); if (onPause) onPause(); });
  if (els.soundBtn) els.soundBtn.addEventListener('click', (e) => { e.stopPropagation(); if (onSound) onSound(); });

  return { update, resetCache, setBest, setMuted, setVisible, showStageBanner };
}
