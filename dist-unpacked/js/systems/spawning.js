// NEON DODGE — fair obstacle generator. Every candidate is validated:
//  * never spawns a hazard on the player (with velocity lead),
//  * keeps at least one reachable safe route (laser gaps are clear of other hazards),
//  * respects an area budget so most of the arena always stays free,
//  * limits the number of simultaneous hazards and consecutive repeats.
import { FAIRNESS, OBSTACLE_KINDS, PLAYER } from '../data/config.js';
import {
  createObstacle,
  updateObstacle,
  obstacleDangerAt,
  obstacleDangerRatio,
  obstacleCenter,
  laserGapBlocked,
} from '../entities/obstacles.js';
import { clamp, dist } from './collision.js';

const TAU = Math.PI * 2;

export function createSpawner(rng = Math.random) {
  return {
    hazards: [],
    timer: 1.0,
    lastKind: null,
    repeat: 0,
    budgetUsed: 0,
    pendingCombo: null,
    rng,
    stats: { spawned: 0, byKind: { laser: 0, mine: 0, blade: 0, barrier: 0, field: 0 }, rejected: 0 },
    active: false,
  };
}

export function resetSpawner(sp) {
  sp.hazards.length = 0;
  sp.timer = 0.9;
  sp.lastKind = null;
  sp.repeat = 0;
  sp.budgetUsed = 0;
  sp.pendingCombo = null;
  sp.active = false;
  sp.stats = { spawned: 0, byKind: { laser: 0, mine: 0, blade: 0, barrier: 0, field: 0 }, rejected: 0 };
}

function pickKind(sp, diff, rng) {
  // Weights shift slightly with difficulty; all five types are available from the start.
  const w = {
    laser: 0.24,
    mine: 0.21,
    barrier: 0.21,
    field: 0.18,
    blade: 0.16 + diff.stageIndex * 0.015,
  };
  if (sp.lastKind) w[sp.lastKind] *= sp.repeat >= 1 ? 0.25 : 0.55;
  let total = 0;
  for (const k of OBSTACLE_KINDS) total += w[k];
  let r = rng() * total;
  for (const k of OBSTACLE_KINDS) {
    r -= w[k];
    if (r <= 0) return k;
  }
  return 'field';
}

function edgePoint(arena, rng, inset) {
  const side = Math.floor(rng() * 4);
  switch (side) {
    case 0: return { x: rng() * arena.w, y: -inset, nx: 0, ny: 1 };
    case 1: return { x: arena.w + inset, y: rng() * arena.h, nx: -1, ny: 0 };
    case 2: return { x: rng() * arena.w, y: arena.h + inset, nx: 0, ny: -1 };
    default: return { x: -inset, y: rng() * arena.h, nx: 1, ny: 0 };
  }
}

function randomPoint(arena, rng, margin) {
  return {
    x: margin + rng() * Math.max(1, arena.w - margin * 2),
    y: margin + rng() * Math.max(1, arena.h - margin * 2),
  };
}

// --- candidate builders (return obstacle or null) ---

function buildLaser(sp, ctx) {
  const { arena, player, difficulty, rng } = ctx;
  const axis = rng() < 0.5 ? 'h' : 'v';
  const len = axis === 'h' ? arena.w : arena.h;
  const crossLen = axis === 'h' ? arena.h : arena.w;
  const pos = crossLen * (0.16 + rng() * 0.68);
  const gapWidth = Math.max(170, Math.min(len * 0.72, difficulty.gapWidth));
  const warn = Math.max(0.92, 1.08 - difficulty.stageIndex * 0.03);
  const pCoord = axis === 'h' ? player.x : player.y;
  const reach = 390 * warn + gapWidth * 0.5 - player.r;
  const minC = gapWidth * 0.5 + 10;
  const maxC = len - gapWidth * 0.5 - 10;
  const lo = clamp(pCoord - reach, minC, maxC);
  const hi = clamp(pCoord + reach, minC, maxC);
  if (hi < lo) return null;

  for (let attempt = 0; attempt < 8; attempt++) {
    const gapCenter = lo + rng() * Math.max(0, hi - lo);
    const o = createObstacle('laser', { axis, pos, gapCenter, gapWidth, warn }, difficulty, arena);
    // Player must not be standing in the beam line at spawn.
    if (obstacleDangerAt(o, player.x, player.y, player.r + 8)) continue;
    // The gap must not be blocked by existing hazards.
    if (!laserGapClear(o, sp.hazards)) continue;
    return o;
  }
  return null;
}

export function laserGapClear(laser, hazards, margin = 16) {
  return !laserGapBlocked(laser, hazards, margin);
}

function buildMine(sp, ctx) {
  const { arena, player, difficulty, rng } = ctx;
  const speed = 92 * difficulty.speedMul;
  const blast = Math.min(150, 116 + difficulty.stageIndex * 6);
  const minDist = Math.max(blast + player.r + 48, speed * 0.95);
  for (let attempt = 0; attempt < 10; attempt++) {
    const e = edgePoint(arena, rng, 30);
    const x = clamp(e.x, 30, arena.w - 30);
    const y = clamp(e.y, 30, arena.h - 30);
    const d = dist(x, y, player.x, player.y);
    if (d < minDist) continue;
    const dir = Math.atan2(player.y - y, player.x - x) + (rng() - 0.5) * 0.25;
    const o = createObstacle('mine', { x, y, dir, speed: 92, blastRadius: blast }, difficulty, arena);
    return o;
  }
  return null;
}

function buildBlade(sp, ctx) {
  const { arena, player, difficulty, rng } = ctx;
  const speed = 178 * difficulty.speedMul;
  const armLength = 96;
  const reach = armLength + 14 + player.r + 58;
  for (let attempt = 0; attempt < 14; attempt++) {
    const e = edgePoint(arena, rng, 130);
    const jitter = (rng() - 0.5) * 1.05;
    const baseAngle = Math.atan2(e.ny, e.nx);
    const dir = baseAngle + jitter;
    const dx = Math.cos(dir);
    const dy = Math.sin(dir);
    const toPx = player.x - e.x;
    const toPy = player.y - e.y;
    const along = toPx * dx + toPy * dy;
    const perp = Math.abs(toPx * dy - toPy * dx);
    if (perp < reach && along > 0) {
      const tClose = along / speed;
      if (tClose < 1.2) continue;
    }
    const o = createObstacle('blade', { x: e.x, y: e.y, dir, speed: 178, armLength }, difficulty, arena);
    return o;
  }
  return null;
}

function buildBarrier(sp, ctx) {
  const { arena, player, difficulty, rng } = ctx;
  const speed = 185 * difficulty.speedMul;
  const length = Math.min(260, Math.max(170, Math.min(arena.w, arena.h) * 0.34));
  for (let attempt = 0; attempt < 12; attempt++) {
    const side = Math.floor(rng() * 4);
    const verticalMove = side === 0 || side === 2; // bar horizontal, moves vertically
    let x;
    let y;
    let angle;
    let moveDir;
    if (verticalMove) {
      angle = 0;
      const hx = length * 0.5;
      x = hx + 12 + rng() * Math.max(1, arena.w - length - 24);
      y = side === 0 ? 11 + 8 : arena.h - 11 - 8;
      moveDir = side === 0 ? Math.PI / 2 : -Math.PI / 2;
      const ahead = side === 0 ? player.y - (y + 11) : (y - 11) - player.y;
      const inLine = Math.abs(player.x - x) < hx + player.r + 34;
      if (inLine && ahead > -player.r && ahead < speed * 1.05 + player.r + 40) continue;
    } else {
      angle = Math.PI / 2;
      const hy = length * 0.5; // half-length along Y after rotation
      y = hy + 12 + rng() * Math.max(1, arena.h - length - 24);
      x = side === 1 ? arena.w - 11 - 8 : 11 + 8;
      moveDir = side === 1 ? Math.PI : 0;
      const ahead = side === 1 ? player.x - (x - 11) : (x + 11) - player.x;
      const inLine = Math.abs(player.y - y) < hy + player.r + 34;
      if (inLine && ahead > -player.r && ahead < speed * 1.05 + player.r + 40) continue;
    }
    return createObstacle('barrier', { x, y, angle, moveDir, length, speed: 185 }, difficulty, arena);
  }
  return null;
}

function buildField(sp, ctx) {
  const { arena, player, difficulty, rng } = ctx;
  const radius = Math.min(difficulty.fieldRadius, Math.min(arena.w, arena.h) * 0.3);
  for (let attempt = 0; attempt < 14; attempt++) {
    const p = randomPoint(arena, rng, radius + 14);
    const d = dist(p.x, p.y, player.x, player.y);
    if (d < radius + player.r + 70) continue;
    if (d > radius + 560) continue;
    const o = createObstacle('field', { x: p.x, y: p.y, radius }, difficulty, arena);
    let overlap = false;
    for (const h of sp.hazards) {
      if (h.kind === 'field' && dist(h.x, h.y, o.x, o.y) < (h.radius + o.radius) * 0.72) {
        overlap = true;
        break;
      }
    }
    if (overlap) continue;
    return o;
  }
  return null;
}

const BUILDERS = {
  laser: buildLaser,
  mine: buildMine,
  blade: buildBlade,
  barrier: buildBarrier,
  field: buildField,
};

export function computeBudget(hazards, arena) {
  let sum = 0;
  for (const h of hazards) {
    if (!h.done) sum += obstacleDangerRatio(h, arena);
  }
  return sum;
}

// A new hazard must not cover the safe gap of a laser that is still telegraphing:
// the player may already be moving toward that gap to dodge the upcoming beam.
function blocksTelegraphGap(o, hazards, margin = 16) {
  for (const h of hazards) {
    if (h.kind !== 'laser' || h.done) continue;
    if (h.age >= h.warn + h.activeTime) continue;
    if (laserGapBlocked(h, [o], margin)) return true;
  }
  return false;
}

function validateCandidate(o, sp, ctx) {
  const { arena, player } = ctx;
  const ratio = obstacleDangerRatio(o, arena);
  if (sp.budgetUsed + ratio > FAIRNESS.maxAreaBudget + 1e-9) return false;

  const leadX = player.x + player.vx * FAIRNESS.leadTime;
  const leadY = player.y + player.vy * FAIRNESS.leadTime;
  if (obstacleDangerAt(o, leadX, leadY, player.r + 8)) return false;

  // Do not drop two fields directly on top of each other.
  if (o.kind === 'field') {
    for (const h of sp.hazards) {
      if (h.kind === 'field' && dist(h.x, h.y, o.x, o.y) < (h.radius + o.radius) * 0.72) return false;
    }
  }
  // Laser gaps must stay clear of existing hazards (already checked in builder, re-check defensively).
  if (o.kind === 'laser' && !laserGapClear(o, sp.hazards)) return false;
  // Keep telegraphing lasers' gaps open for newly spawned hazards.
  if (blocksTelegraphGap(o, sp.hazards)) return false;

  // Do not spawn a new hazard right on top of an existing one's centre.
  const c = obstacleCenter(o);
  for (const h of sp.hazards) {
    if (h.kind === 'laser' || o.kind === 'laser') continue;
    const hc = obstacleCenter(h);
    if (dist(c.x, c.y, hc.x, hc.y) < 42) return false;
  }
  return true;
}

export function trySpawn(sp, ctx, forcedKind) {
  const { arena, difficulty, rng } = ctx;
  if (sp.hazards.length >= difficulty.maxHazards) return null;
  sp.budgetUsed = computeBudget(sp.hazards, arena);

  const tries = forcedKind ? 1 : 3;
  for (let i = 0; i < tries; i++) {
    const kind = forcedKind || pickKind(sp, difficulty, rng);
    const builder = BUILDERS[kind];
    const o = builder(sp, ctx);
    if (!o) { sp.stats.rejected++; continue; }
    if (!validateCandidate(o, sp, ctx)) { sp.stats.rejected++; continue; }

    sp.hazards.push(o);
    sp.budgetUsed = computeBudget(sp.hazards, arena);
    sp.stats.spawned++;
    sp.stats.byKind[kind]++;
    if (sp.lastKind === kind) sp.repeat++;
    else { sp.lastKind = kind; sp.repeat = 0; }
    if (ctx.onEvent) ctx.onEvent('spawn', { kind, x: obstacleCenter(o).x, y: obstacleCenter(o).y });

    // Late stages: sometimes schedule a fair follow-up hazard.
    if (!forcedKind && difficulty.combo >= 1 && !sp.pendingCombo && rng() < 0.14 + difficulty.combo * 0.05) {
      sp.pendingCombo = { delay: 0.5 + rng() * 0.35 };
    }
    return o;
  }
  return null;
}

export function updateSpawner(sp, dt, ctx) {
  const { arena, difficulty, rng } = ctx;
  sp.active = true;

  // Update hazards. `hazards` lets a laser verify its gap before firing.
  const hazardCtx = ctx.hazards ? ctx : { ...ctx, hazards: sp.hazards };
  for (let i = 0; i < sp.hazards.length; i++) {
    updateObstacle(sp.hazards[i], dt, hazardCtx);
  }
  // Post-pass: a beam must never stay active while its safe gap is occupied
  // (for example a barrier that slid into the gap during this very frame).
  for (const h of sp.hazards) {
    if (h.kind !== 'laser' || h.done) continue;
    if (h.age >= h.warn && h.age < h.warn + h.activeTime && laserGapBlocked(h, sp.hazards)) {
      h.done = true;
      if (ctx.onEvent) ctx.onEvent('laserCancel', { kind: 'laser' });
    }
  }
  // Remove finished hazards and emit dodge events.
  for (let i = sp.hazards.length - 1; i >= 0; i--) {
    const h = sp.hazards[i];
    if (h.done) {
      sp.hazards.splice(i, 1);
      if (ctx.onEvent) ctx.onEvent('dodge', { kind: h.kind });
    }
  }
  sp.budgetUsed = computeBudget(sp.hazards, arena);

  if (!ctx.spawnEnabled) return;

  if (sp.pendingCombo) {
    sp.pendingCombo.delay -= dt;
    if (sp.pendingCombo.delay <= 0) {
      sp.pendingCombo = null;
      const forced = rng() < 0.35 ? 'field' : undefined;
      trySpawn(sp, ctx, forced);
    }
  }

  sp.timer -= dt;
  if (sp.timer <= 0) {
    const spawned = trySpawn(sp, ctx);
    if (spawned) {
      sp.timer = difficulty.spawnInterval * (0.86 + rng() * 0.28);
    } else {
      sp.timer = 0.2;
    }
  }
}
