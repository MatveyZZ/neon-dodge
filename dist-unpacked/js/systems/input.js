// NEON DODGE — unified input: keyboard (layout independent via event.code), mouse, touch drag.
// Touch input is a full-fledged virtual joystick that works anywhere on the play field.
import { PLAYER } from '../data/config.js';

const JOY_RADIUS = 54;
const MOVE_CODES = {
  KeyW: [0, -1], ArrowUp: [0, -1],
  KeyS: [0, 1], ArrowDown: [0, 1],
  KeyA: [-1, 0], ArrowLeft: [-1, 0],
  KeyD: [1, 0], ArrowRight: [1, 0],
};

export function createInput(canvas, hooks) {
  const keys = new Set();
  const mouse = { x: 0, y: 0, active: false };
  const touch = { id: null, active: false, ox: 0, oy: 0, dx: 0, dy: 0, cx: 0, cy: 0 };
  const state = { coarse: false, lastMode: 'keyboard' };

  function isCoarse() {
    try {
      return typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    } catch (e) {
      return false;
    }
  }
  state.coarse = isCoarse();

  function onKeyDown(e) {
    const code = e.code;
    if (MOVE_CODES[code]) {
      keys.add(code);
      mouse.active = false;
      state.lastMode = 'keyboard';
      if (code.startsWith('Arrow')) e.preventDefault();
      if (hooks.onGesture) hooks.onGesture();
      return;
    }
    if (e.repeat) return;
    if (code === 'Escape' || code === 'KeyP') {
      if (hooks.onPauseKey) hooks.onPauseKey(code);
    } else if (code === 'KeyM') {
      if (hooks.onMuteKey) hooks.onMuteKey();
    }
  }

  function onKeyUp(e) {
    keys.delete(e.code);
  }

  function clearKeys() {
    keys.clear();
  }

  function onPointerMove(e) {
    if (e.pointerType === 'touch' || e.pointerType === 'pen') {
      if (touch.active && e.pointerId === touch.id) {
        let dx = e.clientX - touch.ox;
        let dy = e.clientY - touch.oy;
        const d = Math.hypot(dx, dy);
        if (d > JOY_RADIUS) {
          dx = (dx / d) * JOY_RADIUS;
          dy = (dy / d) * JOY_RADIUS;
        }
        touch.dx = dx;
        touch.dy = dy;
        touch.cx = touch.ox + dx;
        touch.cy = touch.oy + dy;
        e.preventDefault();
      }
      return;
    }
    const w = hooks.toWorld(e.clientX, e.clientY);
    if (w) {
      const moved = Math.hypot(w.x - mouse.x, w.y - mouse.y) > 2;
      mouse.x = w.x;
      mouse.y = w.y;
      if (moved && !mouse.active) {
        mouse.active = true;
        state.lastMode = 'mouse';
      }
    }
  }

  function onPointerDown(e) {
    if (hooks.onGesture) hooks.onGesture();
    if (e.pointerType === 'touch' || e.pointerType === 'pen') {
      if (touch.active) return; // only the first finger controls the core
      touch.active = true;
      touch.id = e.pointerId;
      touch.ox = e.clientX;
      touch.oy = e.clientY;
      touch.dx = 0;
      touch.dy = 0;
      touch.cx = e.clientX;
      touch.cy = e.clientY;
      state.lastMode = 'touch';
      mouse.active = false;
      try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      e.preventDefault();
    } else if (e.pointerType === 'mouse') {
      const w = hooks.toWorld(e.clientX, e.clientY);
      if (w) {
        mouse.x = w.x;
        mouse.y = w.y;
        mouse.active = true;
        state.lastMode = 'mouse';
      }
    }
  }

  function onPointerUp(e) {
    if (e.pointerType === 'touch' || e.pointerType === 'pen') {
      if (e.pointerId === touch.id) {
        touch.active = false;
        touch.id = null;
        touch.dx = 0;
        touch.dy = 0;
      }
    }
  }

  function onBlur() {
    clearKeys();
    touch.active = false;
    touch.dx = 0;
    touch.dy = 0;
  }

  function onContextMenu(e) {
    e.preventDefault();
  }

  window.addEventListener('keydown', onKeyDown, { passive: false });
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);
  window.addEventListener('pointermove', onPointerMove, { passive: false });
  canvas.addEventListener('pointerdown', onPointerDown, { passive: false });
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerUp);
  canvas.addEventListener('contextmenu', onContextMenu);
  canvas.addEventListener('dragstart', (e) => e.preventDefault());

  function getSteer(player) {
    // 1) keyboard
    let kx = 0;
    let ky = 0;
    for (const code of keys) {
      const v = MOVE_CODES[code];
      if (v) { kx += v[0]; ky += v[1]; }
    }
    if (kx !== 0 || ky !== 0) {
      const m = Math.hypot(kx, ky);
      return { x: kx / m, y: ky / m };
    }
    // 2) touch joystick
    if (touch.active) {
      let tx = touch.dx / JOY_RADIUS;
      let ty = touch.dy / JOY_RADIUS;
      const tm = Math.hypot(tx, ty);
      if (tm < 0.14) return { x: 0, y: 0 };
      if (tm > 1) { tx /= tm; ty /= tm; }
      return { x: tx, y: ty };
    }
    // 3) mouse follow
    if (mouse.active && player) {
      const dx = mouse.x - player.x;
      const dy = mouse.y - player.y;
      const d = Math.hypot(dx, dy);
      if (d <= PLAYER.mouseDeadZone) return { x: 0, y: 0 };
      const k = Math.min(1, d / 78);
      return { x: (dx / d) * k, y: (dy / d) * k };
    }
    return { x: 0, y: 0 };
  }

  function reset() {
    clearKeys();
    mouse.active = false;
    touch.active = false;
    touch.id = null;
    touch.dx = 0;
    touch.dy = 0;
  }

  function getTouchState() {
    return touch;
  }

  function getMouse() {
    return mouse;
  }

  return { getSteer, reset, clearKeys, getTouchState, getMouse, isCoarse: () => state.coarse, getLastMode: () => state.lastMode };
}
