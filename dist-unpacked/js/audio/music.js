// NEON DODGE — procedural synthwave soundtrack (Web Audio API only, no samples, no files).
// One continuous 4-bar loop (A minor: Am - F - C - G) scheduled with a short look-ahead:
// deep synth bass, atmospheric pads, an original arpeggio melody and soft percussion.
// The same scheduler plays in the menu and during gameplay; it is only stopped on pause,
// fullscreen ads or a hidden tab and restarted by the audio facade (js/systems/audio.js).

const STEP_DUR = 0.15; // 16th note at 100 BPM
const STEPS_PER_BAR = 16;
const BARS = 4;
const LOOP_STEPS = STEPS_PER_BAR * BARS;
const BAR_DUR = STEP_DUR * STEPS_PER_BAR;

// Chord progression: root frequency (octave 1-2) and chord tones in semitones from the root.
const PROGRESSION = [
  { root: 55.0, chord: [0, 3, 7, 12] }, // Am
  { root: 43.65, chord: [0, 4, 7, 12] }, // F
  { root: 65.41, chord: [0, 4, 7, 12] }, // C
  { root: 49.0, chord: [0, 4, 7, 12] }, // G
];

// 16-step bass riff per bar (semitone offsets from the chord root, null = rest).
const BASS_RIFF = [0, null, 0, 12, null, 0, 7, null, 0, null, 12, null, 7, null, 10, 7];
// Original 16-step melody per bar (offsets above the chord root + 2 octaves, null = rest).
const MELODY_RIFF = [12, null, 7, 12, null, 15, 12, null, 19, null, 15, 12, null, 10, 7, null];
// Soft percussion per 16th step: k = kick, s = snare, h = hat.
const DRUM_PATTERN = ['k', null, 'h', null, 's', null, 'h', null, 'k', null, 'h', null, 's', null, 'h', 'h'];

function noteFreq(base, semis) {
  return base * Math.pow(2, semis / 12);
}

export function createMusicEngine({ ctx, destination, noiseBuffer, getIntensity }) {
  let timer = null;
  let nextTime = 0;
  let step = 0;
  let running = false;
  let starts = 0;

  function intensity() {
    const v = getIntensity ? Number(getIntensity()) || 0 : 0;
    return Math.max(0, Math.min(4, v));
  }

  function playBass(semis, root, t0, inten) {
    const osc = ctx.createOscillator();
    const filt = ctx.createBiquadFilter();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(noteFreq(root, semis), t0);
    filt.type = 'lowpass';
    filt.Q.value = 4;
    filt.frequency.setValueAtTime(460 + inten * 110, t0);
    filt.frequency.exponentialRampToValueAtTime(150, t0 + 0.2);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.15 + inten * 0.008, t0 + 0.014);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.27);
    osc.connect(filt);
    filt.connect(g);
    g.connect(destination);
    osc.start(t0);
    osc.stop(t0 + 0.3);
  }

  function playPad(chord, root, t0, inten) {
    // One filtered chord per bar: 3 oscillators -> shared lowpass -> shared gain (cheap on mobile).
    const filt = ctx.createBiquadFilter();
    const g = ctx.createGain();
    filt.type = 'lowpass';
    filt.Q.value = 0.6;
    filt.frequency.setValueAtTime(700 + inten * 70, t0);
    filt.frequency.linearRampToValueAtTime(900 + inten * 70, t0 + BAR_DUR);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(0.03 + inten * 0.004, t0 + 0.8);
    g.gain.setValueAtTime(0.03 + inten * 0.004, t0 + BAR_DUR - 0.55);
    g.gain.linearRampToValueAtTime(0.0001, t0 + BAR_DUR + 0.2);
    filt.connect(g);
    g.connect(destination);
    const notes = [chord[0], chord[1], chord[2]];
    for (let i = 0; i < notes.length; i++) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(noteFreq(root, notes[i] + 24), t0);
      osc.detune.setValueAtTime(i === 1 ? 6 : -5, t0);
      osc.connect(filt);
      osc.start(t0);
      osc.stop(t0 + BAR_DUR + 0.25);
    }
  }

  function playMelody(semis, root, t0, inten) {
    const osc = ctx.createOscillator();
    const filt = ctx.createBiquadFilter();
    const g = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(noteFreq(root, semis + 24), t0);
    filt.type = 'lowpass';
    filt.frequency.value = 1500 + inten * 120;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.012 + inten * 0.0035, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.15);
    osc.connect(filt);
    filt.connect(g);
    g.connect(destination);
    osc.start(t0);
    osc.stop(t0 + 0.18);
  }

  function playKick(t0) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(105, t0);
    osc.frequency.exponentialRampToValueAtTime(44, t0 + 0.12);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.15, t0 + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.16);
    osc.connect(g);
    g.connect(destination);
    osc.start(t0);
    osc.stop(t0 + 0.2);
  }

  function playNoise(t0, dur, gain, filterType, freq, q) {
    if (!noiseBuffer) return;
    const src = ctx.createBufferSource();
    const filt = ctx.createBiquadFilter();
    const g = ctx.createGain();
    src.buffer = noiseBuffer;
    filt.type = filterType;
    filt.frequency.value = freq;
    filt.Q.value = q;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(filt);
    filt.connect(g);
    g.connect(destination);
    src.start(t0);
    src.stop(t0 + dur + 0.03);
  }

  function scheduleStep(globalStep, t0) {
    if (!ctx) return;
    const inten = intensity();
    const bar = Math.floor(globalStep / STEPS_PER_BAR) % BARS;
    const s = globalStep % STEPS_PER_BAR;
    const chord = PROGRESSION[bar];

    const bass = BASS_RIFF[s];
    if (bass !== null) {
      try { playBass(bass, chord.root, t0, inten); } catch (e) { /* ignore */ }
    }
    if (s === 0) {
      try { playPad(chord.chord, chord.root, t0, inten); } catch (e) { /* ignore */ }
    }
    const mel = MELODY_RIFF[s];
    if (mel !== null) {
      try { playMelody(mel, chord.root, t0, inten); } catch (e) { /* ignore */ }
    }
    const drum = DRUM_PATTERN[s];
    if (drum === 'k') {
      try { playKick(t0); } catch (e) { /* ignore */ }
    } else if (drum === 's') {
      try { playNoise(t0, 0.12, 0.04 + inten * 0.004, 'bandpass', 1800, 0.8); } catch (e) { /* ignore */ }
    } else if (drum === 'h') {
      try { playNoise(t0, 0.045, 0.016 + inten * 0.003, 'highpass', 6500, 0.7); } catch (e) { /* ignore */ }
    }
  }

  function tick() {
    if (!running || !ctx || ctx.state !== 'running') return;
    try {
      if (nextTime < ctx.currentTime - 0.5) nextTime = ctx.currentTime + 0.05;
      while (nextTime < ctx.currentTime + 0.28) {
        scheduleStep(step, nextTime);
        step = (step + 1) % LOOP_STEPS;
        nextTime += STEP_DUR;
      }
    } catch (e) { /* ignore scheduling errors */ }
  }

  function start() {
    if (!ctx || running) return false;
    if (ctx.state !== 'running') return false;
    running = true;
    starts++;
    nextTime = ctx.currentTime + 0.08;
    step = 0;
    timer = setInterval(tick, 80);
    tick();
    return true;
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    running = false;
  }

  return {
    start,
    stop,
    isRunning: () => running,
    getStarts: () => starts,
    getStep: () => step,
    getNextTime: () => nextTime,
    getLoopSteps: () => LOOP_STEPS,
    getStepDuration: () => STEP_DUR,
  };
}
