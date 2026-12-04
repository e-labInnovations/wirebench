// Draws a sketch's breadboard view as SVG, one <g> per item, and knows where every
// connector sits in the scene.
import type { Item, NoteItem, PartItem, Sketch, WireItem, Leg } from './sketch'
import { resolvePart, type PartDef } from './library'
import { preparePartSvg, svgEl, type LegStyle } from './partsvg'
import { isResistor, ledColor, paintColorParts, paintResistor, parseOhms } from './props'
import { namedColor } from './ui/inspector'
import { apply, center, mapRect, partMatrix, wireEnds, WIRE_END_IDS, type Rect } from './geometry'
import type { Point } from './sketch'

export interface Skipped {
  moduleId: string
  title: string
  reason: string
}

export interface ConnectorPos {
  mi: number
  cid: string
  /** male, female, wire... For wire ends: 'wire'. */
  type: string
  rect: Rect
  center: Point
}

interface PartGeometry {
  width: number
  height: number
  /** Connector rects in part-local px, by connector id. */
  rects: Map<string, Rect>
  legStyles: Map<string, LegStyle>
}

export class Scene {
  sketch: Sketch | null = null
  skipped: Skipped[] = []
  private nodes = new Map<number, SVGGElement>()
  private geometry = new Map<string, PartGeometry>()
  private seq = 0
  private layer: SVGGElement

  constructor(layer: SVGGElement) {
    this.layer = layer
  }

  /** Resolve every part definition the sketch needs, then draw everything. */
  async load(sketch: Sketch) {
    this.sketch = sketch
    this.skipped = []
    await Promise.all(
      [...new Set(sketch.items.filter((i) => i.kind === 'part').map((i) => (i as PartItem).moduleIdRef))].map((id) =>
        resolvePart(id, sketch),
      ),
    )
    for (const item of sketch.items) {
      if (item.kind === 'part' && !sketch.defs.get(item.moduleIdRef)) {
        this.skipped.push({
          moduleId: item.moduleIdRef,
          title: item.title,
          reason: 'No breadboard image. Generated parts like pin headers are not supported yet.',
        })
      }
    }
    this.redrawAll()
  }

  def(item: PartItem): PartDef | undefined {
    return this.sketch?.defs.get(item.moduleIdRef)
  }

  /** Parts we can draw and edit. Others are kept in the file untouched. */
  editable(item: Item): boolean {
    return item.kind !== 'part' || !!this.def(item)
  }

  redrawAll() {
    this.layer.replaceChildren()
    this.nodes.clear()
    if (!this.sketch) return
    for (const item of [...this.sketch.items].sort((a, b) => a.z - b.z)) this.draw(item)
  }

  node(mi: number) {
    return this.nodes.get(mi)
  }

  /** Draw or redraw one item, keeping its place in the stacking order. */
  draw(item: Item) {
    const old = this.nodes.get(item.mi)
    const el = item.kind === 'wire' ? this.drawWire(item) : item.kind === 'note' ? this.drawNote(item) : this.drawPart(item)
    if (!el) {
      old?.remove()
      this.nodes.delete(item.mi)
      return
    }
    el.dataset.mi = String(item.mi)
    if (old) old.replaceWith(el)
    else {
      // Insert by z.
      const after = [...this.layer.children].find((c) => {
        const other = this.sketch!.items.find((i) => i.mi === Number((c as SVGElement).dataset.mi))
        return other && other.z > item.z
      })
      this.layer.insertBefore(el, after ?? null)
    }
    this.nodes.set(item.mi, el)
    if (item.kind === 'part') this.measure(item, el)
  }

  remove(mi: number) {
    this.nodes.get(mi)?.remove()
    this.nodes.delete(mi)
  }

  /** Cheap update while dragging: only the transform or path changes. */
  updatePosition(item: Item) {
    const el = this.nodes.get(item.mi)
    if (!el) return
    if (item.kind === 'part') el.setAttribute('transform', partMatrixAttr(item))
    else if (item.kind === 'note') el.setAttribute('transform', `translate(${item.pos.x} ${item.pos.y})`)
    else this.draw(item)
  }

  // ---------- parts ----------
  private drawPart(item: PartItem): SVGGElement | null {
    const def = this.def(item)
    if (!def) return null
    const prefix = `p${++this.seq}-`
    const { el, width, height, legStyles } = preparePartSvg(def.svg, prefix, legIdsOf(def))
    const g = svgEl('g', { class: 'item part', transform: partMatrixAttr(item) })
    g.dataset.prefix = prefix
    g.append(el)
    if (isResistor(def.moduleId)) {
      const ohms = parseOhms(item.props.get('resistance')?.value ?? def.info.props?.Resistance ?? '220')
      if (ohms) paintResistor(el, prefix, ohms)
    }
    const color = ledColor(def.moduleId, item.props.get('color')?.value)
    if (color) paintColorParts(el, prefix, color)
    if (!this.geometry.has(def.moduleId)) {
      this.geometry.set(def.moduleId, { width, height, rects: new Map(), legStyles })
    }

    // Bendable legs, drawn on top like Fritzing does.
    item.legs.forEach((leg, i) => {
      if (leg.points.length < 2) return
      const style = legStyles.get(legIdFor(def, leg.connectorId)) ?? legStyles.values().next().value
      g.append(
        svgEl('polyline', {
          class: 'leg',
          'data-leg': i,
          points: legPoints(leg),
          fill: 'none',
          stroke: style?.stroke ?? '#8c8c8c',
          'stroke-width': style?.width ?? 2.7,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
        }),
      )
    })
    return g
  }

  /** Redraw just the legs of a part (cheap, for dragging a leg). */
  updateLegs(item: PartItem) {
    const g = this.nodes.get(item.mi)
    if (!g) return
    item.legs.forEach((leg, i) => g.querySelector(`polyline.leg[data-leg="${i}"]`)?.setAttribute('points', legPoints(leg)))
  }

  /** Leg stroke width in part px, for hit-testing. */
  legWidth(item: PartItem): number {
    const def = this.def(item)
    const geo = def && this.geometry.get(def.moduleId)
    return geo?.legStyles.values().next().value?.width ?? 2.7
  }

  /** Measure connector rects in part-local px, once per part type. Needs the node in the DOM. */
  private measure(item: PartItem, g: SVGGElement) {
    const def = this.def(item)!
    const geo = this.geometry.get(def.moduleId)!
    if (geo.rects.size) return
    const gm = g.getScreenCTM()
    if (!gm) return
    const inv = gm.inverse()
    const prefix = g.dataset.prefix!
    for (const c of def.connectors) {
      const el = g.querySelector<SVGGraphicsElement>(`[id="${CSS.escape(prefix + c.svgId)}"]`)
      const m = el?.getScreenCTM()
      if (!el || !m) continue
      const b = el.getBBox()
      geo.rects.set(c.id, mapRect(inv.multiply(m), { x: b.x, y: b.y, w: b.width, h: b.height }))
    }
  }

  partSize(item: PartItem) {
    const def = this.def(item)
    return def ? this.geometry.get(def.moduleId) : undefined
  }

  /** Default straight legs for a newly placed part, from its SVG. */
  defaultLegs(def: PartDef): Leg[] {
    const { legStyles } = preparePartSvg(def.svg, 'tmp-', legIdsOf(def))
    const legs: Leg[] = []
    for (const c of def.connectors) {
      const line = c.legId ? legStyles.get(c.legId)?.line : undefined
      if (!line) continue
      legs.push({ connectorId: c.id, origin: line[0], points: [{ x: 0, y: 0 }, { x: line[1].x - line[0].x, y: line[1].y - line[0].y }] })
    }
    return legs
  }

  /** Every connector of an item, in scene coordinates. */
  connectors(item: Item): ConnectorPos[] {
    if (item.kind === 'note') return []
    if (item.kind === 'wire') {
      return wireEnds(item).map((p, i) => ({
        mi: item.mi,
        cid: WIRE_END_IDS[i],
        type: 'wire',
        rect: { x: p.x - item.width / 2, y: p.y - item.width / 2, w: item.width, h: item.width },
        center: p,
      }))
    }
    const def = this.def(item)
    const geo = def && this.geometry.get(def.moduleId)
    if (!def || !geo) return []
    const m = partMatrix(item)
    const out: ConnectorPos[] = []
    for (const c of def.connectors) {
      const leg = item.legs.find((l) => l.connectorId === c.id)
      let rect: Rect | undefined
      if (leg && leg.points.length) {
        // A bendable leg connects at its far end.
        const end = leg.points[leg.points.length - 1]
        const p = apply(m, { x: leg.origin.x + end.x, y: leg.origin.y + end.y })
        rect = { x: p.x - 2, y: p.y - 2, w: 4, h: 4 }
      } else {
        const local = geo.rects.get(c.id)
        if (local) rect = mapRect(m, local)
      }
      if (rect) out.push({ mi: item.mi, cid: c.id, type: c.type, rect, center: center(rect) })
    }
    return out
  }

  // ---------- wires ----------
  private drawWire(w: WireItem): SVGGElement {
    const d = wirePath(w)
    const g = svgEl('g', { class: 'item wire', transform: `translate(${w.pos.x} ${w.pos.y})` })
    g.append(
      // Wide invisible stroke, so thin wires are easy to grab.
      svgEl('path', { d, class: 'wire-hit', fill: 'none', stroke: 'transparent', 'stroke-width': Math.max(10, w.width + 6), 'stroke-linecap': 'round' }),
      svgEl('path', { d, fill: 'none', stroke: wireShadow(w.color), 'stroke-width': w.width + 1.5, 'stroke-linecap': 'round' }),
      svgEl('path', { d, fill: 'none', stroke: w.color, 'stroke-width': w.width, 'stroke-linecap': 'round' }),
    )
    return g
  }

  // ---------- notes ----------
  private drawNote(n: NoteItem): SVGGElement {
    const g = svgEl('g', { class: 'item note', transform: `translate(${n.pos.x} ${n.pos.y})` })
    g.append(svgEl('rect', { width: n.width, height: n.height, rx: 2, class: 'note-paper' }))
    const fo = svgEl('foreignObject', { x: 6, y: 6, width: Math.max(0, n.width - 12), height: Math.max(0, n.height - 12) })
    const div = document.createElement('div')
    div.className = 'note-text'
    div.textContent = n.text
    fo.append(div)
    g.append(fo)
    return g
  }
}

const legPoints = (leg: Leg) => leg.points.map((p) => `${leg.origin.x + p.x},${leg.origin.y + p.y}`).join(' ')

export function wirePath(w: WireItem) {
  const { p1, p2, cp } = w
  return cp
    ? `M${p1.x},${p1.y} C${cp[0].x},${cp[0].y} ${cp[1].x},${cp[1].y} ${p2.x},${p2.y}`
    : `M${p1.x},${p1.y} L${p2.x},${p2.y}`
}

function partMatrixAttr(item: PartItem) {
  const t = item.transform
  return `translate(${item.pos.x} ${item.pos.y})${t ? ` matrix(${t.join(' ')})` : ''}`
}

function legIdsOf(def: PartDef) {
  return def.connectors.map((c) => c.legId).filter((x): x is string => !!x)
}

function legIdFor(def: PartDef, connectorId: string) {
  return def.connectors.find((c) => c.id === connectorId)?.legId ?? `${connectorId}leg`
}

/** The darker edge under a wire: Fritzing's own for its named colours, a darker shade otherwise. */
function wireShadow(color: string) {
  const named = namedColor(color)
  return named && named.hex === color.toLowerCase() ? named.shadow : shade(color, 0.6)
}

export function shade(hex: string, f: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex)
  if (!m) return hex
  const n = parseInt(m[1], 16)
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.round(v * f))
  return `rgb(${c.join(',')})`
}
