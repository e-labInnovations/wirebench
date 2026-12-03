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
