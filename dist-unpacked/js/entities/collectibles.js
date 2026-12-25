// NEON DODGE — energy orbs (collectibles). Pure state + geometry, drawn by renderer.
import { obstacleDangerAt } from './obstacles.js';
import { dist } from '../systems/collision.js';

export function createCollectibles() {
  return { orbs: [], timer: 1.2, rng: Math.random };
}

export function resetCollectibles(c) {
  c.orbs.length = 0;
  c.timer = 1.1;
}

export function spawnOrbAt(c, x, y, life = 8.5) {
  const orb = { x, y, r: 11, age: 0, life, pulse: 0, phase: Math.random() * Math.PI * 2 };
  c.orbs.push(orb);
  return orb;
}

function isPositionFree(x, y, c, ctx) {
  const { player, hazards, arena } = ctx;
  const margin = 56;
  if (x < margin || y < margin || x > arena.w - margin || y > arena.h - margin) return false;
  if (dist(x, y, player.x, player.y) < 95) return false;
  for (const h of hazards) {
    if (!h.done && obstacleDangerAt(h, x, y, 30)) return false;
  }
  for (const o of c.orbs) {
    if (dist(x, y, o.x, o.y) < 50) return false;
  }
  return true;
}

export function trySpawnOrb(c, ctx) {
  const { arena, rng } = ctx;
  for (let i = 0; i < 14; i++) {
    const x = 70 + rng() * Math.max(1, arena.w - 140);
    const y = 70 + rng() * Math.max(1, arena.h - 140);
    if (!isPositionFree(x, y, c, ctx)) continue;
    return spawnOrbAt(c, x, y);
  }
  return null;
}

// ctx: { arena, player, hazards, difficulty, rng, spawnEnabled, onCollect }
export function updateCollectibles(c, dt, ctx) {
  const { player, rng } = ctx;
  for (let i = c.orbs.length - 1; i >= 0; i--) {
    const o = c.orbs[i];
    o.age += dt;
    if (o.pulse > 0) o.pulse = Math.max(0, o.pulse - dt * 3);
    if (o.age >= o.life) {
      c.orbs.splice(i, 1);
      continue;
    }
    if (player && dist(player.x, player.y, o.x, o.y) <= player.r + o.r + 5) {
      c.orbs.splice(i, 1);
      if (ctx.onCollect) ctx.onCollect(o);
    }
  }

  if (!ctx.spawnEnabled) return;
  c.timer -= dt;
  if (c.timer <= 0) {
    if (c.orbs.length < 4) {
      const orb = trySpawnOrb(c, ctx);
      c.timer = orb ? (ctx.difficulty.orbInterval * (0.8 + rng() * 0.4)) : 0.4;
    } else {
      c.timer = 0.5;
    }
  }
}

export function drawOrbs(ctx, c, t, quality) {
  for (const o of c.orbs) {
    const fadeIn = Math.min(1, o.age / 0.25);
    const fadeOut = Math.min(1, (o.life - o.age) / 0.8);
    const alpha = Math.max(0, Math.min(fadeIn, fadeOut));
    const pulse = 1 + 0.12 * Math.sin(t * 6 + o.phase);
    ctx.save();
    ctx.translate(o.x, o.y);
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = alpha;

    // outer halo
    const halo = ctx.createRadialGradient(0, 0, 2, 0, 0, 34 * pulse);
    halo.addColorStop(0, 'rgba(0,245,255,0.55)');
    halo.addColorStop(0.45, 'rgba(0,245,255,0.2)');
    halo.addColorStop(1, 'rgba(0,245,255,0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(0, 0, 34 * pulse, 0, Math.PI * 2);
    ctx.fill();

    // rotating diamond
    ctx.rotate(t * 1.6 + o.phase);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = '#EAF6FF';
    if (quality && quality.glow) {
      ctx.shadowColor = '#00F5FF';
      ctx.shadowBlur = 16;
    }
    ctx.beginPath();
    const r = o.r * pulse;
    ctx.moveTo(0, -r);
    ctx.lineTo(r * 0.82, 0);
    ctx.lineTo(0, r);
    ctx.lineTo(-r * 0.82, 0);
    ctx.closePath();
    ctx.fill();
    ctx.shadowBlur = 0;

    ctx.strokeStyle = '#00F5FF';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.rotate(-(t * 1.6 + o.phase) * 2.2);
    ctx.globalAlpha = alpha * 0.8;
    ctx.strokeStyle = '#FF2BD6';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(0, 0, r + 7 + Math.sin(t * 5 + o.phase) * 2, 0, Math.PI * 1.4);
    ctx.stroke();
    ctx.restore();
  }
}
