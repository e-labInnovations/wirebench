// Editing the breadboard view: select, move (with pins snapping into holes), wire,
// rotate, delete, undo/redo. The model is the Sketch; Scene draws it.
import type { Item, Leg, Link, NoteItem, PartItem, Point, Sketch, WireItem } from './sketch'
import { allModelIndexes } from './sketch'
import type { ConnectorPos, Scene } from './scene'
import { resolvePart } from './library'
import { recomputeLinks, connectedSet } from './connect'
import {
  bendThrough, contains, dist, isStraight, matrixToTransform, nearestT, partBox, partMatrix, similarity, splitBezier,
  wireBezier, wireEnds, type Bezier, type Rect,
} from './geometry'
import { preparePartSvg, svgEl, DPI } from './partsvg'
import { store } from './ui/store'
import { xmlPropsFor } from './props'

const GRID = DPI * 0.1
const SNAP = 7
export const DEFAULT_WIRE_COLOR = '#418dd9' // Fritzing's blue

interface Snapshot {
  items: Item[]
  removed: Set<number>
  touched: Set<number>
  /** What was selected, so undo and redo bring the selection back too. */
  selection: number[]
  selected: number | null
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
  return {
    ...i, pos, links, legs,
    transform: i.transform ? [...i.transform] as PartItem['transform'] : undefined,
    props: new Map([...i.props].map(([k, v]) => [k, { ...v }])),
  }
}

/** What Copy puts on the clipboard: items plus the part definitions they need. */
interface Clip {
  items: Item[]
}
let clipboard: Clip | null = null

export class Editor {
  sketch: Sketch
  /** The item the inspector shows: the last one clicked. */
  selected: number | null = null
  /** Everything selected (wire pieces are expanded to whole wires when used). */
  selection = new Set<number>()
  dirty = false
  /** Items changed since the file was read; their connections get re-detected. */
  touched = new Set<number>()
  /** Fritzing's "curvy wires" setting: plain drag on a wire curves it instead of adding a bendpoint. */
  curvy = store.get('curvy') === '1'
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
    return {
      items: this.sketch.items.map(cloneItem),
      removed: new Set(this.sketch.removed),
      touched: new Set(this.touched),
      selection: [...this.selection],
      selected: this.selected,
    }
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
    // Bring back the selection from that moment (of what still exists).
    const still = s.selection.filter((mi) => this.item(mi))
    const primary = s.selected != null && this.item(s.selected) ? s.selected : (still[still.length - 1] ?? null)
    this.selection = new Set(still)
    this.selected = primary
    this.paintSelection()
    this.on.select(primary)
    this.committed()
  }

  setCurvy(on: boolean) {
    this.curvy = on
    store.set('curvy', on ? '1' : '0')
    this.on.change()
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
  /**
   * Select an item. `toggle` adds or removes it (Shift-click); `add` keeps the current
   * selection. Clicking an item that's already selected keeps the group, for dragging.
   */
  select(mi: number | null, mode: 'set' | 'toggle' | 'add' | 'keep' = 'set') {
    if (mi == null) this.selection.clear()
    else if (mode === 'toggle') {
      if (this.selection.has(mi)) this.selection.delete(mi)
      else this.selection.add(mi)
    } else if (mode === 'add') this.selection.add(mi)
    else if (mode === 'keep' && this.selection.has(mi)) {
      /* keep the group */
    } else {
      this.selection.clear()
      this.selection.add(mi)
    }
    for (const x of [...this.selection]) if (!this.item(x)) this.selection.delete(x)
    this.selected = mi != null && this.selection.has(mi) ? mi : ([...this.selection].pop() ?? null)
    this.paintSelection()
    this.on.select(this.selected)
  }

  selectMany(mis: number[], add = false) {
    if (!add) this.selection.clear()
    for (const mi of mis) this.selection.add(mi)
    this.selected = mis.length ? mis[mis.length - 1] : ([...this.selection].pop() ?? null)
    this.paintSelection()
    this.on.select(this.selected)
  }

  selectAll() {
    this.selectMany(this.sketch.items.filter((i) => this.scene.editable(i)).map((i) => i.mi))
  }

  private paintSelection() {
    for (const el of this.stage.querySelectorAll('#layer > .selected')) el.classList.remove('selected')
    for (const x of this.selectionMis()) this.scene.node(x)?.classList.add('selected')
  }

  /** Selected items we can edit, with wires expanded to all their pieces. */
  selectedItems(): Item[] {
    const out = new Set<Item>()
    for (const mi of this.selection) {
      const it = this.item(mi)
      if (!it || !this.scene.editable(it)) continue
      if (it.kind === 'wire') for (const w of this.chainOf(it)) out.add(w)
      else out.add(it)
    }
    return [...out]
  }

  /** Items inside a scene rectangle (fully contained), for box selection. */
  itemsInRect(r: Rect): number[] {
    const m = this.stage.getScreenCTM()
    if (!m) return []
    const inv = m.inverse()
    const out: number[] = []
    for (const it of this.sketch.items) {
      if (!this.scene.editable(it)) continue
      const node = this.scene.node(it.mi)
      if (!node) continue
      const b = node.getBoundingClientRect()
      const a = new DOMPoint(b.left, b.top).matrixTransform(inv)
      const c = new DOMPoint(b.right, b.bottom).matrixTransform(inv)
      if (a.x >= r.x && a.y >= r.y && c.x <= r.x + r.w && c.y <= r.y + r.h) out.push(it.mi)
    }
    return out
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
          // Bendpoints get a quiet dot; real ends show connected (green) or loose (red).
          const joint = this.jointOf(item, c.cid === 'connector1' ? 1 : 0)
          const cls = joint ? 'mark-joint' : linked ? 'mark-on' : 'mark-off'
          this.marks.append(svgEl('circle', { cx: c.center.x, cy: c.center.y, r: Math.max(1.4, (joint ? 1.7 : 2.2) * s), class: cls }))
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
    const base = layer === 'breadboardbreadboard' ? 1.5 : layer === 'breadboardWire' ? 3.5 : layer === 'breadboardNote' ? 6.5 : 2.5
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
      props: new Map(),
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
  /** Delete the selection. A wire goes with every piece joined to it at bendpoints. */
  deleteSelected() {
    const items = this.selectedItems()
    if (!items.length) return
    this.checkpoint()
    for (const x of items) this.removeItem(x)
    this.select(null)
    this.committed()
  }

  private removeItem(it: Item) {
    this.sketch.items = this.sketch.items.filter((i) => i !== it)
    if (it.el) this.sketch.removed.add(it.mi)
    for (const other of this.sketch.items) {
      if (other.kind === 'note') continue
      for (const [cid, list] of other.links) other.links.set(cid, list.filter((l) => l.mi !== it.mi))
    }
    this.touched.delete(it.mi)
    this.scene.remove(it.mi)
  }

  /** Scene bounding box of some items. */
  private boxOf(items: Item[]): Rect | null {
    const m = this.stage.getScreenCTM()
    if (!m) return null
    const inv = m.inverse()
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const it of items) {
      const node = this.scene.node(it.mi)
      if (!node) continue
      const b = node.getBoundingClientRect()
      const a = new DOMPoint(b.left, b.top).matrixTransform(inv)
      const c = new DOMPoint(b.right, b.bottom).matrixTransform(inv)
      x0 = Math.min(x0, a.x); y0 = Math.min(y0, a.y); x1 = Math.max(x1, c.x); y1 = Math.max(y1, c.y)
    }
    return Number.isFinite(x0) ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null
  }

  /** Apply a scene-space transform to items: parts get it in their matrix, wires and notes move their points. */
  private transformItems(items: Item[], m: DOMMatrix) {
    for (const it of items) {
      this.touched.add(it.mi)
      if (it.kind === 'part') {
        const full = m.multiply(partMatrix(it))
        // Keep pos, put the rest in the transform (as Fritzing stores it).
        it.transform = matrixToTransform(new DOMMatrix().translate(-it.pos.x, -it.pos.y).multiply(full))
      } else if (it.kind === 'wire') {
        const b = wireBezier(it)
        const f = (p: Point) => {
          const r = new DOMPoint(p.x, p.y).matrixTransform(m)
          return { x: r.x, y: r.y }
        }
        setWireGeom(it, { p0: f(b.p0), c1: f(b.c1), c2: f(b.c2), p3: f(b.p3) }, !!it.cp)
      } else {
        const r = new DOMPoint(it.pos.x + it.width / 2, it.pos.y + it.height / 2).matrixTransform(m)
        it.pos = { x: r.x - it.width / 2, y: r.y - it.height / 2 }
      }
      this.scene.updatePosition(it)
    }
  }

  /** After a rotate or flip: drop the parts into holes nearby, or onto the grid. */
  private resnap(items: Item[]) {
    const parts = items.filter((i): i is PartItem => i.kind === 'part')
    if (!parts.length) return
    const moving = new Set(items.map((i) => i.mi))
    const d = this.snapDelta(parts, { x: 0, y: 0 }, moving)
    if (!d.x && !d.y) return
    this.transformItems(items, new DOMMatrix().translate(d.x, d.y))
  }

  private movable(items: Item[]) {
    return items.filter((i) => !(i.kind === 'part' && i.locked))
  }

  /** Rotate the selection about its centre (one part: about its own centre, as Fritzing does). */
  rotateSelected(deg = 90) {
    const items = this.movable(this.selectedItems())
    if (!items.length) return
    const single = items.length === 1 && items[0].kind === 'part' ? items[0] : null
    const size = single ? this.scene.partSize(single) : null
    const box = single && size ? partBox(single, size) : this.boxOf(items)
    if (!box) return
    this.checkpoint()
    const c = { x: box.x + box.w / 2, y: box.y + box.h / 2 }
    this.transformItems(items, new DOMMatrix().translate(c.x, c.y).rotate(deg).translate(-c.x, -c.y))
    this.resnap(items)
    this.paintSelection()
    this.committed()
  }

  /** Parts in the selection that Fritzing lets you flip this way. */
  flippable(axis: 'h' | 'v'): PartItem[] {
    return this.movable(this.selectedItems()).filter(
      (i): i is PartItem => i.kind === 'part' && !!this.scene.def(i)?.flip[axis],
    )
  }

  /** Flip each flippable selected part about its own centre. */
  flipSelected(axis: 'h' | 'v') {
    const parts = this.flippable(axis)
    if (!parts.length) return false
    this.checkpoint()
    for (const p of parts) {
      const size = this.scene.partSize(p)
      if (!size) continue
      const b = partBox(p, size)
      const c = { x: b.x + b.w / 2, y: b.y + b.h / 2 }
      this.transformItems([p], new DOMMatrix().translate(c.x, c.y).scale(axis === 'h' ? -1 : 1, axis === 'v' ? -1 : 1).translate(-c.x, -c.y))
    }
    this.resnap(parts)
    this.committed()
    return true
  }

  /** Bring to front / send to back, within each item's own layer. */
  restack(where: 'front' | 'back') {
    const items = this.selectedItems()
    if (!items.length) return
    this.checkpoint()
    for (const it of items) {
      const band = Math.floor(it.z)
      const others = this.sketch.items.filter((o) => o !== it && Math.floor(o.z) === band).map((o) => o.z)
      if (!others.length) continue
      it.z = where === 'front' ? Math.max(...others) + 0.00001 : Math.max(band, Math.min(...others) - 0.00001)
      this.scene.remove(it.mi)
    }
    for (const it of items) this.scene.draw(it)
    this.paintSelection()
    this.committed()
  }

  /** Lock or unlock the selected parts (locked parts can't be moved). */
  toggleLock() {
    const parts = this.selectedItems().filter((i): i is PartItem => i.kind === 'part')
    if (!parts.length) return
    this.checkpoint()
    const lock = !parts.every((p) => p.locked)
    for (const p of parts) {
      p.locked = lock
      this.touched.add(p.mi)
    }
    this.committed()
  }

  get hasClipboard() {
    return !!clipboard?.items.length
  }

  copy() {
    const items = this.selectedItems()
    if (!items.length) return false
    clipboard = { items: items.map(cloneItem) }
    return true
  }

  cut() {
    if (!this.copy()) return
    this.deleteSelected()
  }

  /** Paste the clipboard, offset a little (or centred on `at`), and select it. */
  async paste(at?: Point) {
    const clip = clipboard
    if (!clip?.items.length) return
    // Parts copied from another sketch need their definitions here too.
    await Promise.all(clip.items.filter((i) => i.kind === 'part').map((i) => resolvePart((i as PartItem).moduleIdRef, this.sketch)))
    this.checkpoint()
    const fresh = clip.items.map(cloneItem).filter((i) => i.kind !== 'part' || this.sketch.defs.has(i.moduleIdRef))
    // Offset: 0.2 in, or move the group's centre to `at`.
    let dx = DPI * 0.2
    let dy = DPI * 0.2
    if (at) {
      const xs = fresh.map((i) => i.pos.x)
      const ys = fresh.map((i) => i.pos.y)
      dx = at.x - (Math.min(...xs) + Math.max(...xs)) / 2
      dy = at.y - (Math.min(...ys) + Math.max(...ys)) / 2
    }
    const remap = new Map<number, number>()
    let next = this.nextMi()
    for (const it of fresh) remap.set(it.mi, next++)
    for (const it of fresh) {
      it.mi = remap.get(it.mi)!
      delete it.el
      it.pos = { x: it.pos.x + dx, y: it.pos.y + dy }
      if (it.kind === 'part') {
        const def = this.sketch.defs.get(it.moduleIdRef)!
        it.title = this.nextTitle(def.label)
        it.locked = false
      } else if (it.kind === 'wire') it.title = this.nextTitle('Wire')
      if (it.kind !== 'note') {
        // Keep only connections inside the pasted group.
        const links = new Map<string, Link[]>()
        for (const [cid, list] of it.links) {
          const kept = list.filter((l) => remap.has(l.mi)).map((l) => ({ mi: remap.get(l.mi)!, cid: l.cid }))
          if (kept.length) links.set(cid, kept)
        }
        it.links = links
      }
      this.sketch.items.push(it)
      this.touched.add(it.mi)
      this.scene.draw(it)
    }
    this.resnap(fresh)
    this.selectMany(fresh.filter((i) => !(i.kind === 'wire' && this.chainOf(i)[0] !== i)).map((i) => i.mi))
    this.committed()
  }

  async duplicate() {
    if (this.copy()) await this.paste()
  }

  /**
   * Swap a part for another from its family (Fritzing's property pickers do this).
   * Position, rotation, label and lock stay, and so do instance properties the new part also
   * has (an LED keeps its colour when its package changes).
   */
  async swapPart(mi: number, moduleId: string) {
    const it = this.item(mi)
    if (it?.kind !== 'part' || it.moduleIdRef === moduleId) return false
    const def = await resolvePart(moduleId, this.sketch)
    if (!def) return false
    this.checkpoint()
    it.moduleIdRef = moduleId
    it.legs = this.scene.defaultLegs(def)
    const keep = new Set(xmlPropsFor(moduleId).map((d) => d.name.toLowerCase()))
    it.props = new Map([...it.props].filter(([k]) => keep.has(k)))
    this.touched.add(mi)
    this.scene.draw(it)
    this.resnap([it])
    this.select(mi)
    this.committed()
    return true
  }

  /** Set an instance property (e.g. a resistor's resistance) and redraw. */
  setProp(mi: number, name: string, value: string) {
    const it = this.item(mi)
    if (it?.kind !== 'part') return
    this.checkpoint()
    it.props.set(name.toLowerCase(), { name, value })
    this.touched.add(mi)
    this.scene.draw(it)
    this.select(mi)
    this.committed()
  }

  /** Rename an item's label (its instance title). */
  setTitle(mi: number, title: string) {
    const it = this.item(mi)
    const t = title.trim()
    if (!it || !t || t === it.title) return
    this.checkpoint()
    it.title = t
    this.touched.add(mi)
    this.select(mi)
    this.committed()
  }

  /** Add a note centred on p. */
  addNote(p: Point, text = 'Note') {
    this.checkpoint()
    const note: NoteItem = {
      kind: 'note',
      mi: this.nextMi(),
      title: this.nextTitle('Note'),
      z: this.nextZ('breadboardNote'),
      pos: { x: p.x - 100, y: p.y - 50 },
      width: 200,
      height: 100,
      text,
      textEdited: true,
    }
    this.sketch.items.push(note)
    this.touched.add(note.mi)
    this.scene.draw(note)
    this.select(note.mi)
    this.committed()
    return note
  }

  setNoteText(mi: number, text: string) {
    const it = this.item(mi)
    if (it?.kind !== 'note' || it.text === text) return
    this.checkpoint()
    it.text = text
    it.textEdited = true
    this.touched.add(mi)
    this.scene.draw(it)
    this.paintSelection()
    this.committed()
  }

  /** Drag a note's bottom-right corner to resize it. */
  beginNoteResize(note: NoteItem) {
    this.touched.add(note.mi)
    return {
      move: (p: Point) => {
        note.width = Math.max(60, p.x - note.pos.x)
        note.height = Math.max(40, p.y - note.pos.y)
        this.scene.draw(note)
        this.paintSelection()
      },
    }
  }

  /** Recolour the selected wire, all of its pieces. */
  setWireColor(color: string) {
    const wires = this.selectedItems().filter((i): i is WireItem => i.kind === 'wire')
    if (!wires.length) return
    this.checkpoint()
    for (const w of wires) {
      w.color = color
      this.scene.draw(w)
    }
    this.paintSelection()
    this.committed()
  }

  // ---------- wires: bendpoints and curves ----------
  /**
   * The wire ends joined to this end at a bendpoint: the end connects only to other
   * wires (not to a pin). Null when it is not a bendpoint.
   */
  jointOf(w: WireItem, end: 0 | 1): { w: WireItem; end: 0 | 1 }[] | null {
    const links = w.links.get(`connector${end}`) ?? []
    if (!links.length) return null
    const out: { w: WireItem; end: 0 | 1 }[] = []
    for (const l of links) {
      const o = this.item(l.mi)
      if (o?.kind !== 'wire') return null
      out.push({ w: o, end: endOf(l.cid) })
    }
    return out
  }

  /** Every wire piece joined to this one through bendpoints, in order along the wire. */
  chainOf(w: WireItem): WireItem[] {
    const seen = new Set<WireItem>([w])
    const queue = [w]
    while (queue.length) {
      const cur = queue.shift()!
      for (const end of [0, 1] as const) {
        for (const j of this.jointOf(cur, end) ?? []) {
          if (!seen.has(j.w)) {
            seen.add(j.w)
            queue.push(j.w)
          }
        }
      }
    }
    return [...seen]
  }

  /** Number of whole wires (pieces joined at bendpoints count once). */
  wireCount(): number {
    const seen = new Set<WireItem>()
    let n = 0
    for (const i of this.sketch.items) {
      if (i.kind !== 'wire' || seen.has(i)) continue
      n++
      for (const w of this.chainOf(i)) seen.add(w)
    }
    return n
  }

  /** Items to outline: the selection, with wires expanded to all their pieces. */
  selectionMis(): number[] {
    const out = new Set<number>()
    for (const mi of this.selection) {
      const it = this.item(mi)
      if (!it) continue
      if (it.kind === 'wire') for (const w of this.chainOf(it)) out.add(w.mi)
      else out.add(mi)
    }
    return [...out]
  }

  /**
   * Add a bendpoint to a wire at the point nearest p, splitting it in two pieces joined
   * end to end (how Fritzing stores bendpoints). Returns the joint, for dragging.
   */
  splitWire(w: WireItem, p: Point): { w: WireItem; end: 0 | 1 }[] {
    const bz = wireBezier(w)
    const t = Math.min(0.95, Math.max(0.05, nearestT(bz, p)))
    const [a, b] = splitBezier(bz, t)
    const curved = !!w.cp
    const w2 = this.newWire(a.p3, b.p3, w.color)
    w2.width = w.width
    w2.z = w.z
    setWireGeom(w, a, curved)
    setWireGeom(w2, b, curved)

    // w's far end and whatever it was connected to now belong to w2.
    const far = w.links.get('connector1') ?? []
    w2.links.set('connector1', far.map((l) => ({ ...l })))
    for (const l of far) {
      const o = this.item(l.mi)
      if (!o || o.kind === 'note') continue
      const back = o.links.get(l.cid) ?? []
      o.links.set(l.cid, back.map((x) => (x.mi === w.mi && x.cid === 'connector1' ? { mi: w2.mi, cid: 'connector1' } : x)))
    }
    w.links.set('connector1', [{ mi: w2.mi, cid: 'connector0' }])
    w2.links.set('connector0', [{ mi: w.mi, cid: 'connector1' }])

    this.sketch.items.splice(this.sketch.items.indexOf(w) + 1, 0, w2)
    this.touched.add(w.mi)
    this.touched.add(w2.mi)
    this.scene.draw(w)
    this.scene.draw(w2)
    return [{ w, end: 1 }, { w: w2, end: 0 }]
  }

  /** Remove the bendpoint at this wire end, joining the two pieces into one straight wire. */
  mergeAt(w: WireItem, end: 0 | 1): boolean {
    const joint = this.jointOf(w, end)
    if (!joint || joint.length !== 1) return false
    const { w: o, end: oe } = joint[0]
    if (o === w) return false
    this.checkpoint()
    const keepEnd: 0 | 1 = end === 1 ? 0 : 1
    const ends = wireEnds(w)
    const oEnds = wireEnds(o)
    const keepPt = ends[keepEnd]
    const farPt = oEnds[oe === 0 ? 1 : 0]
    const farCid = `connector${oe === 0 ? 1 : 0}`
    const farLinks = (o.links.get(farCid) ?? []).map((l) => ({ ...l }))
    const keepLinks = w.links.get(`connector${keepEnd}`) ?? []

    // Lay the merged wire out from w's kept end to o's far end.
    const [p0, p3] = keepEnd === 0 ? [keepPt, farPt] : [farPt, keepPt]
    setWireGeom(w, { p0, c1: p0, c2: p3, p3 }, false)
    const newFarCid = keepEnd === 0 ? 'connector1' : 'connector0'
    w.links = new Map([
      [`connector${keepEnd}`, keepLinks],
      [newFarCid, farLinks],
    ])
    for (const l of farLinks) {
      const t = this.item(l.mi)
      if (!t || t.kind === 'note') continue
      const back = t.links.get(l.cid) ?? []
      t.links.set(l.cid, back.map((x) => (x.mi === o.mi && x.cid === farCid ? { mi: w.mi, cid: newFarCid } : x)))
    }
    this.removeItem(o)
    this.touched.add(w.mi)
    this.scene.draw(w)
    this.select(w.mi)
    this.committed()
    return true
  }

  /** Start bending a wire into a curve through the drag point. */
  beginCurve(w: WireItem, from: Point) {
    const start = wireBezier(w)
    const t = Math.min(0.9, Math.max(0.1, nearestT(start, from)))
    this.touched.add(w.mi)
    return {
      move: (p: Point) => {
        setWireGeom(w, bendThrough(start, t, p), true)
        this.scene.updatePosition(w)
      },
      end: () => {
        // Dragged back to straight: store as a plain wire.
        if (w.cp && isStraight(wireBezier(w))) {
          w.cp = undefined
          this.scene.updatePosition(w)
        }
      },
    }
  }

  // ---------- bendable legs ----------
  /** Leg points of a part in scene coordinates. */
  private legScene(item: PartItem, legIdx: number): Point[] {
    const leg = item.legs[legIdx]
    const m = partMatrix(item)
    return leg.points.map((p) => {
      const r = new DOMPoint(leg.origin.x + p.x, leg.origin.y + p.y).matrixTransform(m)
      return { x: r.x, y: r.y }
    })
  }

  /**
   * What part of a bendable leg is under p: its end, a bend, or a segment (with the
   * nearest point on it).
   */
  legAt(item: PartItem, p: Point): { leg: number; point: number } | { leg: number; segment: number; at: Point } | null {
    const tol = Math.max(this.scene.legWidth(item), 6 / Math.max(this.getScale(), 0.5))
    for (let i = 0; i < item.legs.length; i++) {
      const pts = this.legScene(item, i)
      if (pts.length < 2) continue
      for (let k = pts.length - 1; k >= 1; k--) if (dist(pts[k], p) <= tol) return { leg: i, point: k }
    }
    for (let i = 0; i < item.legs.length; i++) {
      const pts = this.legScene(item, i)
      for (let k = 0; k < pts.length - 1; k++) {
        const a = pts[k]
        const b = pts[k + 1]
        const len2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2
        const t = len2 ? Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / len2)) : 0
        const q = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
        if (dist(q, p) <= tol * 0.8 && t > 0.05 && t < 0.95) return { leg: i, segment: k, at: q }
      }
    }
    return null
  }

  /** Add a bend to a leg at scene point p, on segment `segment`. Returns the new point's index. */
  insertLegPoint(item: PartItem, legIdx: number, segment: number, p: Point): number {
    const leg = item.legs[legIdx]
    const local = new DOMPoint(p.x, p.y).matrixTransform(partMatrix(item).inverse())
    leg.points.splice(segment + 1, 0, { x: local.x - leg.origin.x, y: local.y - leg.origin.y })
    this.touched.add(item.mi)
    this.scene.updateLegs(item)
    this.scene.draw(item)
    return segment + 1
  }

  /** Remove a bend from a leg (double-click). */
  removeLegPoint(item: PartItem, legIdx: number, point: number) {
    const leg = item.legs[legIdx]
    if (point <= 0 || point >= leg.points.length - 1) return false
    this.checkpoint()
    leg.points.splice(point, 1)
    this.touched.add(item.mi)
    this.scene.draw(item)
    this.paintSelection()
    this.committed()
    return true
  }

  /** Drag one point of a leg. The end snaps into a hole or onto another connector. */
  beginLegDrag(item: PartItem, legIdx: number, point: number) {
    this.touched.add(item.mi)
    const leg = item.legs[legIdx]
    const isEnd = point === leg.points.length - 1
    return {
      move: (p: Point, snap = true) => {
        const target = isEnd && snap ? this.nearestConnector(p, new Set([item.mi])) : undefined
        this.showHover(target)
        const q = target ? target.center : p
        const local = new DOMPoint(q.x, q.y).matrixTransform(partMatrix(item).inverse())
        leg.points[point] = { x: local.x - leg.origin.x, y: local.y - leg.origin.y }
        this.scene.updateLegs(item)
      },
    }
  }

  /** Move a set of wire ends together (a bendpoint). */
  moveJoint(joint: { w: WireItem; end: 0 | 1 }[], p: Point) {
    for (const { w, end } of joint) {
      this.touched.add(w.mi)
      setWireEnd(w, end, p)
      this.scene.updatePosition(w)
    }
  }

  nudge(dx: number, dy: number) {
    const items = this.movable(this.selectedItems())
    if (!items.length) return
    this.checkpoint()
    this.beginMove(items).move({ x: dx, y: dy }, false)
    this.committed()
  }

  // ---------- moving ----------
  /**
   * Start moving an item. Parts plugged into it come along, and so do the ends of
   * wires connected to anything that moves. Returns a function to apply a delta.
   */
  beginMove(primaries: Item | Item[]) {
    const roots = this.movable(Array.isArray(primaries) ? primaries : [primaries])
    const moving = new Set<number>(roots.map((i) => i.mi))
    for (const primary of roots) {
      const hasFemale = primary.kind === 'part' && this.scene.def(primary)?.connectors.some((c) => c.type === 'female')
      if (!hasFemale) continue
      for (const other of this.sketch.items) {
        if (other.kind !== 'part' || moving.has(other.mi) || other.locked) continue
        if ([...other.links.values()].some((ls) => ls.some((l) => l.mi === primary.mi))) moving.add(other.mi)
      }
    }
    const items = this.sketch.items.filter((i) => moving.has(i.mi))
    const start = new Map(items.map((i) => [i.mi, { ...i.pos }]))

    // Wire ends attached to moving items.
    const ends: { w: WireItem; end: 0 | 1; start: Point }[] = []
    const wholeWires: { w: WireItem; start: Point }[] = []
    {
      for (const w of this.sketch.items) {
        if (w.kind !== 'wire' || moving.has(w.mi)) continue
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
    let hole: Point | null = null // a hole of a moving breadboard (or anything with holes)
    let holed: PartItem | null = null
    for (const p of parts) {
      const s = start?.get(p.mi)
      const shift = s ? { x: s.x - p.pos.x, y: s.y - p.pos.y } : { x: 0, y: 0 }
      for (const c of this.scene.connectors(p)) {
        const at = { x: c.center.x + shift.x + delta.x, y: c.center.y + shift.y + delta.y }
        if (c.type !== 'female') pins.push(at)
        else if (!hole) {
          hole = at
          holed = p
        }
      }
    }
    const snapTo = (from: Point, pitchRef: Point) => {
      // Shift by the leftover fraction of the 0.1 in hole pitch, so both hole grids coincide.
      const dx = from.x - pitchRef.x
      const dy = from.y - pitchRef.y
      return { x: delta.x - (dx - Math.round(dx / GRID) * GRID), y: delta.y - (dy - Math.round(dy / GRID) * GRID) }
    }

    // 1. A breadboard lines its holes up with a breadboard nearby, overlapping or not.
    if (hole && holed) {
      const s = start?.get(holed.mi)
      const size = this.scene.partSize(holed)
      const mine = size ? partBox(holed, size) : null
      if (mine && s) {
        mine.x += s.x - holed.pos.x + delta.x
        mine.y += s.y - holed.pos.y + delta.y
      } else if (mine) {
        mine.x += delta.x
        mine.y += delta.y
      }
      let near: Point | null = null
      let nearD = DPI * 0.6
      for (const item of this.sketch.items) {
        if (moving.has(item.mi) || item.kind !== 'part' || !this.scene.editable(item)) continue
        const f = this.scene.connectors(item).find((c) => c.type === 'female')
        const sz = this.scene.partSize(item)
        if (!f || !sz || !mine) continue
        const b = partBox(item, sz)
        const gap = Math.max(0, b.x - (mine.x + mine.w), mine.x - (b.x + b.w), b.y - (mine.y + mine.h), mine.y - (b.y + b.h))
        if (gap < nearD) {
          nearD = gap
          near = f.center
        }
      }
      if (near) return snapTo(hole, near)
    }

    // 2. Pins drop into holes of parts that aren't moving.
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

    // 3. Grid: put a hole (or the first pin, or the corner) on the 0.1 in grid.
    const ref = hole ?? pins[0] ?? (() => {
      const p = parts[0]
      const s = start?.get(p.mi) ?? p.pos
      return { x: s.x + delta.x, y: s.y + delta.y }
    })()
    return snapTo(ref, { x: 0, y: 0 })
  }
}

/**
 * Move one end of a wire, keeping Fritzing's layout: pos is end 0, p1 is (0,0).
 * A curve keeps its shape: its control points move, turn and scale with the ends.
 */
export function setWireEnd(w: WireItem, end: 0 | 1, p: Point) {
  const old = wireBezier(w)
  const e0 = end === 0 ? p : old.p0
  const e1 = end === 1 ? p : old.p3
  if (!w.cp) {
    setWireGeom(w, { p0: e0, c1: e0, c2: e1, p3: e1 }, false)
    return
  }
  const map = similarity(old.p0, old.p3, e0, e1)
  setWireGeom(w, { p0: e0, c1: map(old.c1), c2: map(old.c2), p3: e1 }, true)
}

/** Set a wire's shape from a scene-space Bezier. */
export function setWireGeom(w: WireItem, b: Bezier, curved: boolean) {
  w.pos = { ...b.p0 }
  w.p1 = { x: 0, y: 0 }
  w.p2 = { x: b.p3.x - b.p0.x, y: b.p3.y - b.p0.y }
  w.cp = curved
    ? [
        { x: b.c1.x - b.p0.x, y: b.c1.y - b.p0.y },
        { x: b.c2.x - b.p0.x, y: b.c2.y - b.p0.y },
      ]
    : undefined
}

const endOf = (cid: string): 0 | 1 => (cid === 'connector1' ? 1 : 0)

function shrink(r: Rect): Rect {
  const w = Math.max(r.w, 2)
  const h = Math.max(r.h, 2)
  return { x: r.x + (r.w - w) / 2, y: r.y + (r.h - h) / 2, w, h }
}

