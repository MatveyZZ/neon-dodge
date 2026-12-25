// NEON DODGE — app states and a tiny event bus (no DOM dependencies).

export const STATE = Object.freeze({
  LOADING: 'loading',
  MENU: 'menu',
  TUTORIAL: 'tutorial',
  PLAYING: 'playing',
  PAUSED: 'paused',
  GAME_OVER: 'gameover',
  LEADERBOARD: 'leaderboard',
  SETTINGS: 'settings',
  COSMETICS: 'cosmetics',
  HOWTO: 'howto',
  PRIVACY: 'privacy',
});

export function createBus() {
  const map = new Map();
  return {
    on(event, fn) {
      if (!map.has(event)) map.set(event, new Set());
      map.get(event).add(fn);
      return () => this.off(event, fn);
    },
    off(event, fn) {
      const set = map.get(event);
      if (set) set.delete(fn);
    },
    emit(event, payload) {
      const set = map.get(event);
      if (!set) return;
      for (const fn of Array.from(set)) {
        try { fn(payload); } catch (e) { /* listener errors must not break the game */ }
      }
    },
    clear() {
      map.clear();
    },
  };
}

export function createStateMachine(initial = STATE.LOADING, onChange) {
  let current = initial;
  let previous = null;
  return {
    get() { return current; },
    previous() { return previous; },
    is(state) { return current === state; },
    set(next) {
      if (next === current) return false;
      previous = current;
      current = next;
      if (onChange) {
        try { onChange(next, previous); } catch (e) { /* ignore */ }
      }
      return true;
    },
  };
}
