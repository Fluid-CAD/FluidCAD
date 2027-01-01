// Plain 2D vectors as pairs, for the annotation geometry the sketcher and a
// drawing's sheet share: sketch-plane coordinates there, paper millimetres
// here. No kernel and no DOM.

export type Vec2 = [number, number];

export function sub(a: Vec2, b: Vec2): Vec2 {
  return [a[0] - b[0], a[1] - b[1]];
}

export function add(a: Vec2, b: Vec2): Vec2 {
  return [a[0] + b[0], a[1] + b[1]];
}

export function scale(a: Vec2, s: number): Vec2 {
  return [a[0] * s, a[1] * s];
}

export function norm(a: Vec2): number {
  return Math.hypot(a[0], a[1]);
}

export function normalize(a: Vec2): Vec2 {
  const len = norm(a);
  return len > 1e-12 ? [a[0] / len, a[1] / len] : [1, 0];
}

export function perp(a: Vec2): Vec2 {
  return [-a[1], a[0]];
}

export function mid(a: Vec2, b: Vec2): Vec2 {
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
}

export function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}
