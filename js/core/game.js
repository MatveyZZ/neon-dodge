// NEON DODGE — game controller: run lifecycle, tutorial, pause, collisions, rendering scene.
import { QUALITY, STAGES, getSkin } from '../data/config.js';
import { difficultyAt } from './difficulty.js';
import { createPlayer, resetPlayer, updatePlayer } from '../entities/player.js';
import { createParticles } from '../entities/particles.js';
import { createCollectibles, resetCollectibles, updateCollectibles, spawnOrbAt } from '../entities/collectibles.js';
import { createSpawner, resetSpawner, updateSpawner } from '../systems/spawning.js';
import { createScoring } from '../systems/scoring.js';
import {
  createEffects,
  resetEffects,
  addShake,
  addFlash,
  addChroma,
  addRing,
  addText,
  updateEffects,
} from '../systems/effects.js';
import { createObstacle, obstacleCollides } from '../entities/obstacles.js';

export function createGame({ renderer, audio, input, callbacks = {}, rng = Math.random }) {
  const particles = createParticles(460);
  const collectibles = createCollectibles();
  const spawner = createSpawner(rng);
  const scoring = createScoring();
  const effects = createEffects();
  const player = createPlayer('cyan');

  let mode = 'idle'; // idle | run | tutorial | paused | over
  let pausedFrom = null;
  let pauseSource = null;
  let runTime = 0;
  let stageIndex = 0;
  let arena = renderer.getArena();
  let qualityKey = 'medium';
  let ambientT = 0;
  let tutorial = { step: 0, orbs: 0, hitCooldown: 0 };
  let tutorialLaser = null;

  function call(name, arg) {
    if (callbacks[name]) {
      try { callbacks[name](arg); } catch (e) { /* UI errors must not break the loop */ }
    }
  }

  function setQuality(key) {
    qualityKey = QUALITY[key] ? key : 'medium';
    const res = renderer.setQuality(qualityKey);
    particles.setBudget(QUALITY[qualityKey].maxParticles);
    if (res && res.arenaChanged) {
      rescaleWorld(arena, res.arena);
      arena = res.arena;
    }
    return res;
  }

  function resize() {
    const res = renderer.applySize();
    if (res.arenaChanged) {
      rescaleWorld(arena, res.arena);
      arena = res.arena;
    }
    return res;
  }

  // Keeps an ongoing run playable when the viewport / orientation changes.
  function rescaleWorld(oldA, newA) {
    if (!oldA || !newA || (oldA.w === newA.w && oldA.h === newA.h)) return;
    const fx = newA.w / oldA.w;
    const fy = newA.h / oldA.h;
    player.x *= fx;
    player.y *= fy;
    for (const p of player.trail) { p.x *= fx; p.y *= fy; }
    for (const orb of collectibles.orbs) { orb.x *= fx; orb.y *= fy; }
    for (const h of spawner.hazards) {
      if (h.kind === 'laser') {
        if (h.axis === 'h') {
          h.pos *= fy;
          h.gapCenter *= fx;
          h.len = newA.w;
        } else {
          h.pos *= fx;
          h.gapCenter *= fy;
          h.len = newA.h;
        }
        h.gapStart = h.gapCenter - h.gapWidth * 0.5;
        h.gapEnd = h.gapCenter + h.gapWidth * 0.5;
      } else {
        h.x *= fx;
        h.y *= fy;
        if (h.kind === 'field') {
          h.x = Math.max(0, Math.min(newA.w, h.x));
          h.y = Math.max(0, Math.min(newA.h, h.y));
        }
      }
    }
    effects.rings.length = 0;
    effects.texts.length = 0;
  }

  // ---------- run lifecycle ----------

  function prepareWorld() {
    resetPlayer(player, arena, player.skinId);
    resetSpawner(spawner);
    resetCollectibles(collectibles);
    resetEffects(effects);
    particles.clear();
    input.reset();
    scoring.reset();
    runTime = 0;
    stageIndex = 0;
    pausedFrom = null;
    pauseSource = null;
    tutorialLaser = null;
    audio.setIntensity(0);
  }

  function startRun() {
    prepareWorld();
    mode = 'run';
    call('onRunStart');
    call('onStageChange', 0);
  }

  function startTutorial() {
    prepareWorld();
    mode = 'tutorial';
    tutorial = { step: 1, orbs: 0, hitCooldown: 0 };
    const cx = arena.w * 0.5;
    const cy = arena.h * 0.5;
    const ox = Math.min(230, arena.w * 0.23);
    const oy = Math.min(170, arena.h * 0.18);
    spawnOrbAt(collectibles, cx - ox, cy - oy, 90);
    spawnOrbAt(collectibles, cx + ox, cy + oy, 90);
    call('onTutorialStep', 1);
  }

  function tutorialNext() {
    if (mode !== 'tutorial') return false;
    if (tutorial.step >= 3) {
      call('onTutorialComplete', true);
      startRun();
      return true;
    }
    return false;
  }

  function tutorialSkip() {
    if (mode !== 'tutorial') return false;
    call('onTutorialComplete', false);
    startRun();
    return true;
  }

  function startTutorialLaser() {
    const diff = difficultyAt(0);
    const gapWidth = Math.max(210, Math.min(arena.w * 0.4, 300));
    tutorialLaser = createObstacle(
      'laser',
      {
        axis: 'h',
        pos: arena.h * 0.5,
        gapCenter: Math.min(arena.w - gapWidth * 0.5 - 20, Math.max(gapWidth * 0.5 + 20, arena.w * 0.3)),
        gapWidth,
        warn: 2.5,
        activeTime: 0.6,
      },
      diff,
      arena
    );
    tutorialLaser.isTutorial = true;
    spawner.hazards.push(tutorialLaser);
    addRing(effects, player.x, player.y, { maxRadius: 90, color: '#FFB020', width: 3, life: 0.5 });
    audio.sfx.warning();
  }

  function pause(reason = 'user') {
    if (mode !== 'run' && mode !== 'tutorial') return false;
    pausedFrom = mode;
    mode = 'paused';
    pauseSource = reason === 'user' ? 'user' : 'auto';
    audio.sfx.pause();
    audio.suspend();
    call('onPause', pauseSource);
    return true;
  }

  function resume(reason = 'user') {
    if (mode !== 'paused') return false;
    if (pauseSource === 'user' && reason !== 'user') return false;
    mode = pausedFrom || 'run';
    pausedFrom = null;
    pauseSource = null;
    audio.resume();
    call('onResume', reason);
    return true;
  }

  function endRun() {
    if (mode !== 'run') return;
    mode = 'over';
    const skin = getSkin(player.skinId);
    addShake(effects, 28);
    addFlash(effects, 0.5, '#FF2BD6');
    addChroma(effects, 1);
    addRing(effects, player.x, player.y, { maxRadius: 280, life: 0.7, color: '#FF2BD6', width: 6 });
    addRing(effects, player.x, player.y, { maxRadius: 160, life: 0.45, color: '#EAF6FF', width: 4 });
    particles.burst(player.x, player.y, skin.primary, 46, { speed: 430, life: 0.9, size: 4 });
    particles.burst(player.x, player.y, '#FFFFFF', 20, { speed: 300, life: 0.6, size: 3 });
    player.hitFlash = 1;
    audio.sfx.hit();
    audio.sfx.gameOver();
    const snapshot = getRunSummary();
    call('onRunEnd', snapshot);
  }

  function getRunSummary() {
    const s = scoring.snapshot();
    return {
      score: s.score,
      time: s.time,
      orbs: s.orbs,
      dodged: s.dodged,
      maxCombo: s.maxCombo,
      stageIndex,
      stageId: STAGES[Math.min(STAGES.length - 1, stageIndex)].id,
    };
  }

  // ---------- world event handlers ----------

  function handleWorldEvent(type, data) {
    switch (type) {
      case 'spawn':
        if (data.kind === 'laser' || data.kind === 'field') audio.sfx.warning();
        break;
      case 'mineArm':
        audio.sfx.warning();
        break;
      case 'explode':
        particles.burst(data.x, data.y, '#FF2BD6', 24, { speed: 330, life: 0.6, size: 3.6 });
        addRing(effects, data.x, data.y, { maxRadius: data.radius, life: 0.42, color: '#FF3B5C', width: 5 });
        addShake(effects, 10);
        audio.sfx.boom();
        break;
      case 'dodge':
        scoring.dodge();
        audio.sfx.dodge();
        break;
      default:
        break;
    }
  }

  function handleOrb(orb) {
    const before = scoring.snapshot();
    const gain = scoring.collectOrb();
    player.pulse = 1;
    particles.burst(orb.x, orb.y, '#00F5FF', 14, { speed: 230, life: 0.55, size: 2.6 });
    addRing(effects, orb.x, orb.y, { maxRadius: 72, life: 0.35, color: '#00F5FF', width: 3 });
    addText(effects, orb.x, orb.y - 16, `+${gain}`, '#EAF6FF');
    audio.sfx.orb(before.combo + 1);
  }

  // ---------- per-frame updates ----------

  function updateRun(dt) {
    runTime += dt;
    const diff = difficultyAt(runTime);

    if (diff.stageIndex !== stageIndex) {
      stageIndex = diff.stageIndex;
      audio.setIntensity(stageIndex);
      audio.sfx.stageUp();
      addRing(effects, player.x, player.y, { maxRadius: 240, life: 0.6, color: '#00F5FF', width: 5 });
      addFlash(effects, 0.16, '#00F5FF');
      call('onStageChange', stageIndex);
    }

    scoring.tick(dt, stageIndex);
    updatePlayer(player, dt, input.getSteer(player), arena);

    updateSpawner(spawner, dt, {
      arena,
      player,
      difficulty: diff,
      rng: spawner.rng,
      spawnEnabled: true,
      onEvent: handleWorldEvent,
    });

    updateCollectibles(collectibles, dt, {
      arena,
      player,
      hazards: spawner.hazards,
      difficulty: diff,
      rng: spawner.rng,
      spawnEnabled: true,
      onCollect: handleOrb,
    });

    if (player.moveAmount > 0.22 && Math.random() < dt * 46) {
      particles.emitTrail(player.x, player.y, player.vx, player.vy, getSkin(player.skinId).trail);
    }

    particles.update(dt);
    updateEffects(effects, dt);

    for (const h of spawner.hazards) {
      if (obstacleCollides(h, player.x, player.y, player.r)) {
        endRun();
        return;
      }
    }
  }

  function updateTutorial(dt) {
    runTime += dt;
    const diff = difficultyAt(0);
    if (tutorial.hitCooldown > 0) tutorial.hitCooldown = Math.max(0, tutorial.hitCooldown - dt);

    updatePlayer(player, dt, input.getSteer(player), arena);

    const onCollect = (orb) => {
      tutorial.orbs += 1;
      player.pulse = 1;
      particles.burst(orb.x, orb.y, '#00F5FF', 14, { speed: 230, life: 0.55, size: 2.6 });
      addRing(effects, orb.x, orb.y, { maxRadius: 72, life: 0.35, color: '#00F5FF', width: 3 });
      addText(effects, orb.x, orb.y - 16, '+1', '#EAF6FF');
      audio.sfx.orb(tutorial.orbs);
      if (tutorial.step === 1 && tutorial.orbs >= 2) {
        tutorial.step = 2;
        call('onTutorialStep', 2);
        startTutorialLaser();
      }
    };

    updateCollectibles(collectibles, dt, {
      arena,
      player,
      hazards: spawner.hazards,
      difficulty: diff,
      rng: spawner.rng,
      spawnEnabled: false,
      onCollect,
    });

    updateSpawner(spawner, dt, {
      arena,
      player,
      difficulty: diff,
      rng: spawner.rng,
      spawnEnabled: false,
      onEvent: (type, data) => {
        if (type === 'dodge') {
          if (tutorial.step === 2) {
            tutorial.step = 3;
            addRing(effects, player.x, player.y, { maxRadius: 120, life: 0.5, color: '#2BFF9A', width: 4 });
            audio.sfx.stageUp();
            call('onTutorialStep', 3);
          }
        } else {
          handleWorldEvent(type, data);
        }
      },
    });

    if (player.moveAmount > 0.22 && Math.random() < dt * 40) {
      particles.emitTrail(player.x, player.y, player.vx, player.vy, getSkin(player.skinId).trail);
    }

    particles.update(dt);
    updateEffects(effects, dt);

    if (tutorial.step === 2 && tutorialLaser && !tutorialLaser.done && tutorial.hitCooldown <= 0) {
      if (obstacleCollides(tutorialLaser, player.x, player.y, player.r)) {
        // Tutorial never kills: explain the mistake and move the core into the gap.
        tutorial.hitCooldown = 1.1;
        addShake(effects, 12);
        addFlash(effects, 0.22, '#FFB020');
        particles.burst(player.x, player.y, '#FFB020', 18, { speed: 280, life: 0.5, size: 3 });
        audio.sfx.error();
        player.x = tutorialLaser.gapCenter;
        player.y = tutorialLaser.pos;
        player.vx = 0;
        player.vy = 0;
        player.trail.length = 0;
        call('onTutorialHit');
      }
    }
  }

  function updateAmbient(dt) {
    ambientT += dt;
    const cx = arena.w * 0.5;
    const cy = arena.h * 0.5;
    const tx = cx + Math.sin(ambientT * 0.52) * arena.w * 0.17;
    const ty = cy + Math.cos(ambientT * 0.41) * arena.h * 0.13;
    player.vx = (tx - player.x) * 3;
    player.vy = (ty - player.y) * 3;
    player.x = tx;
    player.y = ty;
    player.moveAmount = 0.45;
    player.facing = Math.atan2(player.vy, player.vx);
    player.trailTick += dt;
    if (player.trailTick > 0.03) {
      player.trailTick = 0;
      player.trail.push({ x: player.x, y: player.y });
      if (player.trail.length > 16) player.trail.shift();
    }
    if (Math.random() < dt * 22) {
      particles.emitTrail(player.x, player.y, player.vx, player.vy, getSkin(player.skinId).trail);
    }
    particles.update(dt);
    updateEffects(effects, dt);
  }

  function update(dt) {
    if (dt <= 0) return;
    switch (mode) {
      case 'run':
        updateRun(dt);
        break;
      case 'tutorial':
        updateTutorial(dt);
        break;
      case 'over':
        particles.update(dt);
        updateEffects(effects, dt);
        break;
      case 'idle':
        updateAmbient(dt);
        break;
      default:
        break;
    }
  }

  function render() {
    renderer.render({
      player,
      hazards: spawner.hazards,
      collectibles,
      particles,
      effects,
      time: mode === 'idle' ? ambientT : runTime,
      stageIndex: mode === 'idle' ? 0 : stageIndex,
    });
  }

  function getHudState() {
    const s = scoring.snapshot();
    return {
      score: s.score,
      time: s.time,
      orbs: s.orbs,
      combo: s.combo,
      comboMax: s.maxCombo,
      comboTimer: s.comboTimer,
      dodged: s.dodged,
      stageIndex,
      stageId: STAGES[Math.min(STAGES.length - 1, stageIndex)].id,
      mode,
    };
  }

  function setSkin(id) {
    player.skinId = id;
  }

  function resetToIdle() {
    prepareWorld();
    mode = 'idle';
    ambientT = 0;
    resetPlayer(player, arena, player.skinId);
  }

  return {
    startRun,
    startTutorial,
    tutorialNext,
    tutorialSkip,
    pause,
    resume,
    endRun,
    update,
    render,
    resize,
    setQuality,
    setSkin,
    resetToIdle,
    getHudState,
    getRunSummary,
    getArena: () => arena,
    getMode: () => mode,
    getPausedFrom: () => pausedFrom,
    getPauseSource: () => pauseSource,
    getTutorial: () => ({ step: tutorial.step, orbs: tutorial.orbs }),
    getSpawner: () => spawner,
    getPlayer: () => player,
    getCollectibles: () => collectibles,
    getParticles: () => particles,
    getEffects: () => effects,
    getScoring: () => scoring,
    getQualityKey: () => qualityKey,
  };
}
