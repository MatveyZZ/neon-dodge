// NEON DODGE — screen effects: shake, flash, shockwave rings, floating score texts.
// All arrays are fixed-size pools (no unbounded growth over long sessions).

const MAX_RINGS = 24;
const MAX_TEXTS = 16;

export function createEffects() {
  return {
    shake: 0,
    flash: 0,
    flashColor: '#EAF6FF',
    chroma: 0,
    rings: [],
    texts: [],
  };
}

export function resetEffects(fx) {
  fx.shake = 0;
  fx.flash = 0;
  fx.flashColor = '#EAF6FF';
  fx.chroma = 0;
  fx.rings.length = 0;
  fx.texts.length = 0;
}

export function addShake(fx, amount) {
  fx.shake = Math.min(34, Math.max(fx.shake, amount));
}

export function addFlash(fx, alpha, color = '#EAF6FF') {
  fx.flash = Math.min(0.85, Math.max(fx.flash, alpha));
  fx.flashColor = color;
}

export function addChroma(fx, amount) {
  fx.chroma = Math.min(1, Math.max(fx.chroma, amount));
}

export function addRing(fx, x, y, opts = {}) {
  if (fx.rings.length >= MAX_RINGS) fx.rings.shift();
  fx.rings.push({
    x,
    y,
    radius: opts.radius !== undefined ? opts.radius : 8,
    maxRadius: opts.maxRadius !== undefined ? opts.maxRadius : 140,
    life: opts.life !== undefined ? opts.life : 0.5,
    maxLife: opts.life !== undefined ? opts.life : 0.5,
    color: opts.color || '#00F5FF',
    width: opts.width !== undefined ? opts.width : 4,
  });
}

export function addText(fx, x, y, text, color = '#EAF6FF') {
  if (fx.texts.length >= MAX_TEXTS) fx.texts.shift();
  fx.texts.push({ x, y, text, color, life: 0.85, maxLife: 0.85, vy: -58 });
}

export function updateEffects(fx, dt) {
  if (fx.shake > 0) {
    fx.shake = Math.max(0, fx.shake - dt * (fx.shake * 6 + 14));
  }
  if (fx.flash > 0) fx.flash = Math.max(0, fx.flash - dt * 3.2);
  if (fx.chroma > 0) fx.chroma = Math.max(0, fx.chroma - dt * 2.6);

  for (let i = fx.rings.length - 1; i >= 0; i--) {
    const r = fx.rings[i];
    r.life -= dt;
    if (r.life <= 0) { fx.rings.splice(i, 1); continue; }
    const p = 1 - r.life / r.maxLife;
    r.radius = 8 + (r.maxRadius - 8) * (1 - (1 - p) * (1 - p));
  }
  for (let i = fx.texts.length - 1; i >= 0; i--) {
    const tx = fx.texts[i];
    tx.life -= dt;
    if (tx.life <= 0) { fx.texts.splice(i, 1); continue; }
    tx.y += tx.vy * dt;
    tx.vy *= Math.exp(-2.4 * dt);
  }
}

export function shakeOffset(fx) {
  if (fx.shake <= 0.05) return { x: 0, y: 0 };
  const a = fx.shake;
  return {
    x: (Math.random() - 0.5) * 2 * a,
    y: (Math.random() - 0.5) * 2 * a,
  };
}

export function drawWorldEffects(ctx, fx, t) {
  // rings
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const r of fx.rings) {
    const a = Math.max(0, r.life / r.maxLife);
    ctx.globalAlpha = a * 0.9;
    ctx.strokeStyle = r.color;
    ctx.lineWidth = Math.max(1, r.width * a);
    ctx.beginPath();
    ctx.arc(r.x, r.y, Math.max(1, r.radius), 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  // floating texts
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const tx of fx.texts) {
    const a = Math.max(0, tx.life / tx.maxLife);
    ctx.globalAlpha = a;
    ctx.fillStyle = tx.color;
    ctx.font = '700 26px "Segoe UI", system-ui, sans-serif';
    ctx.shadowColor = tx.color;
    ctx.shadowBlur = 12;
    ctx.fillText(tx.text, tx.x, tx.y);
  }
  ctx.restore();
}

export function drawOverlayEffects(ctx, fx, w, h) {
  if (fx.flash > 0.001) {
    ctx.save();
    ctx.globalAlpha = Math.min(0.8, fx.flash);
    ctx.fillStyle = fx.flashColor;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }
}
