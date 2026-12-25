// NEON DODGE — toast notifications.
export function createToasts(container) {
  function show(message, type = 'info', duration = 2600) {
    if (!container || !message) return;
    // Limit the number of simultaneous toasts.
    while (container.children.length >= 3) container.removeChild(container.firstChild);
    const el = document.createElement('div');
    el.className = 'toast' + (type && type !== 'info' ? ` ${type}` : '');
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
      el.classList.add('out');
      setTimeout(() => { if (el.parentNode === container) container.removeChild(el); }, 280);
    }, duration);
  }
  return { show };
}
