// Coordinates: part-local -> scene, and connector positions in the scene.
import type { Matrix, PartItem, Point, WireItem } from './sketch'

export interface Rect { x: number; y: number; w: number; h: number }

/** Part-local -> scene, as a DOMMatrix: translate(pos) * transform. */
export function partMatrix(item: PartItem): DOMMatrix {
  const m = new DOMMatrix().translate(item.pos.x, item.pos.y)
  const t = item.transform
  return t ? m.multiply(new DOMMatrix([t[0], t[1], t[2], t[3], t[4], t[5]])) : m
}

export function matrixToTransform(m: DOMMatrix): Matrix {
  return [m.a, m.b, m.c, m.d, m.e, m.f]
}

export function apply(m: DOMMatrix, p: Point): Point {
  const r = new DOMPoint(p.x, p.y).matrixTransform(m)
  return { x: r.x, y: r.y }
}

export function mapRect(m: DOMMatrix, r: Rect): Rect {
  const pts = [
    apply(m, { x: r.x, y: r.y }),
    apply(m, { x: r.x + r.w, y: r.y }),
    apply(m, { x: r.x, y: r.y + r.h }),
    apply(m, { x: r.x + r.w, y: r.y + r.h }),
  ]
  const xs = pts.map((p) => p.x)
  const ys = pts.map((p) => p.y)
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }
}

export const center = (r: Rect): Point => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 })
export const contains = (r: Rect, p: Point, tol = 0) =>
  p.x >= r.x - tol && p.x <= r.x + r.w + tol && p.y >= r.y - tol && p.y <= r.y + r.h + tol
export const intersects = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
export const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)

/** Wire end points in scene coordinates: connector0 at p1, connector1 at p2. */
export function wireEnds(w: WireItem): [Point, Point] {
  return [
    { x: w.pos.x + w.p1.x, y: w.pos.y + w.p1.y },
    { x: w.pos.x + w.p2.x, y: w.pos.y + w.p2.y },
  ]
}

export const WIRE_END_IDS = ['connector0', 'connector1'] as const

/** Bounding box of a part in scene coordinates, from its local size. */
export function partBox(item: PartItem, size: { width: number; height: number }): Rect {
  return mapRect(partMatrix(item), { x: 0, y: 0, w: size.width, h: size.height })
}

// ---------- wire curves ----------
// A wire is a straight segment or a cubic Bezier. Control points (cp) are stored like the
// ends: relative to the wire's pos.

export interface Bezier { p0: Point; c1: Point; c2: Point; p3: Point }

const lerp = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })

/** The wire as a Bezier in scene coordinates (a straight wire gets thirds as controls). */
export function wireBezier(w: WireItem): Bezier {
  const [p0, p3] = wireEnds(w)
  if (w.cp) {
    return {
      p0,
      c1: { x: w.pos.x + w.cp[0].x, y: w.pos.y + w.cp[0].y },
      c2: { x: w.pos.x + w.cp[1].x, y: w.pos.y + w.cp[1].y },
      p3,
    }
  }
  return { p0, c1: lerp(p0, p3, 1 / 3), c2: lerp(p0, p3, 2 / 3), p3 }
}

export function bezierAt(b: Bezier, t: number): Point {
  const u = 1 - t
  return {
    x: u * u * u * b.p0.x + 3 * u * u * t * b.c1.x + 3 * u * t * t * b.c2.x + t * t * t * b.p3.x,
    y: u * u * u * b.p0.y + 3 * u * u * t * b.c1.y + 3 * u * t * t * b.c2.y + t * t * t * b.p3.y,
  }
}

/** Parameter t of the point on the curve nearest to p. */
export function nearestT(b: Bezier, p: Point): number {
  let best = 0.5
  let bestD = Infinity
  for (let i = 0; i <= 64; i++) {
    const t = i / 64
    const d = dist(bezierAt(b, t), p)
    if (d < bestD) {
      bestD = d
      best = t
    }
  }
  // Refine around the best sample.
  let lo = Math.max(0, best - 1 / 64)
  let hi = Math.min(1, best + 1 / 64)
  for (let k = 0; k < 20; k++) {
    const a = lo + (hi - lo) / 3
    const c = hi - (hi - lo) / 3
    if (dist(bezierAt(b, a), p) < dist(bezierAt(b, c), p)) hi = c
    else lo = a
  }
  return (lo + hi) / 2
}

/** Split a Bezier at t (de Casteljau). */
export function splitBezier(b: Bezier, t: number): [Bezier, Bezier] {
  const a = lerp(b.p0, b.c1, t)
  const m = lerp(b.c1, b.c2, t)
  const c = lerp(b.c2, b.p3, t)
  const ab = lerp(a, m, t)
  const mc = lerp(m, c, t)
  const mid = lerp(ab, mc, t)
  return [
    { p0: b.p0, c1: a, c2: ab, p3: mid },
    { p0: mid, c1: mc, c2: c, p3: b.p3 },
  ]
}

/**
 * Bend a curve so it passes through p at parameter t, by moving both control points
 * by the same amount (B(t) moves by 3t(1-t) times that amount).
 */
export function bendThrough(b: Bezier, t: number, p: Point): Bezier {
  const k = 3 * t * (1 - t)
  if (k < 0.05) return b
  const at = bezierAt(b, t)
  const d = { x: (p.x - at.x) / k, y: (p.y - at.y) / k }
  return { ...b, c1: { x: b.c1.x + d.x, y: b.c1.y + d.y }, c2: { x: b.c2.x + d.x, y: b.c2.y + d.y } }
}

/** The similarity transform (move, turn, scale) that takes segment a0-a1 to b0-b1. */
export function similarity(a0: Point, a1: Point, b0: Point, b1: Point): (p: Point) => Point {
  const ax = a1.x - a0.x
  const ay = a1.y - a0.y
  const len2 = ax * ax + ay * ay
  if (len2 < 1e-6) return (p) => ({ x: p.x + b0.x - a0.x, y: p.y + b0.y - a0.y })
  const bx = b1.x - b0.x
  const by = b1.y - b0.y
  // Complex division (b1-b0)/(a1-a0).
  const re = (bx * ax + by * ay) / len2
  const im = (by * ax - bx * ay) / len2
  return (p) => {
    const x = p.x - a0.x
    const y = p.y - a0.y
    return { x: b0.x + x * re - y * im, y: b0.y + x * im + y * re }
  }
}

/** Is this Bezier (nearly) a straight line with evenly spaced controls? */
export function isStraight(b: Bezier): boolean {
  return dist(b.c1, lerp(b.p0, b.p3, 1 / 3)) < 0.5 && dist(b.c2, lerp(b.p0, b.p3, 2 / 3)) < 0.5
}
