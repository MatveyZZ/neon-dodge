// NEON DODGE — requestAnimationFrame loop with clamped delta time and FPS tracking.

export function createLoop(update, render) {
  let rafId = 0;
  let running = false;
  let lastTime = 0;
  let elapsed = 0;
  let frames = 0;
  let fpsTimer = 0;
  let fps = 60;
  let slowFrames = 0;

  function frame(now) {
    if (!running) return;
    rafId = requestAnimationFrame(frame);
    let dt = (now - lastTime) / 1000;
    lastTime = now;
    if (!Number.isFinite(dt) || dt < 0) dt = 0;
    if (dt > 0.1) dt = 0.1; // tab switch / hitch protection
    elapsed += dt;

    update(dt, elapsed);
    render(elapsed);

    frames++;
    fpsTimer += dt;
    if (dt > 0.034) slowFrames++;
    if (fpsTimer >= 0.5) {
      fps = Math.round(frames / fpsTimer);
      frames = 0;
      fpsTimer = 0;
      slowFrames = 0;
    }
  }

  function start() {
    if (running) return;
    running = true;
    lastTime = performance.now();
    rafId = requestAnimationFrame(frame);
  }

  function stop() {
    running = false;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
  }

  function isRunning() {
    return running;
  }

  return {
    start,
    stop,
    isRunning,
    getElapsed: () => elapsed,
    getFps: () => fps,
    getSlowFrames: () => slowFrames,
  };
}
