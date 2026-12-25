// NEON DODGE — confirm dialog.
export function createConfirm({ overlay, textEl, okBtn, cancelBtn }) {
  let resolver = null;

  function open(message) {
    return new Promise((resolve) => {
      if (resolver) { const prev = resolver; resolver = null; prev(false); }
      resolver = resolve;
      if (textEl) textEl.textContent = message;
      if (overlay) overlay.classList.remove('hidden');
      if (cancelBtn && cancelBtn.focus) {
        try { cancelBtn.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
      }
    });
  }

  function close(result) {
    if (overlay) overlay.classList.add('hidden');
    if (resolver) {
      const r = resolver;
      resolver = null;
      r(result);
    }
  }

  if (okBtn) okBtn.addEventListener('click', () => close(true));
  if (cancelBtn) cancelBtn.addEventListener('click', () => close(false));
  if (overlay) {
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) close(false);
    });
  }

  return { open, close, isOpen: () => resolver !== null };
}
