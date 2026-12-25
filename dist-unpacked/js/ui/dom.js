// NEON DODGE — tiny DOM helpers. DOM is only used for read-only presentation of game state.

export function $(id) {
  return typeof document !== 'undefined' ? document.getElementById(id) : null;
}

export function $$(selector, root) {
  if (typeof document === 'undefined') return [];
  return Array.from((root || document).querySelectorAll(selector));
}

export function setText(el, text) {
  if (!el) return;
  const s = String(text);
  if (el.textContent !== s) el.textContent = s;
}

export function toggleClass(el, cls, on) {
  if (el) el.classList.toggle(cls, !!on);
}

export function setHidden(el, hidden) {
  if (el) el.classList.toggle('hidden', !!hidden);
}

export function setDisabled(el, disabled) {
  if (!el) return;
  el.disabled = !!disabled;
  el.classList.toggle('disabled', !!disabled);
}
