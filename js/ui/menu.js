// NEON DODGE — main menu bindings and dynamic values.
import { setText, toggleClass } from './dom.js';

export function createMenu({ els, t, isCoarse, onPlay, onLeaderboard, onCosmetics, onSettings, onHowto, onPrivacy }) {
  function bind(btn, fn) {
    if (!btn) return;
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      if (fn) fn();
    });
  }

  bind(els.play, onPlay);
  bind(els.leaderboard, onLeaderboard);
  bind(els.cosmetics, onCosmetics);
  bind(els.settings, onSettings);
  bind(els.howto, onHowto);
  bind(els.privacy, onPrivacy);

  function refresh(save) {
    setText(els.best, save.bestScore);
    setText(els.tokens, save.tokens);
    setText(els.runs, save.runs);
    setText(els.hint, t(isCoarse() ? 'menu.hintMobile' : 'menu.hintDesktop'));
    toggleClass(els.play, 'pulse', false);
  }

  return { refresh };
}
