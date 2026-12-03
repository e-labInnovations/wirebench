// Draws a sketch's breadboard view as SVG.
import type { NoteItem, PartItem, Sketch, WireItem } from './sketch'
import { resolvePart, type PartInfo } from './library'
import { preparePartSvg, svgEl } from './partsvg'

export interface Skipped {
  moduleId: string
  title: string
  reason: string
}

export interface RenderResult {
  parts: number
  wires: number
  notes: number
  skipped: Skipped[]
  /** Library info for each drawn part, by item index. */
  info: Map<number, PartInfo>
}

export async function renderBreadboard(sketch: Sketch, layer: SVGGElement): Promise<RenderResult> {
  const result: RenderResult = { parts: 0, wires: 0, notes: 0, skipped: [], info: new Map() }

  // Resolve every part up front (in parallel), then draw in z order.
  const drawn = await Promise.all(
    sketch.items.map(async (item, i): Promise<SVGElement | null> => {
      if (item.kind === 'wire') return drawWire(item)
      if (item.kind === 'note') return drawNote(item)
      try {
        const { el, info } = await drawPart(item, sketch, `p${i}-`)
        result.info.set(i, info)
        return el
      } catch (e) {
        result.skipped.push({ moduleId: item.moduleIdRef, title: item.title, reason: (e as Error).message })
        return null
      }
    }),
  )

  layer.replaceChildren()
  sketch.items.forEach((item, i) => {
    const el = drawn[i]
    if (!el) return
    el.dataset.index = String(i)
    layer.append(el)
    result[item.kind === 'part' ? 'parts' : item.kind === 'wire' ? 'wires' : 'notes']++
  })
  return result
}

async function drawPart(item: PartItem, sketch: Sketch, prefix: string) {
  const part = await resolvePart(item.moduleIdRef, sketch)
  if (!part) throw new Error('No breadboard image. Generated parts like pin headers are not supported yet.')

  const { el, legStyles } = preparePartSvg(part.svg, prefix, part.info.legIds)
  const t = item.transform
  const g = svgEl('g', {
    class: 'item part',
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
  return { el: g, info: part.info }
}

function drawWire(w: WireItem): SVGElement {
  const { pos, p1, p2, cp } = w
  const d = cp
    ? `M${p1.x},${p1.y} C${cp[0].x},${cp[0].y} ${cp[1].x},${cp[1].y} ${p2.x},${p2.y}`
    : `M${p1.x},${p1.y} L${p2.x},${p2.y}`
  const g = svgEl('g', { class: 'item wire', transform: `translate(${pos.x} ${pos.y})` })
  // Fritzing draws a darker edge under the wire colour.
  g.append(
    svgEl('path', { d, fill: 'none', stroke: shade(w.color, 0.6), 'stroke-width': w.width + 1.5, 'stroke-linecap': 'round' }),
    svgEl('path', { d, fill: 'none', stroke: w.color, 'stroke-width': w.width, 'stroke-linecap': 'round' }),
  )
  return g
}

function drawNote(n: NoteItem): SVGElement {
  const g = svgEl('g', { class: 'item note', transform: `translate(${n.pos.x} ${n.pos.y})` })
  g.append(svgEl('rect', { width: n.width, height: n.height, rx: 2, class: 'note-paper' }))
  const fo = svgEl('foreignObject', { x: 6, y: 6, width: n.width - 12, height: n.height - 12 })
  const div = document.createElement('div')
  div.className = 'note-text'
  div.textContent = n.text
  fo.append(div)
  g.append(fo)
  return g
}

export function shade(hex: string, f: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex)
  if (!m) return hex
  const n = parseInt(m[1], 16)
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.round(v * f))
  return `rgb(${c.join(',')})`
}
