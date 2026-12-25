// NEON DODGE — audio facade (Web Audio API only, no audio files).
// One AudioContext for the whole session: a sound-effects bus and a music bus with separate
// volumes, plus the procedural synthwave engine (js/audio/music.js). The context is created on
// the first user gesture; suspend/resume keeps the game in sync with the platform (pause, hidden
// tab, fullscreen ads) without creating extra contexts or leaking timers.

import { createMusicEngine } from '../audio/music.js';

function clamp01(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

export function createAudio() {
  let ctx = null;
  let master = null;
  let sfxBus = null;
  let musicBus = null;
  let music = null;
  let noiseBuffer = null;
  let contextCount = 0;

  let sfxVolume = 0.7;
  let musicVolume = 0.55;
  let muted = false;
  let musicOn = true;
  let intensity = 0;
  let suspended = false;

  function ready() {
    return !!ctx && ctx.state === 'running';
  }

  function applyGains(immediate = false) {
    if (!ctx || !sfxBus || !musicBus) return;
    const now = ctx.currentTime;
    const tau = immediate ? 0 : 0.04;
    try {
      const sfxGain = muted ? 0 : sfxVolume;
      const musicGain = musicOn ? musicVolume : 0;
      if (immediate) {
        sfxBus.gain.value = sfxGain;
        musicBus.gain.value = musicGain;
      } else {
        sfxBus.gain.setTargetAtTime(sfxGain, now, tau);
        musicBus.gain.setTargetAtTime(musicGain, now, 0.06);
      }
    } catch (e) { /* ignore */ }
  }

  function makeNoise() {
    const len = Math.floor(ctx.sampleRate * 1.0);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let seed = 1234567;
    for (let i = 0; i < len; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      data[i] = (seed / 4294967296) * 2 - 1;
    }
    return buf;
  }

  function onCtxState() {
    if (!ctx || !music) return;
    if (ctx.state === 'running') {
      if (musicOn && !suspended) music.start();
    } else {
      music.stop();
    }
  }

  // Serializes suspend()/resume() calls on the context. Overlapping calls (e.g. a quick
  // pause -> resume) could otherwise leave the context stuck in "running" or "suspended".
  let ctxOp = Promise.resolve();
  function enqueueOp(fn) {
    ctxOp = ctxOp.then(fn, fn).catch(() => {});
    return ctxOp;
  }

  function tryResumeCtx() {
    if (!ctx) return;
    const c = ctx;
    enqueueOp(() => (c.state === 'running' ? null : c.resume())).then(() => {
      if (!suspended && musicOn && music && c.state === 'running' && !music.isRunning()) music.start();
    });
  }

  // Called from real user gestures only (pointerdown / keydown / button handlers).
  function unlock() {
    if (ctx) {
      if (!suspended && ctx.state !== 'running') tryResumeCtx();
      return;
    }
    try {
      const AC = typeof window !== 'undefined' ? (window.AudioContext || window.webkitAudioContext) : null;
      if (!AC) return;
      ctx = new AC();
      contextCount++;
      master = ctx.createGain();
      master.gain.value = 1;
      master.connect(ctx.destination);
      sfxBus = ctx.createGain();
      sfxBus.gain.value = muted ? 0 : sfxVolume;
      sfxBus.connect(master);
      musicBus = ctx.createGain();
      musicBus.gain.value = musicOn ? musicVolume : 0;
      musicBus.connect(master);
      noiseBuffer = makeNoise();
      music = createMusicEngine({ ctx, destination: musicBus, noiseBuffer, getIntensity: () => intensity });
      ctx.onstatechange = onCtxState;
      if (ctx.state === 'running') {
        if (musicOn && !suspended) music.start();
      } else {
        tryResumeCtx();
      }
    } catch (e) {
      ctx = null;
      master = null;
      sfxBus = null;
      musicBus = null;
      music = null;
      noiseBuffer = null;
    }
  }

  function tone(opts) {
    if (!ready()) return;
    const { freq = 440, to = freq, type = 'sine', dur = 0.15, gain = 0.15, delay = 0, bus = sfxBus, attack = 0.006 } = opts;
    try {
      const t0 = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(Math.max(20, freq), t0);
      if (to !== freq) osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), t0 + dur);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t0 + attack);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(g);
      g.connect(bus);
      osc.start(t0);
      osc.stop(t0 + dur + 0.04);
    } catch (e) { /* ignore */ }
  }

  function noise(opts) {
    if (!ready() || !noiseBuffer) return;
    const { dur = 0.3, gain = 0.25, freq = 800, q = 0.8, delay = 0, type = 'bandpass', bus = sfxBus } = opts;
    try {
      const t0 = ctx.currentTime + delay;
      const src = ctx.createBufferSource();
      src.buffer = noiseBuffer;
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      const g = ctx.createGain();
      g.gain.setValueAtTime(Math.max(0.0002, gain), t0);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      src.connect(f);
      f.connect(g);
      g.connect(bus);
      src.start(t0);
      src.stop(t0 + dur + 0.03);
    } catch (e) { /* ignore */ }
  }

  // ---------- public controls ----------

  function setSfxVolume(v) {
    sfxVolume = clamp01(v);
    applyGains();
  }

  // Backwards-compatible alias: the historical "volume" setting is the sound effects volume.
  function setVolume(v) {
    setSfxVolume(v);
  }

  function setMusicVolume(v) {
    musicVolume = clamp01(v);
    applyGains();
  }

  function setMuted(m) {
    muted = !!m;
    applyGains();
  }

  function setMusicEnabled(on) {
    musicOn = !!on;
    applyGains();
    if (!ctx || !music) return;
    if (musicOn) {
      if (ctx.state === 'running' && !suspended) music.start();
    } else {
      // Disabling the music stops the scheduler (not only mutes the bus).
      music.stop();
    }
  }

  function setIntensity(stage) {
    intensity = Math.max(0, Math.min(4, Number(stage) || 0));
  }

  function suspend() {
    suspended = true;
    if (music) music.stop();
    if (!ctx) return;
    const c = ctx;
    enqueueOp(() => (c.state === 'running' ? c.suspend() : null));
  }

  function resume() {
    suspended = false;
    if (!ctx) return;
    // Always ask the context to resume: this also settles a pending suspend() race.
    tryResumeCtx();
  }

  function getDebugState() {
    return {
      volume: sfxVolume,
      sfxVolume,
      musicVolume,
      muted,
      musicOn,
      intensity,
      suspended,
      hasContext: !!ctx,
      ctxState: ctx ? ctx.state : 'none',
      contextCount,
      musicRunning: music ? music.isRunning() : false,
      musicStarts: music ? music.getStarts() : 0,
      musicStep: music ? music.getStep() : 0,
    };
  }

  // ---------- SFX ----------

  const sfx = {
    click() {
      tone({ freq: 640, type: 'square', dur: 0.05, gain: 0.07 });
      tone({ freq: 960, type: 'sine', dur: 0.07, gain: 0.06, delay: 0.012 });
    },
    back() {
      tone({ freq: 440, to: 280, type: 'triangle', dur: 0.1, gain: 0.08 });
    },
    start() {
      tone({ freq: 330, to: 440, type: 'sine', dur: 0.1, gain: 0.12 });
      tone({ freq: 440, to: 660, type: 'sine', dur: 0.12, gain: 0.12, delay: 0.08 });
    },
    pause() {
      tone({ freq: 520, to: 360, type: 'triangle', dur: 0.12, gain: 0.1 });
    },
    orb(combo = 1) {
      const base = 520 + Math.min(7, Math.max(0, combo - 1)) * 55;
      tone({ freq: base, to: base * 1.5, type: 'sine', dur: 0.12, gain: 0.15 });
      tone({ freq: base * 2, type: 'triangle', dur: 0.09, gain: 0.05, delay: 0.03 });
    },
    dodge() {
      tone({ freq: 780, to: 920, type: 'sine', dur: 0.045, gain: 0.03 });
    },
    warning() {
      tone({ freq: 880, type: 'square', dur: 0.07, gain: 0.05 });
      tone({ freq: 880, type: 'square', dur: 0.07, gain: 0.05, delay: 0.12 });
    },
    boom() {
      noise({ dur: 0.42, gain: 0.3, freq: 280, q: 0.7 });
      tone({ freq: 150, to: 42, type: 'sine', dur: 0.45, gain: 0.26 });
    },
    hit() {
      noise({ dur: 0.55, gain: 0.42, freq: 420, q: 0.6 });
      tone({ freq: 230, to: 38, type: 'sawtooth', dur: 0.55, gain: 0.28 });
      tone({ freq: 92, to: 30, type: 'square', dur: 0.35, gain: 0.16 });
    },
    stageUp() {
      [523, 659, 784, 1046].forEach((f, i) => {
        tone({ freq: f, type: 'triangle', dur: 0.16, gain: 0.11, delay: i * 0.075 });
      });
    },
    gameOver() {
      [440, 330, 247, 165].forEach((f, i) => {
        tone({ freq: f, to: f * 0.82, type: 'sawtooth', dur: 0.2, gain: 0.12, delay: i * 0.13 });
      });
    },
    reward() {
      [660, 880, 1320].forEach((f, i) => {
        tone({ freq: f, type: 'sine', dur: 0.16, gain: 0.13, delay: i * 0.085 });
      });
    },
    error() {
      tone({ freq: 170, to: 120, type: 'square', dur: 0.18, gain: 0.1 });
    },
  };

  return {
    unlock,
    suspend,
    resume,
    setVolume,
    setSfxVolume,
    setMusicVolume,
    setMuted,
    setMusicEnabled,
    setIntensity,
    sfx,
    isSuspended: () => (!ctx ? true : ctx.state !== 'running'),
    isUnlocked: () => !!ctx,
    hasContext: () => !!ctx,
    isMusicRunning: () => !!(music && music.isRunning()),
    getDebugState,
    _internal: getDebugState,
  };
}
