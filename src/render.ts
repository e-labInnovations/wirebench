// Draws a sketch's breadboard view as SVG.
import type { Item, NoteItem, PartItem, Sketch, WireItem } from './sketch'
import { resolvePart } from './library'
import { preparePartSvg, svgEl } from './partsvg'

export interface RenderReport {
  parts: number
  wires: number
  notes: number
  /** moduleId -> reason, for parts that could not be drawn. */
  skipped: Map<string, { reason: string; count: number }>
}

export async function renderBreadboard(sketch: Sketch, layer: SVGGElement): Promise<RenderReport> {
  layer.replaceChildren()
  const report: RenderReport = { parts: 0, wires: 0, notes: 0, skipped: new Map() }
  const skip = (id: string, reason: string) => {
    const s = report.skipped.get(id)
    if (s) s.count++
    else report.skipped.set(id, { reason, count: 1 })
  }

  // Resolve every part up front (in parallel), then draw in z order.
  const drawn = await Promise.all(
    sketch.items.map(async (item, i): Promise<SVGElement | null> => {
      if (item.kind === 'wire') return drawWire(item)
      if (item.kind === 'note') return drawNote(item)
      return drawPart(item, sketch, `p${i}-`).catch((e: Error) => {
        skip(item.moduleIdRef, e.message)
        return null
      })
    }),
  )

  sketch.items.forEach((item: Item, i) => {
    const el = drawn[i]
    if (!el) return
    el.dataset.title = item.title
    layer.append(el)
    if (item.kind === 'part') report.parts++
    else if (item.kind === 'wire') report.wires++
    else report.notes++
  })
  return report
}

async function drawPart(item: PartItem, sketch: Sketch, prefix: string): Promise<SVGElement> {
  const part = await resolvePart(item.moduleIdRef, sketch)
  if (!part) throw new Error('no breadboard SVG (generated or missing part)')

  const { el, legStyles } = preparePartSvg(part.svg, prefix, part.info.legIds)
  const t = item.transform
  const g = svgEl('g', {
    class: 'part',
    transform: `translate(${item.pos.x} ${item.pos.y})${t ? ` matrix(${t.join(' ')})` : ''}`,
  })
  g.append(el)

  // Bendable legs, drawn on top like Fritzing does.
  for (const leg of item.legs) {
    if (leg.points.length < 2) continue
    const style = legStyles.get(`${leg.connectorId}leg`) ?? legStyles.values().next().value
    const pts = leg.points.map((p) => `${leg.origin.x + p.x},${leg.origin.y + p.y}`).join(' ')
    g.append(
      svgEl('polyline', {
        points: pts,
        fill: 'none',
        stroke: style?.stroke ?? '#8c8c8c',
        'stroke-width': style?.width ?? 2.7,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
      }),
    )
  }
  return g
}

function drawWire(w: WireItem): SVGElement {
  const { pos, p1, p2, cp } = w
  const d = cp
    ? `M${p1.x},${p1.y} C${cp[0].x},${cp[0].y} ${cp[1].x},${cp[1].y} ${p2.x},${p2.y}`
    : `M${p1.x},${p1.y} L${p2.x},${p2.y}`
  const g = svgEl('g', { class: 'wire', transform: `translate(${pos.x} ${pos.y})` })
  // Fritzing draws a darker edge under the wire colour.
  g.append(
    svgEl('path', { d, fill: 'none', stroke: shade(w.color, 0.6), 'stroke-width': w.width + 1.5, 'stroke-linecap': 'round' }),
    svgEl('path', { d, fill: 'none', stroke: w.color, 'stroke-width': w.width, 'stroke-linecap': 'round' }),
  )
  return g
}

function drawNote(n: NoteItem): SVGElement {
  const g = svgEl('g', { class: 'note', transform: `translate(${n.pos.x} ${n.pos.y})` })
  g.append(svgEl('rect', { width: n.width, height: n.height, fill: '#fffbcc', stroke: '#d6cf8c' }))
  const fo = svgEl('foreignObject', { x: 4, y: 4, width: n.width - 8, height: n.height - 8 })
  const div = document.createElement('div')
  div.className = 'note-text'
  div.textContent = n.text
  fo.append(div)
  g.append(fo)
  return g
}

function shade(hex: string, f: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex)
  if (!m) return hex
  const n = parseInt(m[1], 16)
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.round(v * f))
  return `rgb(${c.join(',')})`
}
