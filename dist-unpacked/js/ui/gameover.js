// NEON DODGE — Game Over overlay (local result, comparison with the record, world rank, reward ad).
import { setText, toggleClass, setDisabled, setHidden } from './dom.js';
import { formatTime } from '../core/difficulty.js';

export function createGameOver({ els, t, onRetry, onMenu, onLeaderboard, onReward }) {
  let state = null;
  let visible = false;
  let rewardBusy = false;

  function noteFor(note) {
    switch (note) {
      case 'sent': return { text: t('gameover.submitted'), cls: 'ok' };
      case 'guest': return { text: t('gameover.notSubmitted'), cls: 'warn' };
      case 'offline':
      case 'error': return { text: t('gameover.noWorld'), cls: 'warn' };
      case 'notConfigured': return { text: t('gameover.notConfigured'), cls: 'warn' };
      case 'sending': return { text: '', cls: '' };
      default: return { text: '', cls: '' };
    }
  }

  function render() {
    if (!state) return;
    const s = state.summary;
    setText(els.score, s.score);
    setText(els.time, formatTime(s.time));
    setText(els.orbs, s.orbs);
    setText(els.dodged, s.dodged);
    setText(els.combo, s.maxCombo);
    setText(els.best, Math.max(state.prevBest, s.score));
    setText(els.rank, state.rank > 0 ? `#${state.rank}` : t('gameover.rankNone'));
    setText(els.tokens, t('gameover.tokens', { n: state.tokens }));
    setHidden(els.recordBadge, !state.isRecord);

    if (state.isRecord) {
      setText(els.compare, t('gameover.beatRecord', { n: Math.max(0, state.recordGain) }));
      toggleClass(els.compare, 'positive', true);
    } else {
      setText(els.compare, t('gameover.toRecord', { n: Math.max(0, state.prevBest - s.score) }));
      toggleClass(els.compare, 'positive', false);
    }
    const pct = state.prevBest > 0 ? Math.max(0, Math.min(100, Math.round((s.score / state.prevBest) * 100))) : 100;
    if (els.progressFill) els.progressFill.style.width = `${pct}%`;

    const note = noteFor(state.note);
    setText(els.worldNote, note.text);
    toggleClass(els.worldNote, 'ok', note.cls === 'ok');
    toggleClass(els.worldNote, 'warn', note.cls === 'warn');
    setDisabled(els.rewardBtn, rewardBusy);
  }

  function show(info) {
    state = {
      summary: info.summary,
      isRecord: !!info.isRecord,
      prevBest: Number(info.prevBest) || 0,
      recordGain: Number(info.recordGain) || 0,
      tokens: Number(info.tokens) || 0,
      rank: Number(info.rank) || 0,
      note: info.note || 'none',
    };
    visible = true;
    render();
    els.overlay.classList.remove('hidden');
  }

  function hide() {
    visible = false;
    els.overlay.classList.add('hidden');
  }

  function setRank(rank) {
    if (!state) return;
    state.rank = Number(rank) || 0;
    if (visible) render();
  }

  function setTokens(n) {
    if (!state) return;
    state.tokens = Number(n) || 0;
    if (visible) render();
  }

  function setWorldNote(note) {
    if (!state) return;
    state.note = note;
    if (visible) render();
  }

  function setRewardBusy(busy) {
    rewardBusy = !!busy;
    setDisabled(els.rewardBtn, rewardBusy);
  }

  function refresh() {
    if (visible) render();
  }

  if (els.retryBtn) els.retryBtn.addEventListener('click', () => onRetry && onRetry());
  if (els.menuBtn) els.menuBtn.addEventListener('click', () => onMenu && onMenu());
  if (els.leaderboardBtn) els.leaderboardBtn.addEventListener('click', () => onLeaderboard && onLeaderboard());
  if (els.rewardBtn) els.rewardBtn.addEventListener('click', () => { if (!rewardBusy && onReward) onReward(); });

  return { show, hide, setRank, setTokens, setWorldNote, setRewardBusy, refresh, isVisible: () => visible };
}
