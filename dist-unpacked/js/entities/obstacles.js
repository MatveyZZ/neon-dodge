// NEON DODGE — five obstacle types: Laser Wall, Energy Mine, Rotating Blade,
// Moving Barrier, Energy Field. Each has its own shape, behaviour and dodge logic.
import { COLORS, PLAYER, FAIRNESS } from '../data/config.js';
import { clamp, dist, circleSegment, circleOBB } from '../systems/collision.js';

const TAU = Math.PI * 2;

function easeOut(p) {
  const x = clamp(p, 0, 1);
  return 1 - (1 - x) * (1 - x);
}

// ---------- factories ----------

function makeLaser(params, diff, arena) {
  const axis = params.axis === 'v' ? 'v' : 'h';
  const len = axis === 'h' ? arena.w : arena.h;
  const gapWidth = Math.max(160, Math.min(len * 0.7, params.gapWidth || diff.gapWidth));
  const gapCenter = clamp(params.gapCenter, gapWidth * 0.5 + 12, len - gapWidth * 0.5 - 12);
  return {
    kind: 'laser',
    axis,
    len,
    pos: params.pos,
    gapCenter,
    gapWidth,
    gapStart: gapCenter - gapWidth * 0.5,
    gapEnd: gapCenter + gapWidth * 0.5,
    thickness: 16,
    warn: params.warn !== undefined ? params.warn : 1.05,
    activeTime: 0.44,
    fadeTime: 0.14,
    age: 0,
    done: false,
  };
}

function makeMine(params, diff) {
  const speed = (params.speed || 92) * diff.speedMul;
  const dir = params.dir || 0;
  return {
    kind: 'mine',
    x: params.x,
    y: params.y,
    vx: Math.cos(dir) * speed,
    vy: Math.sin(dir) * speed,
    driftTime: params.driftTime !== undefined ? params.driftTime : 1.75,
    radius: 16,
    fuse: params.fuse !== undefined ? params.fuse : 2.9,
    triggerDist: 56,
    armTime: 0.55,
    blastRadius: params.blastRadius || Math.min(150, 116 + diff.stageIndex * 6),
    blastTime: 0.34,
    state: 'drift',
    timer: 0,
    age: 0,
    rotation: Math.random() * TAU,
    done: false,
  };
}

function makeBlade(params, diff) {
  const speed = (params.speed || 178) * diff.speedMul;
  const dir = params.dir || 0;
  return {
    kind: 'blade',
    x: params.x,
    y: params.y,
    vx: Math.cos(dir) * speed,
    vy: Math.sin(dir) * speed,
    speed,
    arms: params.arms || (diff.stageIndex >= 2 ? 4 : 3),
    armLength: params.armLength || 96,
    bladeR: 14,
    hubR: 24,
    rotation: params.rotation !== undefined ? params.rotation : Math.random() * TAU,
    rotSpeed: params.rotSpeed || (3.0 + diff.stageIndex * 0.12),
    exitMargin: 150,
    age: 0,
    life: params.life || 14,
    done: false,
  };
}

function makeBarrier(params, diff, arena) {
  const speed = (params.speed || 185) * diff.speedMul;
  const moveDir = params.moveDir || 0;
  const hx = (params.length || 220) * 0.5;
  const hy = 11;
  const angle = params.angle || 0;
  const ex = Math.abs(Math.cos(angle)) * hx + Math.abs(Math.sin(angle)) * hy;
  const ey = Math.abs(Math.sin(angle)) * hx + Math.abs(Math.cos(angle)) * hy;
  return {
    kind: 'barrier',
    x: clamp(params.x, ex, arena.w - ex),
    y: clamp(params.y, ey, arena.h - ey),
    vx: Math.cos(moveDir) * speed,
    vy: Math.sin(moveDir) * speed,
    speed,
    angle,
    hx,
    hy,
    ex,
    ey,
    life: params.life || 9.5,
    fadeTime: 0.3,
    age: 0,
    done: false,
  };
}

function makeField(params, diff) {
  return {
    kind: 'field',
    x: params.x,
    y: params.y,
    radius: params.radius || diff.fieldRadius,
    warn: params.warn !== undefined ? params.warn : 1.2,
    activeTime: params.activeTime !== undefined ? params.activeTime : 1.6,
    fadeTime: 0.35,
    vx: params.vx || 0,
    vy: params.vy || 0,
    age: 0,
    rotation: Math.random() * TAU,
    done: false,
  };
}

export function createObstacle(kind, params, diff, arena) {
  switch (kind) {
    case 'laser': return makeLaser(params, diff, arena);
    case 'mine': return makeMine(params, diff, arena);
    case 'blade': return makeBlade(params, diff, arena);
    case 'barrier': return makeBarrier(params, diff, arena);
    case 'field': return makeField(params, diff, arena);
    default: return null;
  }
}

// ---------- phases / updates ----------

export function obstaclePhase(o) {
  switch (o.kind) {
    case 'laser': {
      if (o.age < o.warn) return 'telegraph';
      if (o.age < o.warn + o.activeTime) return 'active';
      return 'fade';
    }
    case 'mine':
      return o.state;
    case 'blade':
      return 'active';
    case 'barrier':
      return o.age > o.life - o.fadeTime ? 'fade' : 'active';
    case 'field': {
      if (o.age < o.warn) return 'telegraph';
      if (o.age < o.warn + o.activeTime) return 'active';
      return 'fade';
    }
    default:
      return 'active';
  }
}

export function updateObstacle(o, dt, ctx) {
  if (o.done) return;
  o.age += dt;
  const arena = ctx.arena;
  const player = ctx.player;

  switch (o.kind) {
    case 'laser': {
      // Fairness: never fire while the safe gap is still occupied by another hazard.
      // The telegraph is extended in 0.12s steps; if the gap stays blocked the beam is cancelled.
      const prevAge = o.age - dt;
      const blocked = ctx.hazards ? laserGapBlocked(o, ctx.hazards) : false;
      if (blocked && prevAge < o.warn && o.age >= o.warn) {
        const delayed = (o.delayTotal || 0) + 0.12;
        o.delayTotal = delayed;
        if (delayed > 1.0) {
          o.done = true;
          if (ctx.onEvent) ctx.onEvent('laserCancel', { kind: 'laser' });
          break;
        }
        o.warn += 0.12;
      } else if (blocked && o.age >= o.warn && o.age < o.warn + o.activeTime) {
        o.done = true;
        if (ctx.onEvent) ctx.onEvent('laserCancel', { kind: 'laser' });
        break;
      }
      if (o.age >= o.warn + o.activeTime + o.fadeTime) o.done = true;
      break;
    }
    case 'mine': {
      if (o.state === 'drift') {
        if (o.age <= o.driftTime) {
          o.x += o.vx * dt;
          o.y += o.vy * dt;
          const m = o.radius + 6;
          o.x = clamp(o.x, m, arena.w - m);
          o.y = clamp(o.y, m, arena.h - m);
        }
        o.rotation += dt * 1.6;
        const near = player && dist(player.x, player.y, o.x, o.y) <= o.triggerDist + player.r;
        if (near || o.age >= o.fuse) {
          o.state = 'armed';
          o.timer = o.armTime;
          o.vx = 0;
          o.vy = 0;
          if (ctx.onEvent) ctx.onEvent('mineArm', { x: o.x, y: o.y });
        }
      } else if (o.state === 'armed') {
        o.timer -= dt;
        o.rotation += dt * 4.2;
        if (o.timer <= 0) {
          o.state = 'boom';
          o.timer = o.blastTime;
          if (ctx.onEvent) ctx.onEvent('explode', { x: o.x, y: o.y, radius: o.blastRadius });
        }
      } else if (o.state === 'boom') {
        o.timer -= dt;
        if (o.timer <= 0) o.done = true;
      }
      break;
    }
    case 'blade': {
      o.x += o.vx * dt;
      o.y += o.vy * dt;
      o.rotation += o.rotSpeed * dt;
      const m = o.exitMargin;
      if (o.x < -m || o.x > arena.w + m || o.y < -m || o.y > arena.h + m || o.age > o.life) {
        o.done = true;
      }
      break;
    }
    case 'barrier': {
      o.x += o.vx * dt;
      o.y += o.vy * dt;
      if (o.x - o.ex < 0) { o.x = o.ex; o.vx = Math.abs(o.vx); }
      if (o.x + o.ex > arena.w) { o.x = arena.w - o.ex; o.vx = -Math.abs(o.vx); }
      if (o.y - o.ey < 0) { o.y = o.ey; o.vy = Math.abs(o.vy); }
      if (o.y + o.ey > arena.h) { o.y = arena.h - o.ey; o.vy = -Math.abs(o.vy); }
      if (o.age >= o.life) o.done = true;
      break;
    }
    case 'field': {
      const phase = obstaclePhase(o);
      if (phase === 'active') {
        o.x = clamp(o.x + o.vx * dt, o.radius * 0.6, arena.w - o.radius * 0.6);
        o.y = clamp(o.y + o.vy * dt, o.radius * 0.6, arena.h - o.radius * 0.6);
      }
      o.rotation += dt * 0.7;
      if (o.age >= o.warn + o.activeTime + o.fadeTime) o.done = true;
      break;
    }
    default:
      o.done = true;
  }
}

// ---------- collision / danger queries ----------

// True when another hazard overlaps the laser's safe gap (used by the spawner and to delay/cancel an unfair beam).
export function laserGapBlocked(laser, hazards, margin = 16) {
  const half = laser.gapWidth * 0.5 - (PLAYER.radius + margin);
  if (half <= 8) return true;
  const samples = FAIRNESS.laserGapSamples;
  for (let k = 0; k < samples; k++) {
    const p = samples === 1 ? 0 : (k / (samples - 1)) * 2 - 1;
    const coord = laser.gapCenter + p * half;
    const x = laser.axis === 'h' ? coord : laser.pos;
    const y = laser.axis === 'h' ? laser.pos : coord;
    for (const h of hazards) {
      if (h === laser || h.done) continue;
      if (obstacleDangerAt(h, x, y, margin)) return true;
    }
  }
  return false;
}

export function mineBlastRadius(o) {
  if (o.state !== 'boom') return 0;
  const elapsed = o.blastTime - o.timer;
  return o.blastRadius * clamp(elapsed / 0.11, 0, 1);
}

export function obstacleCollides(o, px, py, pr) {
  switch (o.kind) {
    case 'laser': {
      if (obstaclePhase(o) !== 'active') return false;
      const half = o.thickness * 0.5;
      if (o.axis === 'h') {
        if (Math.abs(py - o.pos) > half + pr) return false;
        const inGap = px - pr >= o.gapStart && px + pr <= o.gapEnd;
        return !inGap;
      }
      if (Math.abs(px - o.pos) > half + pr) return false;
      const inGap = py - pr >= o.gapStart && py + pr <= o.gapEnd;
      return !inGap;
    }
    case 'mine': {
      if (o.state !== 'boom') return false;
      const r = mineBlastRadius(o);
      return dist(px, py, o.x, o.y) <= r + pr * 0.35;
    }
    case 'blade': {
      if (dist(px, py, o.x, o.y) <= o.hubR + pr) return true;
      for (let i = 0; i < o.arms; i++) {
        const a = o.rotation + (i * TAU) / o.arms;
        const tx = o.x + Math.cos(a) * o.armLength;
        const ty = o.y + Math.sin(a) * o.armLength;
        if (circleSegment(px, py, pr, o.x, o.y, tx, ty, o.bladeR)) return true;
      }
      return false;
    }
    case 'barrier': {
      return circleOBB(px, py, pr, o.x, o.y, o.hx, o.hy, o.angle);
    }
    case 'field': {
      if (obstaclePhase(o) !== 'active') return false;
      return dist(px, py, o.x, o.y) <= o.radius + pr * 0.2;
    }
    default:
      return false;
  }
}

// Conservative "danger zone" check used by the spawner (player safety, orb placement, laser gap clearance).
export function obstacleDangerAt(o, x, y, margin = 0) {
  if (o.done) return false;
  switch (o.kind) {
    case 'laser': {
      const half = o.thickness * 0.5 + margin;
      if (o.axis === 'h') {
        if (Math.abs(y - o.pos) > half) return false;
        return !(x >= o.gapStart + margin && x <= o.gapEnd - margin);
      }
      if (Math.abs(x - o.pos) > half) return false;
      return !(y >= o.gapStart + margin && y <= o.gapEnd - margin);
    }
    case 'mine': {
      const r = o.state === 'boom' ? mineBlastRadius(o) : o.blastRadius;
      return dist(x, y, o.x, o.y) <= r + margin;
    }
    case 'blade': {
      if (dist(x, y, o.x, o.y) <= o.hubR + margin) return true;
      for (let i = 0; i < o.arms; i++) {
        const a = o.rotation + (i * TAU) / o.arms;
        const tx = o.x + Math.cos(a) * o.armLength;
        const ty = o.y + Math.sin(a) * o.armLength;
        if (circleSegment(x, y, 0, o.x, o.y, tx, ty, o.bladeR + margin)) return true;
      }
      return false;
    }
    case 'barrier': {
      if (circleOBB(x, y, margin, o.x, o.y, o.hx, o.hy, o.angle)) return true;
      // conservative lead position
      return circleOBB(x, y, margin, o.x + o.vx * 0.28, o.y + o.vy * 0.28, o.hx, o.hy, o.angle);
    }
    case 'field': {
      return dist(x, y, o.x, o.y) <= o.radius + margin;
    }
    default:
      return false;
  }
}

export function obstacleDangerRatio(o, arena) {
  const area = Math.max(1, arena.w * arena.h);
  switch (o.kind) {
    case 'laser': {
      const beam = Math.max(0, o.len - o.gapWidth) * o.thickness * 2.2;
      return Math.min(0.14, beam / area);
    }
    case 'mine':
      return Math.min(0.16, (Math.PI * o.blastRadius * o.blastRadius) / area);
    case 'blade':
      return Math.min(0.15, ((2 * o.armLength + 2 * o.bladeR + 36) * (o.speed * 2.0)) / area);
    case 'barrier':
      return Math.min(0.12, ((o.hx * 2 + 34) * (o.hy * 2 + 34) + o.speed * 1.2 * (o.hy * 2 + 30)) / area);
    case 'field':
      return Math.min(0.2, (Math.PI * o.radius * o.radius) / area);
    default:
      return 0.05;
  }
}

export function obstacleCenter(o) {
  switch (o.kind) {
    case 'laser':
      return o.axis === 'h'
        ? { x: (o.gapStart + o.gapEnd) * 0.5, y: o.pos }
        : { x: o.pos, y: (o.gapStart + o.gapEnd) * 0.5 };
    case 'barrier':
      return { x: o.x, y: o.y };
    default:
      return { x: o.x, y: o.y };
  }
}

export function obstacleThreatNow(o) {
  switch (o.kind) {
    case 'laser': return obstaclePhase(o) === 'active';
    case 'mine': return o.state === 'armed' || o.state === 'boom';
    case 'field': return obstaclePhase(o) === 'active';
    case 'blade': return true;
    case 'barrier': return obstaclePhase(o) === 'active';
    default: return false;
  }
}

// ---------- drawing ----------

function drawLaser(ctx, o, t, q) {
  const phase = obstaclePhase(o);
  const warnPulse = 0.55 + 0.45 * Math.sin(t * 16);
  const fade = phase === 'fade' ? 1 - (o.age - o.warn - o.activeTime) / o.fadeTime : 1;

  const horizontal = o.axis === 'h';
  const bandHalf = o.thickness * 0.5;
  const gapStart = o.gapStart;
  const gapEnd = o.gapEnd;
  const len = o.len;

  ctx.save();
  if (horizontal) {
    ctx.translate(0, o.pos);
  } else {
    ctx.translate(o.pos, 0);
    ctx.rotate(Math.PI / 2);
  }
  // local coords: beam runs along X from 0..len, band around Y=0

  if (phase === 'telegraph') {
    const p = clamp(o.age / o.warn, 0, 1);
    ctx.globalAlpha = 0.35 + 0.45 * warnPulse;
    ctx.strokeStyle = COLORS.warning;
    ctx.lineWidth = 2;
    ctx.setLineDash([20, 14]);
    ctx.lineDashOffset = -t * 90;
    ctx.beginPath();
    ctx.moveTo(0, -bandHalf);
    ctx.lineTo(gapStart, -bandHalf);
    ctx.moveTo(gapEnd, -bandHalf);
    ctx.lineTo(len, -bandHalf);
    ctx.moveTo(0, bandHalf);
    ctx.lineTo(gapStart, bandHalf);
    ctx.moveTo(gapEnd, bandHalf);
    ctx.lineTo(len, bandHalf);
    ctx.stroke();
    ctx.setLineDash([]);
    // gap brackets
    ctx.globalAlpha = 0.9;
    ctx.strokeStyle = COLORS.cyan;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(gapStart, -bandHalf - 12);
    ctx.lineTo(gapStart, bandHalf + 12);
    ctx.moveTo(gapEnd, -bandHalf - 12);
    ctx.lineTo(gapEnd, bandHalf + 12);
    ctx.stroke();
    // charge bar
    ctx.globalAlpha = 0.55;
    ctx.fillStyle = COLORS.warning;
    ctx.fillRect(0, -2, gapStart * p, 4);
    ctx.fillRect(gapEnd + (len - gapEnd) * (1 - p), -2, (len - gapEnd) * p, 4);
  } else {
    const alpha = (phase === 'active' ? 1 : 0.6) * fade;
    ctx.globalAlpha = alpha;
    const grad = ctx.createLinearGradient(0, -bandHalf, 0, bandHalf);
    grad.addColorStop(0, 'rgba(255,43,214,0)');
    grad.addColorStop(0.25, COLORS.magenta);
    grad.addColorStop(0.5, '#FFFFFF');
    grad.addColorStop(0.75, COLORS.magenta);
    grad.addColorStop(1, 'rgba(255,43,214,0)');
    ctx.fillStyle = grad;
    if (q && q.glow) {
      ctx.shadowColor = COLORS.magenta;
      ctx.shadowBlur = 26;
    }
    ctx.fillRect(0, -bandHalf, gapStart, o.thickness);
    ctx.fillRect(gapEnd, -bandHalf, len - gapEnd, o.thickness);
    ctx.shadowBlur = 0;
    // hot core
    ctx.globalAlpha = alpha;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, -2, gapStart, 4);
    ctx.fillRect(gapEnd, -2, len - gapEnd, 4);
    // edge sparks at gap
    ctx.globalAlpha = 0.8 * fade;
    ctx.fillStyle = COLORS.cyan;
    const spark = 6 + Math.sin(t * 30) * 3;
    ctx.beginPath();
    ctx.arc(gapStart, 0, spark, 0, TAU);
    ctx.arc(gapEnd, 0, spark, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

function drawMine(ctx, o, t, q) {
  const phase = o.state;
  ctx.save();
  ctx.translate(o.x, o.y);

  if (phase === 'boom') {
    const r = mineBlastRadius(o);
    const k = clamp(o.timer / o.blastTime, 0, 1);
    ctx.globalCompositeOperation = 'lighter';
    const g = ctx.createRadialGradient(0, 0, r * 0.2, 0, 0, Math.max(1, r));
    g.addColorStop(0, 'rgba(255,255,255,' + (0.75 * k) + ')');
    g.addColorStop(0.45, 'rgba(255,43,214,' + (0.55 * k) + ')');
    g.addColorStop(1, 'rgba(255,59,92,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(1, r), 0, TAU);
    ctx.fill();
    ctx.strokeStyle = '#FFFFFF';
    ctx.globalAlpha = 0.85 * k;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(1, r), 0, TAU);
    ctx.stroke();
    ctx.restore();
    return;
  }

  const armed = phase === 'armed';
  const flash = armed ? 0.5 + 0.5 * Math.sin(t * 34) : 0;
  const pulse = 1 + 0.08 * Math.sin(t * 6 + o.rotation);

  // danger radius preview while armed
  if (armed) {
    const p = 1 - o.timer / o.armTime;
    ctx.globalAlpha = 0.22 + 0.18 * flash;
    ctx.strokeStyle = COLORS.danger;
    ctx.lineWidth = 2;
    ctx.setLineDash([10, 10]);
    ctx.lineDashOffset = -t * 60;
    ctx.beginPath();
    ctx.arc(0, 0, o.blastRadius, 0, TAU);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 0.16 + 0.12 * flash;
    ctx.fillStyle = COLORS.danger;
    ctx.beginPath();
    ctx.arc(0, 0, o.blastRadius * p, 0, TAU);
    ctx.fill();
  }

  // spikes
  ctx.save();
  ctx.rotate(o.rotation);
  ctx.globalAlpha = 1;
  ctx.fillStyle = armed ? (flash > 0.5 ? '#FFFFFF' : COLORS.danger) : COLORS.magenta;
  if (q && q.glow) {
    ctx.shadowColor = COLORS.magenta;
    ctx.shadowBlur = 16;
  }
  ctx.beginPath();
  const spikes = 8;
  for (let i = 0; i < spikes; i++) {
    const a0 = (i / spikes) * TAU;
    const a1 = a0 + TAU / spikes * 0.5;
    const a2 = a0 + TAU / spikes;
    ctx.moveTo(Math.cos(a0) * o.radius * 0.9, Math.sin(a0) * o.radius * 0.9);
    ctx.lineTo(Math.cos(a1) * o.radius * 1.65, Math.sin(a1) * o.radius * 1.65);
    ctx.lineTo(Math.cos(a2) * o.radius * 0.9, Math.sin(a2) * o.radius * 0.9);
  }
  ctx.fill();
  ctx.restore();

  // core
  ctx.globalAlpha = 1;
  const coreGrad = ctx.createRadialGradient(0, 0, 2, 0, 0, o.radius * pulse);
  coreGrad.addColorStop(0, '#FFFFFF');
  coreGrad.addColorStop(0.5, armed ? COLORS.danger : COLORS.magenta);
  coreGrad.addColorStop(1, 'rgba(8,11,20,0.9)');
  ctx.fillStyle = coreGrad;
  ctx.beginPath();
  ctx.arc(0, 0, o.radius * pulse, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = '#EAF6FF';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(0, 0, o.radius * 0.72, 0, TAU);
  ctx.stroke();

  if (armed) {
    ctx.globalAlpha = 0.9;
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(0, 0, o.radius + 12, -Math.PI / 2, -Math.PI / 2 + TAU * (1 - o.timer / o.armTime));
    ctx.stroke();
  }
  ctx.restore();
}

function drawBlade(ctx, o, t, q) {
  ctx.save();
  ctx.translate(o.x, o.y);

  // faint motion arcs
  ctx.globalAlpha = 0.16;
  ctx.strokeStyle = COLORS.cyan;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(0, 0, o.armLength * 0.92, o.rotation, o.rotation + 1.5);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, o.armLength * 0.55, o.rotation + Math.PI, o.rotation + Math.PI + 1.2);
  ctx.stroke();

  ctx.globalAlpha = 1;
  for (let i = 0; i < o.arms; i++) {
    const a = o.rotation + (i * TAU) / o.arms;
    const tx = Math.cos(a) * o.armLength;
    const ty = Math.sin(a) * o.armLength;
    ctx.strokeStyle = COLORS.cyan;
    ctx.lineWidth = 9;
    ctx.lineCap = 'round';
    if (q && q.glow) {
      ctx.shadowColor = COLORS.cyan;
      ctx.shadowBlur = 18;
    }
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(tx, ty);
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#EAF6FF';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(tx, ty);
    ctx.stroke();
    // blade tip
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(tx, ty, o.bladeR, 0, TAU);
    ctx.fill();
    ctx.fillStyle = COLORS.magenta;
    ctx.beginPath();
    ctx.arc(tx, ty, o.bladeR * 0.55, 0, TAU);
    ctx.fill();
  }

  // hub
  const hub = ctx.createRadialGradient(0, 0, 3, 0, 0, o.hubR);
  hub.addColorStop(0, '#EAF6FF');
  hub.addColorStop(0.55, COLORS.purple);
  hub.addColorStop(1, '#101629');
  ctx.fillStyle = hub;
  ctx.beginPath();
  ctx.arc(0, 0, o.hubR, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = COLORS.cyan;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(0, 0, o.hubR - 3, 0, TAU);
  ctx.stroke();
  ctx.fillStyle = COLORS.cyan;
  ctx.beginPath();
  ctx.arc(0, 0, 5 + Math.sin(t * 12) * 1.5, 0, TAU);
  ctx.fill();
  ctx.restore();
}

function drawBarrier(ctx, o, t, q) {
  const phase = obstaclePhase(o);
  const alpha = phase === 'fade' ? clamp((o.life - o.age) / o.fadeTime, 0, 1) : 1;
  ctx.save();
  ctx.translate(o.x, o.y);
  ctx.rotate(o.angle);
  ctx.globalAlpha = alpha;

  const w = o.hx * 2;
  const h = o.hy * 2;
  const grad = ctx.createLinearGradient(-o.hx, 0, o.hx, 0);
  grad.addColorStop(0, COLORS.purple);
  grad.addColorStop(0.5, COLORS.cyan);
  grad.addColorStop(1, COLORS.purple);
  if (q && q.glow) {
    ctx.shadowColor = COLORS.cyan;
    ctx.shadowBlur = 20;
  }
  ctx.fillStyle = grad;
  ctx.fillRect(-o.hx, -o.hy, w, h);
  ctx.shadowBlur = 0;

  // inner dark stripe
  ctx.fillStyle = 'rgba(8,11,20,0.55)';
  ctx.fillRect(-o.hx + 5, -o.hy + 5, w - 10, h - 10);

  // moving chevrons along the bar
  ctx.save();
  ctx.beginPath();
  ctx.rect(-o.hx + 4, -o.hy + 3, w - 8, h - 6);
  ctx.clip();
  ctx.strokeStyle = '#EAF6FF';
  ctx.globalAlpha = alpha * 0.75;
  ctx.lineWidth = 3;
  const step = 34;
  const offset = ((t * 120) % step + step) % step;
  for (let x = -o.hx - step + offset; x < o.hx + step; x += step) {
    ctx.beginPath();
    ctx.moveTo(x - 8, -7);
    ctx.lineTo(x + 4, 0);
    ctx.lineTo(x - 8, 7);
    ctx.stroke();
  }
  ctx.restore();

  // end caps
  ctx.globalAlpha = alpha;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(-o.hx - 4, -o.hy - 3, 6, h + 6);
  ctx.fillRect(o.hx - 2, -o.hy - 3, 6, h + 6);
  ctx.restore();
}

function drawField(ctx, o, t, q) {
  const phase = obstaclePhase(o);
  ctx.save();
  ctx.translate(o.x, o.y);

  let radius = o.radius;
  let alpha = 1;
  if (phase === 'telegraph') {
    const p = clamp(o.age / o.warn, 0, 1);
    radius = o.radius * (0.28 + 0.72 * easeOut(p));
    alpha = 0.45 + 0.35 * Math.sin(t * 14);
  } else if (phase === 'active') {
    radius = o.radius * (1 + 0.025 * Math.sin(t * 10));
    alpha = 1;
  } else {
    const p = clamp((o.age - o.warn - o.activeTime) / o.fadeTime, 0, 1);
    radius = o.radius * (1 + 0.12 * p);
    alpha = 1 - p;
  }

  const g = ctx.createRadialGradient(0, 0, radius * 0.1, 0, 0, radius);
  if (phase === 'telegraph') {
    g.addColorStop(0, 'rgba(139,92,255,0.05)');
    g.addColorStop(0.75, 'rgba(255,43,214,0.16)');
    g.addColorStop(1, 'rgba(255,43,214,0.5)');
  } else if (phase === 'active') {
    g.addColorStop(0, 'rgba(139,92,255,0.28)');
    g.addColorStop(0.6, 'rgba(255,43,214,0.32)');
    g.addColorStop(0.92, 'rgba(139,92,255,0.55)');
    g.addColorStop(1, 'rgba(234,246,255,0.85)');
  } else {
    g.addColorStop(0, 'rgba(139,92,255,0.12)');
    g.addColorStop(1, 'rgba(255,43,214,0.05)');
  }
  ctx.globalAlpha = alpha;
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, TAU);
  ctx.fill();

  // rim
  ctx.strokeStyle = phase === 'active' ? '#FFFFFF' : COLORS.magenta;
  ctx.lineWidth = phase === 'active' ? 3 : 2;
  ctx.setLineDash(phase === 'telegraph' ? [12, 10] : []);
  ctx.lineDashOffset = -t * 40;
  if (q && q.glow && phase === 'active') {
    ctx.shadowColor = COLORS.purple;
    ctx.shadowBlur = 24;
  }
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, TAU);
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.setLineDash([]);

  // rotating inner hex / rings
  ctx.globalAlpha = alpha * (phase === 'active' ? 0.8 : 0.5);
  ctx.strokeStyle = COLORS.cyan;
  ctx.lineWidth = 2;
  const inner = radius * 0.62;
  ctx.beginPath();
  for (let i = 0; i <= 6; i++) {
    const a = o.rotation + (i * TAU) / 6;
    const x = Math.cos(a) * inner;
    const y = Math.sin(a) * inner;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  ctx.globalAlpha = alpha * 0.5;
  ctx.beginPath();
  ctx.arc(0, 0, radius * 0.36, o.rotation, o.rotation + Math.PI * 1.4);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, radius * 0.36, o.rotation + Math.PI, o.rotation + Math.PI * 2.4);
  ctx.stroke();

  if (phase === 'telegraph') {
    // warning cross
    ctx.globalAlpha = 0.7;
    ctx.strokeStyle = COLORS.warning;
    ctx.lineWidth = 3;
    const c = Math.min(radius * 0.5, 40);
    ctx.beginPath();
    ctx.moveTo(-c, 0); ctx.lineTo(c, 0);
    ctx.moveTo(0, -c); ctx.lineTo(0, c);
    ctx.stroke();
  }
  ctx.restore();
}

export function drawObstacle(ctx, o, t, q) {
  switch (o.kind) {
    case 'laser': drawLaser(ctx, o, t, q); break;
    case 'mine': drawMine(ctx, o, t, q); break;
    case 'blade': drawBlade(ctx, o, t, q); break;
    case 'barrier': drawBarrier(ctx, o, t, q); break;
    case 'field': drawField(ctx, o, t, q); break;
    default: break;
  }
}
