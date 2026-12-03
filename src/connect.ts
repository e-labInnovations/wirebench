// Works out which connectors touch, the way Fritzing does on the breadboard:
// a pin in a hole (male over female), a wire end on any connector, wire ends on each other.
import type { Item, Link, Sketch } from './sketch'
import type { ConnectorPos, Scene } from './scene'
import { contains, dist, intersects } from './geometry'

const WIRE_TOL = 1.5

/**
 * Re-detect connections involving `touched` items (moved, added, rotated, rewired).
 * Connections between untouched items are kept exactly as read from the file, so a
 * sketch round-trips even where our hit-testing differs slightly from Fritzing's.
 */
export function recomputeLinks(sketch: Sketch, scene: Scene, touched: Set<number>) {
  const byMi = new Map<number, Item>(sketch.items.map((i) => [i.mi, i]))
  const editable = (mi: number) => {
    const it = byMi.get(mi)
    return !!it && scene.editable(it)
  }

  const all: ConnectorPos[] = []
  for (const item of sketch.items) if (scene.editable(item)) all.push(...scene.connectors(item))

  const found = new Map<number, Map<string, Link[]>>()
  const add = (a: ConnectorPos, b: ConnectorPos) => {
    let m = found.get(a.mi)
    if (!m) found.set(a.mi, (m = new Map()))
    const list = m.get(a.cid) ?? []
    if (!list.some((l) => l.mi === b.mi && l.cid === b.cid)) list.push({ mi: b.mi, cid: b.cid })
    m.set(a.cid, list)
  }
  const link = (a: ConnectorPos, b: ConnectorPos) => {
    if (!touched.has(a.mi) && !touched.has(b.mi)) return
    add(a, b)
    add(b, a)
  }

  const wires = all.filter((c) => c.type === 'wire')
  const females = all.filter((c) => c.type === 'female')
  const others = all.filter((c) => c.type !== 'wire')
  const males = all.filter((c) => c.type !== 'wire' && c.type !== 'female')

  // Bendpoints: wire ends joined only to other wire ends. Like Fritzing, a bendpoint sitting
  // over a breadboard hole is not plugged into it; it only joins the wire pieces.
  const joints = new Set<string>()
  for (const item of sketch.items) {
    if (item.kind !== 'wire') continue
    for (const [cid, list] of item.links) {
      if (list.length && list.every((l) => byMi.get(l.mi)?.kind === 'wire')) joints.add(`${item.mi}:${cid}`)
    }
  }

  // Wire ends land on any part connector, or on another wire's end.
  for (const w of wires) {
    const isJoint = joints.has(`${w.mi}:${w.cid}`)
    if (!isJoint) for (const c of others) if (contains(c.rect, w.center, WIRE_TOL)) link(w, c)
    for (const v of wires) if (v.mi !== w.mi && v.mi > w.mi && dist(v.center, w.center) <= WIRE_TOL) link(w, v)
  }
  // Pins go into holes.
  for (const m of males) {
    for (const f of females) if (m.mi !== f.mi && intersects(m.rect, f.rect)) link(m, f)
  }

  // Keep links to items we can't edit (we can't see their connectors), and links
  // between two untouched items.
  for (const item of sketch.items) {
    if (item.kind === 'note') continue
    if (!scene.editable(item)) continue
    const next = found.get(item.mi) ?? new Map<string, Link[]>()
    for (const [cid, list] of item.links) {
      for (const l of list) {
        if (!editable(l.mi) || (!touched.has(item.mi) && !touched.has(l.mi))) {
          const cur = next.get(cid) ?? []
          if (!cur.some((x) => x.mi === l.mi && x.cid === l.cid)) cur.push(l)
          next.set(cid, cur)
        }
      }
    }
    item.links = next
  }
}

/** Every connector that is connected, for drawing green markers. */
export function connectedSet(sketch: Sketch): Set<string> {
  const s = new Set<string>()
  for (const item of sketch.items) {
    if (item.kind === 'note') continue
    for (const [cid, list] of item.links) if (list.length) s.add(`${item.mi}:${cid}`)
  }
  return s
}
