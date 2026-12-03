// Editing the breadboard view: select, move (with pins snapping into holes), wire,
// rotate, delete, undo/redo. The model is the Sketch; Scene draws it.
import type { Item, Leg, Link, PartItem, Point, Sketch, WireItem } from './sketch'
import { allModelIndexes } from './sketch'
import type { ConnectorPos, Scene } from './scene'
import { resolvePart } from './library'
import { recomputeLinks, connectedSet } from './connect'
import { contains, dist, matrixToTransform, partMatrix, partBox, wireEnds, type Rect } from './geometry'
import { preparePartSvg, svgEl, DPI } from './partsvg'

const GRID = DPI * 0.1
const SNAP = 7
export const DEFAULT_WIRE_COLOR = '#418dd9'

interface Snapshot {
  items: Item[]
  removed: Set<number>
  touched: Set<number>
}

export interface EditorEvents {
  /** The model changed (positions, items, links). */
  change: () => void
  /** Selection changed. */
  select: (mi: number | null) => void
}

function cloneItem(i: Item): Item {
  const pos = { ...i.pos }
  if (i.kind === 'note') return { ...i, pos }
  const links = new Map<string, Link[]>([...i.links].map(([k, v]) => [k, v.map((l) => ({ ...l }))]))
  if (i.kind === 'wire') {
    return { ...i, pos, links, p1: { ...i.p1 }, p2: { ...i.p2 }, cp: i.cp ? [{ ...i.cp[0] }, { ...i.cp[1] }] : undefined }
  }
  const legs: Leg[] = i.legs.map((l) => ({ ...l, origin: { ...l.origin }, points: l.points.map((p) => ({ ...p })) }))
  return { ...i, pos, links, legs, transform: i.transform ? [...i.transform] as PartItem['transform'] : undefined }
}

export class Editor {
  sketch: Sketch
  selected: number | null = null
  dirty = false
  /** Items changed since the file was read; their connections get re-detected. */
  touched = new Set<number>()
  private undoStack: Snapshot[] = []
  private redoStack: Snapshot[] = []
  private scene: Scene
  private stage: SVGSVGElement
  private marks: SVGGElement
  private hover: SVGGElement
  private on: EditorEvents
  private getScale: () => number

  constructor(sketch: Sketch, scene: Scene, stage: SVGSVGElement, on: EditorEvents, getScale: () => number) {
    this.sketch = sketch
    this.scene = scene
    this.stage = stage
    this.on = on
    this.getScale = getScale
    this.marks = stage.querySelector<SVGGElement>('#marks')!
    this.hover = stage.querySelector<SVGGElement>('#hover')!
  }

  // ---------- queries ----------
  item(mi: number | null) {
    return mi == null ? undefined : this.sketch.items.find((i) => i.mi === mi)
  }

  get canUndo() {
    return this.undoStack.length > 0
  }
  get canRedo() {
    return this.redoStack.length > 0
  }

  toScene(e: { clientX: number; clientY: number }): Point {
    const m = this.stage.getScreenCTM()!
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse())
    return { x: p.x, y: p.y }
  }

  /** The connector of `item` under scene point p, if any. */
  connectorAt(item: Item, p: Point): ConnectorPos | undefined {
    const tol = 2 / Math.max(this.getScale(), 0.5)
    let best: ConnectorPos | undefined
    let bestD = Infinity
    for (const c of this.scene.connectors(item)) {
      if (!contains(c.rect, p, tol)) continue
      const d = dist(c.center, p)
      if (d < bestD) {
        best = c
        bestD = d
      }
    }
    return best
  }

  /** The nearest connector to p on any item except `skip`, within SNAP px. */
  nearestConnector(p: Point, skip: Set<number>): ConnectorPos | undefined {
    let best: ConnectorPos | undefined
    let bestD = SNAP / Math.max(this.getScale(), 0.5)
    for (const item of this.sketch.items) {
      if (skip.has(item.mi) || !this.scene.editable(item)) continue
      for (const c of this.scene.connectors(item)) {
        const d = contains(c.rect, p) ? 0 : dist(c.center, p)
        if (d < bestD) {
          best = c
          bestD = d
        }
      }
    }
    return best
  }

  // ---------- history ----------
  private snapshot(): Snapshot {
    return { items: this.sketch.items.map(cloneItem), removed: new Set(this.sketch.removed), touched: new Set(this.touched) }
  }

  /** Call before a change. */
  checkpoint() {
    this.undoStack.push(this.snapshot())
    if (this.undoStack.length > 200) this.undoStack.shift()
    this.redoStack = []
  }

  private restore(s: Snapshot) {
    this.sketch.items = s.items.map(cloneItem)
    this.sketch.removed = new Set(s.removed)
    this.touched = new Set(s.touched)
    this.scene.redrawAll()
    if (this.selected != null && !this.item(this.selected)) this.select(null)
    this.committed()
  }

  /** Forget undo history and mark as saved (e.g. for a freshly created sketch). */
  resetHistory() {
    this.undoStack = []
    this.redoStack = []
    this.dirty = false
    this.on.change()
  }

  undo() {
    const s = this.undoStack.pop()
    if (!s) return
    this.redoStack.push(this.snapshot())
    this.restore(s)
  }

  redo() {
    const s = this.redoStack.pop()
    if (!s) return
    this.undoStack.push(this.snapshot())
    this.restore(s)
  }

  /** After any finished change: recompute connections, redraw markers, notify. */
  committed() {
    recomputeLinks(this.sketch, this.scene, this.touched)
    this.drawMarks()
    this.dirty = true
    this.on.change()
  }

  // ---------- selection ----------
  select(mi: number | null) {
    this.selected = mi
    for (const el of this.stage.querySelectorAll('#layer > .selected')) el.classList.remove('selected')
    if (mi != null) this.scene.node(mi)?.classList.add('selected')
    this.on.select(mi)
  }

  // ---------- markers ----------
  /** Green on connected connectors, red on loose wire ends. */
  drawMarks() {
    this.marks.replaceChildren()
    const on = connectedSet(this.sketch)
    const s = 1 / Math.max(this.getScale(), 0.3)
    for (const item of this.sketch.items) {
      if (!this.scene.editable(item) || item.kind === 'note') continue
      for (const c of this.scene.connectors(item)) {
        const linked = on.has(`${c.mi}:${c.cid}`)
        if (item.kind === 'wire') {
          this.marks.append(svgEl('circle', { cx: c.center.x, cy: c.center.y, r: Math.max(1.6, 2.2 * s), class: linked ? 'mark-on' : 'mark-off' }))
        } else if (linked) {
          const r = shrink(c.rect)
          this.marks.append(svgEl('rect', { x: r.x, y: r.y, width: r.w, height: r.h, class: 'mark-on' }))
        }
      }
    }
  }

  /** Hover ring on the connector under the pointer. */
  showHover(c?: ConnectorPos) {
    this.hover.replaceChildren()
    if (!c) return
    const r = Math.max(c.rect.w, c.rect.h) / 2 + 2 / Math.max(this.getScale(), 0.5)
    this.hover.append(svgEl('circle', { cx: c.center.x, cy: c.center.y, r, class: 'hover-ring' }))
  }

  // ---------- adding ----------
  private nextMi() {
    return Math.max(0, ...allModelIndexes(this.sketch), ...this.sketch.items.map((i) => i.mi)) + 1
  }

  private nextTitle(prefix: string) {
    let n = 0
    const re = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\d+)$`)
    for (const i of this.sketch.items) {
      const m = re.exec(i.title)
      if (m) n = Math.max(n, Number(m[1]))
    }
    return `${prefix}${n + 1}`
  }

  private nextZ(layer: string) {
    const base = layer === 'breadboardbreadboard' ? 1.5 : layer === 'breadboardWire' ? 3.5 : 2.5
    const same = this.sketch.items.filter((i) => Math.floor(i.z) === Math.floor(base)).map((i) => i.z)
    return same.length ? Math.max(...same) + 0.00001 : base
  }

  /** Place a library part centred on scene point p. */
  async addPart(moduleId: string, p: Point): Promise<PartItem | null> {
    const def = await resolvePart(moduleId, this.sketch)
    if (!def) return null
    const { width, height } = preparePartSvg(def.svg, 'size-', [])
    this.checkpoint()
    const item: PartItem = {
      kind: 'part',
      mi: this.nextMi(),
      title: this.nextTitle(def.label),
      z: this.nextZ(def.viewLayers.breadboardView ?? 'breadboard'),
      pos: { x: p.x - width / 2, y: p.y - height / 2 },
      moduleIdRef: def.moduleId,
      legs: this.scene.defaultLegs(def),
      links: new Map(),
    }
    this.sketch.items.push(item)
    this.touched.add(item.mi)
    this.scene.draw(item)
    // Drop it into nearby holes, or onto the grid.
    const d = this.snapDelta([item], { x: 0, y: 0 }, new Set([item.mi]))
    item.pos = { x: item.pos.x + d.x, y: item.pos.y + d.y }
    this.scene.updatePosition(item)
    this.select(item.mi)
    this.committed()
    return item
  }

  newWire(a: Point, b: Point, color = DEFAULT_WIRE_COLOR): WireItem {
    const mi = this.nextMi()
    this.touched.add(mi)
    return {
      kind: 'wire',
      mi,
      title: this.nextTitle('Wire'),
      z: this.nextZ('breadboardWire'),
      pos: { ...a },
      p1: { x: 0, y: 0 },
      p2: { x: b.x - a.x, y: b.y - a.y },
      color,
      width: (22.2222 / 1000) * DPI,
      links: new Map(),
    }
  }

  // ---------- changing ----------
  deleteSelected() {
    const it = this.item(this.selected)
    if (!it || !this.scene.editable(it)) return
    this.checkpoint()
    this.sketch.items = this.sketch.items.filter((i) => i !== it)
    if (it.el) this.sketch.removed.add(it.mi)
    for (const other of this.sketch.items) {
      if (other.kind === 'note') continue
      for (const [cid, list] of other.links) other.links.set(cid, list.filter((l) => l.mi !== it.mi))
    }
    this.touched.delete(it.mi)
    this.scene.remove(it.mi)
    this.select(null)
    this.committed()
  }

  rotateSelected(deg = 90) {
    const it = this.item(this.selected)
    if (!it || it.kind !== 'part' || !this.scene.editable(it)) return
    const size = this.scene.partSize(it)
    if (!size) return
    this.checkpoint()
    this.touched.add(it.mi)
    const box = partBox(it, size)
    const c = { x: box.x + box.w / 2, y: box.y + box.h / 2 }
    const full = new DOMMatrix().translate(c.x, c.y).rotate(deg).translate(-c.x, -c.y).multiply(partMatrix(it))
    // Keep pos, put the rest in the transform (as Fritzing stores it).
    it.transform = matrixToTransform(new DOMMatrix().translate(-it.pos.x, -it.pos.y).multiply(full))
    this.scene.updatePosition(it)
    const d = this.snapDelta([it], { x: 0, y: 0 }, new Set([it.mi]))
    it.pos = { x: it.pos.x + d.x, y: it.pos.y + d.y }
    this.scene.updatePosition(it)
    this.committed()
  }

  setWireColor(color: string) {
    const it = this.item(this.selected)
    if (!it || it.kind !== 'wire') return
    this.checkpoint()
    it.color = color
    this.scene.draw(it)
    this.select(it.mi)
    this.committed()
  }

  nudge(dx: number, dy: number) {
    const it = this.item(this.selected)
    if (!it || !this.scene.editable(it)) return
    this.checkpoint()
    const drag = this.beginMove(it)
    drag.move({ x: dx, y: dy }, false)
    this.committed()
  }

  // ---------- moving ----------
  /**
   * Start moving an item. Parts plugged into it come along, and so do the ends of
   * wires connected to anything that moves. Returns a function to apply a delta.
   */
  beginMove(primary: Item) {
    const moving = new Set<number>([primary.mi])
    const hasFemale = primary.kind === 'part' && this.scene.def(primary)?.connectors.some((c) => c.type === 'female')
    if (hasFemale) {
      for (const other of this.sketch.items) {
        if (other.kind !== 'part' || other === primary) continue
        if ([...other.links.values()].some((ls) => ls.some((l) => l.mi === primary.mi))) moving.add(other.mi)
      }
    }
    const items = this.sketch.items.filter((i) => moving.has(i.mi))
    const start = new Map(items.map((i) => [i.mi, { ...i.pos }]))

    // Wire ends attached to moving items.
    const ends: { w: WireItem; end: 0 | 1; start: Point }[] = []
    const wholeWires: { w: WireItem; start: Point }[] = []
    if (primary.kind !== 'wire') {
      for (const w of this.sketch.items) {
        if (w.kind !== 'wire') continue
        const e = wireEnds(w)
        const att = ([0, 1] as const).filter((k) => (w.links.get(`connector${k}`) ?? []).some((l) => moving.has(l.mi)))
        if (att.length === 2) wholeWires.push({ w, start: { ...w.pos } })
        else for (const k of att) ends.push({ w, end: k, start: e[k] })
      }
    }

    for (const i of items) this.touched.add(i.mi)
    for (const { w } of [...ends, ...wholeWires]) this.touched.add(w.mi)

    const parts = items.filter((i): i is PartItem => i.kind === 'part')
    return {
      move: (delta: Point, snap = true) => {
        const d = snap && parts.length ? this.snapDelta(parts, delta, moving, start) : delta
        for (const i of items) {
          const s = start.get(i.mi)!
          i.pos = { x: s.x + d.x, y: s.y + d.y }
          this.scene.updatePosition(i)
        }
        for (const { w, start: s } of wholeWires) {
          w.pos = { x: s.x + d.x, y: s.y + d.y }
          this.scene.updatePosition(w)
        }
        for (const { w, end, start: s } of ends) setWireEnd(w, end, { x: s.x + d.x, y: s.y + d.y })
        for (const { w } of ends) this.scene.updatePosition(w)
      },
    }
  }

  /**
   * Adjust a move so a pin lands in a hole (female connector) of a non-moving item,
   * or failing that, so the first pin lands on the 0.1 in grid.
   */
  snapDelta(parts: PartItem[], delta: Point, moving: Set<number>, start?: Map<number, Point>): Point {
    const pins: Point[] = []
    for (const p of parts) {
      const s = start?.get(p.mi)
      const shift = s ? { x: s.x - p.pos.x, y: s.y - p.pos.y } : { x: 0, y: 0 }
      for (const c of this.scene.connectors(p)) {
        if (c.type === 'female') continue
        pins.push({ x: c.center.x + shift.x + delta.x, y: c.center.y + shift.y + delta.y })
      }
    }
    let best: Point | null = null
    let bestD = SNAP
    for (const item of this.sketch.items) {
      if (moving.has(item.mi) || item.kind !== 'part' || !this.scene.editable(item)) continue
      for (const f of this.scene.connectors(item)) {
        if (f.type !== 'female') continue
        for (const p of pins) {
          const d = dist(p, f.center)
          if (d < bestD) {
            bestD = d
            best = { x: f.center.x - p.x, y: f.center.y - p.y }
          }
        }
      }
    }
    if (best) return { x: delta.x + best.x, y: delta.y + best.y }
    // Grid: align the first pin, or the part's corner.
    const ref = pins[0] ?? (() => {
      const p = parts[0]
      const s = start?.get(p.mi) ?? p.pos
      return { x: s.x + delta.x, y: s.y + delta.y }
    })()
    return {
      x: delta.x + Math.round(ref.x / GRID) * GRID - ref.x,
      y: delta.y + Math.round(ref.y / GRID) * GRID - ref.y,
    }
  }
}

/** Move one end of a wire, keeping Fritzing's layout: pos is end 0, p1 is (0,0). */
export function setWireEnd(w: WireItem, end: 0 | 1, p: Point) {
  const [a, b] = wireEnds(w)
  const e0 = end === 0 ? p : a
  const e1 = end === 1 ? p : b
  w.pos = { ...e0 }
  w.p1 = { x: 0, y: 0 }
  w.p2 = { x: e1.x - e0.x, y: e1.y - e0.y }
  // A curve fitted to the old ends no longer fits.
  w.cp = undefined
}

function shrink(r: Rect): Rect {
  const w = Math.max(r.w, 2)
  const h = Math.max(r.h, 2)
  return { x: r.x + (r.w - w) / 2, y: r.y + (r.h - h) / 2, w, h }
}

