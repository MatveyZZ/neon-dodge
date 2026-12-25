// NEON DODGE — pure geometry helpers used by obstacles and tests.

export function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

export function dist2(ax, ay, bx, by) {
  const dx = ax - bx;
  const dy = ay - by;
  return dx * dx + dy * dy;
}

export function dist(ax, ay, bx, by) {
  return Math.sqrt(dist2(ax, ay, bx, by));
}

export function circleCircle(ax, ay, ar, bx, by, br) {
  const r = ar + br;
  return dist2(ax, ay, bx, by) <= r * r;
}

// Distance from point (px,py) to segment (ax,ay)-(bx,by).
export function pointSegmentDistance(px, py, ax, ay, bx, by) {
  const abx = bx - ax;
  const aby = by - ay;
  const len2 = abx * abx + aby * aby;
  if (len2 <= 1e-9) return dist(px, py, ax, ay);
  let t = ((px - ax) * abx + (py - ay) * aby) / len2;
  t = clamp(t, 0, 1);
  return dist(px, py, ax + abx * t, ay + aby * t);
}

export function circleSegment(px, py, pr, ax, ay, bx, by, segRadius = 0) {
  return pointSegmentDistance(px, py, ax, ay, bx, by) <= pr + segRadius;
}

// Oriented rectangle (box) vs circle. Box defined by center (cx,cy), half sizes (hx,hy), rotation (rad).
export function circleOBB(px, py, pr, cx, cy, hx, hy, rotation = 0) {
  const cos = Math.cos(-rotation);
  const sin = Math.sin(-rotation);
  const dx = px - cx;
  const dy = py - cy;
  const lx = dx * cos - dy * sin;
  const ly = dx * sin + dy * cos;
  const nx = clamp(lx, -hx, hx);
  const ny = clamp(ly, -hy, hy);
  const ddx = lx - nx;
  const ddy = ly - ny;
  return ddx * ddx + ddy * ddy <= pr * pr;
}

export function circleRect(px, py, pr, rx, ry, rw, rh) {
  const nx = clamp(px, rx, rx + rw);
  const ny = clamp(py, ry, ry + rh);
  const dx = px - nx;
  const dy = py - ny;
  return dx * dx + dy * dy <= pr * pr;
}

export function pointInRect(px, py, rx, ry, rw, rh) {
  return px >= rx && px <= rx + rw && py >= ry && py <= ry + rh;
}

export function pointInCircle(px, py, cx, cy, r) {
  return dist2(px, py, cx, cy) <= r * r;
}

// Shortest distance from a point to the arena border (used for spawn placement).
export function borderDistance(x, y, arena) {
  return Math.min(x, y, arena.w - x, arena.h - y);
}
