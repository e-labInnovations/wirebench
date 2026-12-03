// Reads a Fritzing sketch (.fzz zip or bare .fz XML) into a plain model.
// Only the breadboard view is modelled for now.
import JSZip from 'jszip'

export type Matrix = [number, number, number, number, number, number]
export interface Point { x: number; y: number }

export interface Leg {
  connectorId: string
  /** Where the leg starts, in the part's local coordinates. */
  origin: Point
  /** Leg points relative to origin. The first is normally (0,0). */
  points: Point[]
}

export interface PartItem {
  kind: 'part'
  moduleIdRef: string
  title: string
  z: number
  pos: Point
  transform?: Matrix
  legs: Leg[]
}

export interface WireItem {
  kind: 'wire'
  title: string
  z: number
  pos: Point
  p1: Point
  p2: Point
  /** Bezier control points, when the wire is curved. */
  cp?: [Point, Point]
  color: string
  /** Wire width in px (Fritzing stores mils). */
  width: number
}

export interface NoteItem {
  kind: 'note'
  title: string
  z: number
  pos: Point
  width: number
  height: number
  text: string
}

export type Item = PartItem | WireItem | NoteItem

export interface Sketch {
  name: string
  fritzingVersion: string
  items: Item[]
  /** Files bundled in the .fzz besides the sketch (custom parts, code). */
  bundled: Map<string, JSZip.JSZipObject>
}

// ViewGeometry::WireFlag values from fritzing-app.
const PCB_TRACE = 4
const RATSNEST = 16
const SCHEMATIC_TRACE = 128
const NOT_BREADBOARD = PCB_TRACE | RATSNEST | SCHEMATIC_TRACE

const num = (el: Element | null | undefined, attr: string, fallback = 0) => {
  const v = el?.getAttribute(attr)
  return v == null || v === '' ? fallback : Number(v)
}

const child = (el: Element | null | undefined, tag: string) =>
  el ? (Array.from(el.children).find((c) => c.tagName === tag) ?? null) : null

const children = (el: Element | null | undefined, tag: string) =>
  el ? Array.from(el.children).filter((c) => c.tagName === tag) : []

export async function loadSketchFile(file: Blob, name: string): Promise<Sketch> {
  const bytes = await file.arrayBuffer()
  // .fz files are plain XML; .fzz files are zips.
  const head = new Uint8Array(bytes, 0, Math.min(4, bytes.byteLength))
  const isZip = head[0] === 0x50 && head[1] === 0x4b
  if (!isZip) return parseSketch(new TextDecoder().decode(bytes), name, new Map())

  const zip = await JSZip.loadAsync(bytes)
  const fzName = Object.keys(zip.files).find((n) => n.toLowerCase().endsWith('.fz'))
  if (!fzName) throw new Error('No .fz sketch inside this .fzz')
  const bundled = new Map<string, JSZip.JSZipObject>()
  zip.forEach((path, f) => {
    if (path !== fzName && !f.dir) bundled.set(path, f)
  })
  return parseSketch(await zip.file(fzName)!.async('string'), name, bundled)
}

export function parseSketch(xml: string, name: string, bundled: Sketch['bundled']): Sketch {
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  const err = doc.querySelector('parsererror')
  if (err) throw new Error(`Sketch XML is not valid: ${err.textContent?.slice(0, 200)}`)
  const root = doc.documentElement

  const items: Item[] = []
  for (const inst of children(child(root, 'instances'), 'instance')) {
    const bb = child(child(inst, 'views'), 'breadboardView')
    const geo = child(bb, 'geometry')
    if (!bb || !geo) continue // not on the breadboard view

    const moduleIdRef = inst.getAttribute('moduleIdRef') ?? ''
    const title = child(inst, 'title')?.textContent ?? ''
    const z = num(geo, 'z')
    const pos = { x: num(geo, 'x'), y: num(geo, 'y') }

    if (moduleIdRef === 'WireModuleID') {
      // Every wire carries geometry for every view; the flags say which view it belongs to.
      if (num(geo, 'wireFlags') & NOT_BREADBOARD) continue
      const extras = child(bb, 'wireExtras')
      const bez = child(extras, 'bezier')
      const cp0 = child(bez, 'cp0')
      const cp1 = child(bez, 'cp1')
      items.push({
        kind: 'wire',
        title,
        z,
        pos,
        p1: { x: num(geo, 'x1'), y: num(geo, 'y1') },
        p2: { x: num(geo, 'x2'), y: num(geo, 'y2') },
        cp: cp0 && cp1 ? [{ x: num(cp0, 'x'), y: num(cp0, 'y') }, { x: num(cp1, 'x'), y: num(cp1, 'y') }] : undefined,
        color: extras?.getAttribute('color') ?? '#418dd9',
        width: (num(extras, 'mils', 22.2222) / 1000) * 90,
      })
      continue
    }

    if (moduleIdRef === 'NoteModuleID') {
      // Note text is Qt rich-text HTML. Keep only its plain text.
      const html = child(inst, 'text')?.textContent ?? ''
      const text = new DOMParser().parseFromString(html, 'text/html').body.textContent?.trim() ?? ''
      items.push({ kind: 'note', title, z, pos, width: num(geo, 'width', 200), height: num(geo, 'height', 100), text })
      continue
    }

    const t = child(geo, 'transform')
    const transform: Matrix | undefined = t
      ? [num(t, 'm11', 1), num(t, 'm12'), num(t, 'm21'), num(t, 'm22', 1), num(t, 'm31'), num(t, 'm32')]
      : undefined

    const legs: Leg[] = []
    for (const c of children(child(bb, 'connectors'), 'connector')) {
      const leg = child(c, 'leg')
      if (!leg) continue
      const g = child(c, 'geometry')
      legs.push({
        connectorId: c.getAttribute('connectorId') ?? '',
        origin: { x: num(g, 'x'), y: num(g, 'y') },
        points: children(leg, 'point').map((p) => ({ x: num(p, 'x'), y: num(p, 'y') })),
      })
    }

    items.push({ kind: 'part', moduleIdRef, title, z, pos, transform, legs })
  }

  items.sort((a, b) => a.z - b.z)
  return { name, fritzingVersion: root.getAttribute('fritzingVersion') ?? '', items, bundled }
}
