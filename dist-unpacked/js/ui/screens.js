// NEON DODGE — screen switcher with a simple back stack.
const STACK = [];
let current = 'loading';
let onShowHook = null;

// Optional listener notified after every screen change (used by the banner manager).
export function setScreenShowListener(fn) {
  onShowHook = typeof fn === 'function' ? fn : null;
}

export function showScreen(name, { push = true } = {}) {
  if (typeof document === 'undefined') return;
  if (push && current && current !== name && current !== 'game' && current !== 'loading') {
    STACK.push(current);
  }
  const screens = document.querySelectorAll('.screen');
  screens.forEach((s) => s.classList.toggle('hidden', s.id !== `screen-${name}`));
  current = name;
  document.body.dataset.screen = name;
  if (onShowHook) {
    try { onShowHook(name); } catch (e) { /* listeners must never break navigation */ }
  }
}

export function backScreen(fallback = 'menu') {
  const prev = STACK.pop() || fallback;
  showScreen(prev, { push: false });
  return prev;
}

export function currentScreen() {
  return current;
}

export function clearStack() {
  STACK.length = 0;
}

export function resetToScreen(name) {
  STACK.length = 0;
  showScreen(name, { push: false });
}
