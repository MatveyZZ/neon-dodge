// NEON DODGE — pooled particle system (no per-frame allocations after warm-up).

export function createParticles(max = 460) {
  const items = new Array(max);
  for (let i = 0; i < max; i++) {
    items[i] = { active: false, x: 0, y: 0, vx: 0, vy: 0, life: 0, maxLife: 1, size: 2, color: '#fff', drag: 2, kind: 0, spin: 0, rot: 0 };
  }
  let cursor = 0;
  let budget = max;

  function setBudget(n) {
    budget = Math.max(30, Math.min(max, Math.floor(n)));
  }

  function spawn(x, y, vx, vy, life, size, color, drag = 2.2, kind = 0) {
    // Find a free slot scanning from cursor; if all busy, overwrite the oldest candidate.
    let slot = -1;
    for (let i = 0; i < budget; i++) {
      const idx = (cursor + i) % budget;
      if (!items[idx].active) { slot = idx; break; }
    }
    if (slot < 0) slot = cursor % budget;
    cursor = (slot + 1) % budget;
    const p = items[slot];
    p.active = true;
    p.x = x;
    p.y = y;
    p.vx = vx;
    p.vy = vy;
    p.life = life;
    p.maxLife = life;
    p.size = size;
    p.color = color;
    p.drag = drag;
    p.kind = kind;
    p.rot = Math.random() * Math.PI * 2;
    p.spin = (Math.random() - 0.5) * 8;
  }

  function burst(x, y, color, count, opts = {}) {
    const n = Math.max(1, Math.round(count));
    const speed = opts.speed !== undefined ? opts.speed : 260;
    const life = opts.life !== undefined ? opts.life : 0.6;
    const size = opts.size !== undefined ? opts.size : 3;
    const spread = opts.spread !== undefined ? opts.spread : Math.PI * 2;
    const dir = opts.dir !== undefined ? opts.dir : 0;
    for (let i = 0; i < n; i++) {
      const a = dir + (Math.random() - 0.5) * spread;
      const sp = speed * (0.35 + Math.random() * 0.75);
      spawn(x, y, Math.cos(a) * sp, Math.sin(a) * sp, life * (0.6 + Math.random() * 0.6), size * (0.6 + Math.random() * 0.8), color, opts.drag !== undefined ? opts.drag : 2.4, opts.kind || 0);
    }
  }

  function emitTrail(x, y, vx, vy, color) {
    spawn(x + (Math.random() - 0.5) * 8, y + (Math.random() - 0.5) * 8, -vx * 0.15 + (Math.random() - 0.5) * 40, -vy * 0.15 + (Math.random() - 0.5) * 40, 0.32 + Math.random() * 0.18, 2.2 + Math.random() * 1.8, color, 3.2, 0);
  }

  function update(dt) {
    for (let i = 0; i < budget; i++) {
      const p = items[i];
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) { p.active = false; continue; }
      const d = Math.exp(-p.drag * dt);
      p.vx *= d;
      p.vy *= d;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.spin * dt;
    }
  }

  function draw(ctx) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < budget; i++) {
      const p = items[i];
      if (!p.active) continue;
      const a = Math.max(0, Math.min(1, p.life / p.maxLife));
      ctx.globalAlpha = a;
      ctx.fillStyle = p.color;
      if (p.kind === 1) {
        // spark line
        ctx.strokeStyle = p.color;
        ctx.lineWidth = Math.max(1, p.size * a);
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * 0.045, p.y - p.vy * 0.045);
        ctx.stroke();
      } else {
        const s = Math.max(0.4, p.size * a);
        ctx.beginPath();
        ctx.arc(p.x, p.y, s, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  function clear() {
    for (let i = 0; i < max; i++) items[i].active = false;
    cursor = 0;
  }

  function activeCount() {
    let n = 0;
    for (let i = 0; i < budget; i++) if (items[i].active) n++;
    return n;
  }

  return { items, max, spawn, burst, emitTrail, update, draw, clear, setBudget, activeCount, getBudget: () => budget };
}
