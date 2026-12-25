// NEON DODGE — Canvas 2D renderer. All visuals are generated programmatically
// (paths, gradients, procedural glow). No bitmap assets are used anywhere.
import { computeArena, QUALITY, COLORS, getSkin } from '../data/config.js';
import { drawObstacle } from '../entities/obstacles.js';
import { drawOrbs } from '../entities/collectibles.js';
import { drawWorldEffects, drawOverlayEffects, shakeOffset } from '../systems/effects.js';

const TAU = Math.PI * 2;
const STAGE_ACCENTS = ['#00F5FF', '#00F5FF', '#8B5CFF', '#FF2BD6', '#FF3B5C'];

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const state = {
    canvas,
    ctx,
    cssW: 1,
    cssH: 1,
    dpr: 1,
    arena: computeArena(1, 1),
    scale: 1,
    ox: 0,
    oy: 0,
    qualityKey: 'medium',
    quality: QUALITY.medium,
    glowCache: new Map(),
  };

  // Measures the real available area of the game canvas. The platform may shrink the iframe
  // when the sticky banner is docked on the right/top, so the game follows the actual box
  // instead of assuming window.innerWidth/innerHeight. No 100vw: the canvas never stretches
  // under the ads.
  function measureSize() {
    let w = 0;
    let h = 0;
    if (canvas && typeof canvas.getBoundingClientRect === 'function') {
      const r = canvas.getBoundingClientRect();
      w = Math.round(r.width);
      h = Math.round(r.height);
    }
    if (!w || !h) {
      w = window.innerWidth || document.documentElement.clientWidth || 0;
      h = window.innerHeight || document.documentElement.clientHeight || 0;
    }
    return { w: Math.max(1, w), h: Math.max(1, h) };
  }

  function applySize() {
    const size = measureSize();
    const w = size.w;
    const h = size.h;
    const dpr = Math.min(state.quality.dpr, window.devicePixelRatio || 1);
    const prevArena = state.arena;
    state.cssW = w;
    state.cssH = h;
    state.dpr = Math.max(1, dpr);
    canvas.width = Math.round(w * state.dpr);
    canvas.height = Math.round(h * state.dpr);
    state.arena = computeArena(w, h);
    state.scale = Math.min(w / state.arena.w, h / state.arena.h);
    state.ox = (w - state.arena.w * state.scale) * 0.5;
    state.oy = (h - state.arena.h * state.scale) * 0.5;
    return {
      arenaChanged: prevArena.w !== state.arena.w || prevArena.h !== state.arena.h,
      arena: state.arena,
    };
  }

  function setQuality(key) {
    state.qualityKey = key;
    state.quality = QUALITY[key] || QUALITY.medium;
    return applySize();
  }

  function toWorld(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (clientX - rect.left - state.ox) / state.scale,
      y: (clientY - rect.top - state.oy) / state.scale,
    };
  }

  function glowSprite(color) {
    let c = state.glowCache.get(color);
    if (c) return c;
    c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, color);
    grad.addColorStop(0.35, color);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.globalAlpha = 1;
    g.fillStyle = grad;
    g.beginPath();
    g.arc(32, 32, 32, 0, TAU);
    g.fill();
    state.glowCache.set(color, c);
    return c;
  }

  function drawGlow(x, y, radius, color, alpha) {
    const sprite = glowSprite(color);
    ctx.globalAlpha = alpha;
    ctx.drawImage(sprite, x - radius, y - radius, radius * 2, radius * 2);
  }

  function drawBackground(t, stageIndex, arena) {
    const w = state.cssW;
    const h = state.cssH;
    const accent = STAGE_ACCENTS[Math.min(STAGE_ACCENTS.length - 1, stageIndex || 0)];

    ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';

    // base
    ctx.fillStyle = COLORS.bg;
    ctx.fillRect(0, 0, w, h);

    // deep radial light behind the arena
    const cx = w * 0.5;
    const cy = h * 0.5;
    const rad = Math.max(w, h) * 0.75;
    const bg = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
    bg.addColorStop(0, 'rgba(16,22,41,0.95)');
    bg.addColorStop(0.55, 'rgba(10,14,26,0.9)');
    bg.addColorStop(1, 'rgba(4,6,12,1)');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // subtle accent pulse
    const pulse = 0.05 + 0.03 * Math.sin(t * 0.9);
    ctx.globalAlpha = pulse;
    ctx.fillStyle = accent;
    ctx.fillRect(0, 0, w, h);
    ctx.globalAlpha = 1;

    // arena transform
    ctx.setTransform(state.dpr * state.scale, 0, 0, state.dpr * state.scale, state.dpr * state.ox, state.dpr * state.oy);

    // grid (quality medium/high)
    if (state.quality.grid) {
      const step = 90;
      ctx.save();
      ctx.strokeStyle = accent;
      ctx.globalAlpha = 0.055;
      ctx.lineWidth = 1;
      ctx.beginPath();
      const off = (t * 12) % step;
      for (let x = -step + off; x <= arena.w + step; x += step) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, arena.h);
      }
      for (let y = -step + ((t * 7) % step); y <= arena.h + step; y += step) {
        ctx.moveTo(0, y);
        ctx.lineTo(arena.w, y);
      }
      ctx.stroke();
      ctx.restore();
    }

    // arena floor vignette
    const floor = ctx.createRadialGradient(arena.w * 0.5, arena.h * 0.5, arena.h * 0.15, arena.w * 0.5, arena.h * 0.5, Math.max(arena.w, arena.h) * 0.72);
    floor.addColorStop(0, 'rgba(0,245,255,0.035)');
    floor.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = floor;
    ctx.fillRect(0, 0, arena.w, arena.h);

    // arena border with corner accents
    ctx.save();
    ctx.strokeStyle = accent;
    ctx.globalAlpha = 0.55 + 0.15 * Math.sin(t * 2.2);
    ctx.lineWidth = 3;
    if (state.quality.glow) {
      ctx.shadowColor = accent;
      ctx.shadowBlur = 18;
    }
    ctx.strokeRect(1.5, 1.5, arena.w - 3, arena.h - 3);
    ctx.shadowBlur = 0;

    // corner brackets
    const c = 46;
    ctx.globalAlpha = 0.95;
    ctx.lineWidth = 5;
    ctx.strokeStyle = COLORS.cyan;
    const corners = [
      [0, 0, 1, 1],
      [arena.w, 0, -1, 1],
      [0, arena.h, 1, -1],
      [arena.w, arena.h, -1, -1],
    ];
    ctx.beginPath();
    for (const [x, y, sx, sy] of corners) {
      ctx.moveTo(x + sx * c, y);
      ctx.lineTo(x, y);
      ctx.lineTo(x, y + sy * c);
    }
    ctx.stroke();
    ctx.restore();
  }

  function drawPlayer(player, t) {
    const skin = getSkin(player.skinId);
    const pulse = 1 + 0.06 * Math.sin(t * 5.5) + player.pulse * 0.22;

    // trail
    const trail = player.trail;
    if (trail.length > 1) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < trail.length; i++) {
        const p = trail[i];
        const k = (i + 1) / trail.length;
        ctx.globalAlpha = k * 0.35 * (state.quality.glow ? 1 : 0.7);
        ctx.fillStyle = skin.trail;
        ctx.beginPath();
        ctx.arc(p.x, p.y, player.r * (0.25 + 0.7 * k), 0, TAU);
        ctx.fill();
      }
      ctx.restore();
    }

    ctx.save();
    ctx.translate(player.x, player.y);

    // halo
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    drawGlow(0, 0, player.r * 4.6 * pulse, skin.primary, 0.42);
    ctx.restore();

    // stretch in movement direction
    const stretch = player.moveAmount * 0.14;
    ctx.rotate(player.facing);
    ctx.scale(1 + stretch, 1 - stretch * 0.55);
    ctx.rotate(-player.facing);

    const R = player.r * pulse;
    const shape = skin.shape;

    // hue shifting for prism
    let primary = skin.primary;
    let secondary = skin.secondary;
    if (shape === 'prism') {
      const hue = (t * 90) % 360;
      primary = `hsl(${hue}, 100%, 72%)`;
      secondary = `hsl(${(hue + 120) % 360}, 100%, 86%)`;
    }

    if (state.quality.glow) {
      ctx.shadowColor = skin.primary;
      ctx.shadowBlur = 22;
    }
    const grad = ctx.createRadialGradient(-R * 0.25, -R * 0.3, 1, 0, 0, R * 1.15);
    grad.addColorStop(0, '#FFFFFF');
    grad.addColorStop(0.35, secondary);
    grad.addColorStop(0.75, primary);
    grad.addColorStop(1, 'rgba(8,11,20,0.85)');
    ctx.fillStyle = grad;

    ctx.beginPath();
    if (shape === 'orb') {
      ctx.arc(0, 0, R, 0, TAU);
    } else if (shape === 'diamond') {
      ctx.moveTo(0, -R * 1.22);
      ctx.lineTo(R * 1.02, 0);
      ctx.lineTo(0, R * 1.22);
      ctx.lineTo(-R * 1.02, 0);
      ctx.closePath();
    } else if (shape === 'star') {
      const spikes = 5;
      for (let i = 0; i < spikes * 2; i++) {
        const rad = i % 2 === 0 ? R * 1.28 : R * 0.6;
        const a = -Math.PI / 2 + (i * Math.PI) / spikes + t * 0.8;
        const x = Math.cos(a) * rad;
        const y = Math.sin(a) * rad;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
    } else if (shape === 'hex') {
      for (let i = 0; i < 6; i++) {
        const a = (i * TAU) / 6 + t * 0.5;
        const x = Math.cos(a) * R * 1.12;
        const y = Math.sin(a) * R * 1.12;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
    } else if (shape === 'prism') {
      for (let i = 0; i < 3; i++) {
        const a = (i * TAU) / 3 - Math.PI / 2 + t * 1.2;
        const x = Math.cos(a) * R * 1.22;
        const y = Math.sin(a) * R * 1.22;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
    }
    ctx.fill();
    ctx.shadowBlur = 0;

    // inner ring
    ctx.strokeStyle = secondary;
    ctx.lineWidth = 2;
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    ctx.arc(0, 0, R * 0.58, 0, TAU);
    ctx.stroke();
    ctx.globalAlpha = 1;

    // rotating orbit arc
    ctx.strokeStyle = skin.accent;
    ctx.lineWidth = 2;
    ctx.globalAlpha = 0.7;
    ctx.beginPath();
    ctx.arc(0, 0, R + 7, t * 2.4, t * 2.4 + 1.9);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, R + 7, t * 2.4 + Math.PI, t * 2.4 + Math.PI + 1.1);
    ctx.stroke();
    ctx.globalAlpha = 1;

    if (player.hitFlash > 0) {
      ctx.globalAlpha = player.hitFlash;
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(0, 0, R * 1.25, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  function render(scene) {
    const { player, hazards, collectibles, particles, effects, time, stageIndex } = scene;
    const arena = state.arena;

    drawBackground(time, stageIndex, arena);

    const shake = shakeOffset(effects);
    ctx.setTransform(
      state.dpr * state.scale,
      0,
      0,
      state.dpr * state.scale,
      state.dpr * (state.ox + shake.x),
      state.dpr * (state.oy + shake.y)
    );
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';

    // collectibles
    if (collectibles) drawOrbs(ctx, collectibles, time, state.quality);

    // obstacles
    if (hazards) {
      for (const h of hazards) drawObstacle(ctx, h, time, state.quality);
    }

    // particles under the player
    if (particles) particles.draw(ctx);

    // player
    if (player) drawPlayer(player, time);

    // rings + floating texts
    if (effects) drawWorldEffects(ctx, effects, time);

    // overlay flash in screen space
    if (effects) {
      ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
      drawOverlayEffects(ctx, effects, state.cssW, state.cssH);
    }

    // chromatic-aberration-like edge glow after heavy events (cheap: two translucent frames)
    if (effects && effects.chroma > 0.02) {
      ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = effects.chroma * 0.16;
      const g1 = ctx.createLinearGradient(0, 0, state.cssW, 0);
      g1.addColorStop(0, '#FF2BD6');
      g1.addColorStop(0.18, 'rgba(255,43,214,0)');
      g1.addColorStop(0.82, 'rgba(0,245,255,0)');
      g1.addColorStop(1, '#00F5FF');
      ctx.fillStyle = g1;
      ctx.fillRect(0, 0, state.cssW, state.cssH);
      ctx.restore();
    }
  }

  return {
    state,
    applySize,
    setQuality,
    toWorld,
    render,
    getArena: () => state.arena,
    getQuality: () => state.quality,
    getViewport: () => ({ w: state.cssW, h: state.cssH }),
  };
}
