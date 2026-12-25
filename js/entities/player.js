// NEON DODGE — player energy core physics (pure state, no DOM).
import { PLAYER, getSkin } from '../data/config.js';
import { clamp } from '../systems/collision.js';

export function createPlayer(skinId = 'cyan') {
  return {
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    r: PLAYER.radius,
    skinId,
    trail: [],
    trailTick: 0,
    pulse: 0,
    hitFlash: 0,
    moveAmount: 0,
    facing: 0,
  };
}

export function resetPlayer(player, arena, skinId) {
  player.x = arena.w * 0.5;
  player.y = arena.h * 0.5;
  player.vx = 0;
  player.vy = 0;
  player.trail.length = 0;
  player.trailTick = 0;
  player.pulse = 0;
  player.hitFlash = 0;
  player.moveAmount = 0;
  if (skinId) player.skinId = skinId;
}

// steer: {x, y} desired direction, length 0..1
export function updatePlayer(player, dt, steer, arena) {
  if (dt <= 0) return;
  const sx = clamp(steer && Number.isFinite(steer.x) ? steer.x : 0, -1, 1);
  const sy = clamp(steer && Number.isFinite(steer.y) ? steer.y : 0, -1, 1);
  const mag = Math.hypot(sx, sy);
  const nx = mag > 1 ? sx / mag : sx;
  const ny = mag > 1 ? sy / mag : sy;

  player.vx += nx * PLAYER.accel * dt;
  player.vy += ny * PLAYER.accel * dt;

  // Exponential drag makes stops smooth and frame-rate independent.
  const drag = Math.exp(-PLAYER.drag * dt);
  player.vx *= drag;
  player.vy *= drag;

  const speed = Math.hypot(player.vx, player.vy);
  if (speed > PLAYER.maxSpeed) {
    const k = PLAYER.maxSpeed / speed;
    player.vx *= k;
    player.vy *= k;
  }
  if (speed < 1.2 && mag < 0.05) {
    player.vx = 0;
    player.vy = 0;
  }

  player.x += player.vx * dt;
  player.y += player.vy * dt;

  const m = PLAYER.margin;
  if (player.x < m) { player.x = m; if (player.vx < 0) player.vx = 0; }
  if (player.x > arena.w - m) { player.x = arena.w - m; if (player.vx > 0) player.vx = 0; }
  if (player.y < m) { player.y = m; if (player.vy < 0) player.vy = 0; }
  if (player.y > arena.h - m) { player.y = arena.h - m; if (player.vy > 0) player.vy = 0; }

  player.moveAmount = Math.min(1, Math.hypot(player.vx, player.vy) / PLAYER.maxSpeed);
  if (player.moveAmount > 0.05) {
    player.facing = Math.atan2(player.vy, player.vx);
  }

  // Trail points (limited, no allocations in the hot loop beyond small objects).
  player.trailTick += dt;
  const last = player.trail[player.trail.length - 1];
  const needPoint = !last || Math.hypot(player.x - last.x, player.y - last.y) > 4;
  if (needPoint && player.trailTick >= 0.012) {
    player.trailTick = 0;
    player.trail.push({ x: player.x, y: player.y });
    if (player.trail.length > PLAYER.trailLength) player.trail.shift();
  }
  if (player.pulse > 0) player.pulse = Math.max(0, player.pulse - dt * 2.6);
  if (player.hitFlash > 0) player.hitFlash = Math.max(0, player.hitFlash - dt * 3);
}

export function playerSkin(player) {
  return getSkin(player.skinId);
}
