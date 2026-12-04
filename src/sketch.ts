// Reads a Fritzing sketch (.fzz zip or bare .fz XML) into an editable model.
//
// Only breadboard-view items are modelled. The original XML document is kept as is,
// so everything we don't edit (schematic and PCB views, traces, code, properties)
// is written back untouched when saving (see save.ts).
import JSZip from 'jszip'
import type { PartDef } from './library'

export type Matrix = [number, number, number, number, number, number]
export interface Point { x: number; y: number }

export interface Leg {
  connectorId: string
  /** Where the leg starts, in the part's local coordinates. */
  origin: Point
  /** Leg points relative to origin. The first is normally (0,0). */
  points: Point[]
}

/** A connection from one of an item's connectors to another item's connector. */
export interface Link { mi: number; cid: string }

interface Base {
  /** Fritzing's modelIndex: the item's id within the sketch. */
  mi: number
  title: string
  z: number
  pos: Point
  /** The <instance> element this item was read from; absent for new items. */
  el?: Element
}

export interface PartItem extends Base {
  kind: 'part'
  moduleIdRef: string
  transform?: Matrix
  legs: Leg[]
  /** Fritzing's "Lock Part": can't be moved. */
  locked?: boolean
  /** Instance properties (<property name value/>), by lower-case name. */
  props: Map<string, { name: string; value: string }>
  /** Breadboard-view connections, by own connector id. */
  links: Map<string, Link[]>
}

export interface WireItem extends Base {
  kind: 'wire'
  p1: Point
  p2: Point
  /** Bezier control points, when the wire is curved. */
  cp?: [Point, Point]
  color: string
  /** Wire width in px (Fritzing stores mils). */
  width: number
  links: Map<string, Link[]>
}

export interface NoteItem extends Base {
  kind: 'note'
  width: number
  height: number
  text: string
  /** The text was edited here, so it must be written back (as Qt rich text). */
  textEdited?: boolean
}

export type Item = PartItem | WireItem | NoteItem

export interface Sketch {
  name: string
  fritzingVersion: string
  items: Item[]
  /** The sketch XML as read. Never mutated; save.ts works on a copy. */
  xml: XMLDocument
  /** Files bundled in the .fzz besides the sketch (custom parts, code). */
  bundled: Map<string, JSZip.JSZipObject>
  /** Part definitions resolved for this sketch, by moduleId. */
  defs: Map<string, PartDef>
  /** modelIndexes of items read from the file and since deleted. */
  removed: Set<number>
}

// ViewGeometry::WireFlag values from fritzing-app.
const PCB_TRACE = 4
const RATSNEST = 16
const SCHEMATIC_TRACE = 128
const NOT_BREADBOARD = PCB_TRACE | RATSNEST | SCHEMATIC_TRACE
export const NORMAL_WIRE_FLAG = 64

export const num = (el: Element | null | undefined, attr: string, fallback = 0) => {
  const v = el?.getAttribute(attr)
  return v == null || v === '' ? fallback : Number(v)
}

export const child = (el: Element | null | undefined, tag: string) =>
  el ? (Array.from(el.children).find((c) => c.tagName === tag) ?? null) : null

export const children = (el: Element | null | undefined, tag: string) =>
  el ? Array.from(el.children).filter((c) => c.tagName === tag) : []

export async function loadSketchFile(file: Blob, name: string): Promise<Sketch> {
  const bytes = await file.arrayBuffer()
  // .fz files are plain XML; .fzz files are zips.
  const head = new Uint8Array(bytes, 0, Math.min(4, bytes.byteLength))
  const isZip = head[0] === 0x50 && head[1] === 0x4b
  if (!isZip) return parseSketch(new TextDecoder().decode(bytes), name, new Map())

  const zip = await JSZip.loadAsync(bytes)
  const fzName = Object.keys(zip.files).find((n) => n.toLowerCase().endsWith('.fz'))
  if (!fzName) throw new Error('There is no .fz sketch inside this .fzz file.')
  const bundled = new Map<string, JSZip.JSZipObject>()
  zip.forEach((path, f) => {
    if (path !== fzName && !f.dir) bundled.set(path, f)
  })
  return parseSketch(await zip.file(fzName)!.async('string'), name, bundled)
}

const EMPTY_SKETCH = `<?xml version="1.0" encoding="UTF-8"?>
<module fritzingVersion="1.0.6">
    <views>
        <view name="breadboardView" backgroundColor="#ffffff" gridSize="0.1in" showGrid="1" alignToGrid="1" viewFromBelow="0"/>
        <view name="schematicView" backgroundColor="#ffffff" gridSize="0.3in" showGrid="1" alignToGrid="1" viewFromBelow="0"/>
        <view name="pcbView" backgroundColor="#333333" gridSize="0.05in" showGrid="1" alignToGrid="1" viewFromBelow="0"/>
    </views>
    <instances/>
</module>
`

export function emptySketch(name = 'Untitled.fzz'): Sketch {
  return parseSketch(EMPTY_SKETCH, name, new Map())
}

function readLinks(view: Element | null): Map<string, Link[]> {
  const links = new Map<string, Link[]>()
  for (const c of children(child(view, 'connectors'), 'connector')) {
    const list = children(child(c, 'connects'), 'connect').map((x) => ({
      mi: num(x, 'modelIndex'),
      cid: x.getAttribute('connectorId') ?? '',
    }))
    if (list.length) links.set(c.getAttribute('connectorId') ?? '', list)
  }
  return links
}

export function parseSketch(text: string, name: string, bundled: Sketch['bundled']): Sketch {
  const xml = new DOMParser().parseFromString(text, 'application/xml')
  const err = xml.querySelector('parsererror')
  if (err) throw new Error(`The sketch XML is damaged: ${err.textContent?.slice(0, 160)}`)
  const root = xml.documentElement

  const items: Item[] = []
  for (const inst of children(child(root, 'instances'), 'instance')) {
    const bb = child(child(inst, 'views'), 'breadboardView')
    const geo = child(bb, 'geometry')
    if (!bb || !geo) continue // not on the breadboard view

    const moduleIdRef = inst.getAttribute('moduleIdRef') ?? ''
    const base = {
      mi: num(inst, 'modelIndex'),
      title: child(inst, 'title')?.textContent ?? '',
      z: num(geo, 'z'),
      pos: { x: num(geo, 'x'), y: num(geo, 'y') },
      el: inst,
    }

    if (moduleIdRef === 'WireModuleID') {
      // Every wire carries geometry for every view; the flags say which view it belongs to.
      if (num(geo, 'wireFlags') & NOT_BREADBOARD) continue
      const extras = child(bb, 'wireExtras')
      const bez = child(extras, 'bezier')
      const cp0 = child(bez, 'cp0')
      const cp1 = child(bez, 'cp1')
      items.push({
        kind: 'wire',
        ...base,
        p1: { x: num(geo, 'x1'), y: num(geo, 'y1') },
        p2: { x: num(geo, 'x2'), y: num(geo, 'y2') },
        cp: cp0 && cp1 ? [{ x: num(cp0, 'x'), y: num(cp0, 'y') }, { x: num(cp1, 'x'), y: num(cp1, 'y') }] : undefined,
        color: extras?.getAttribute('color') ?? '#418dd9',
        width: (num(extras, 'mils', 22.2222) / 1000) * 90,
        links: readLinks(bb),
      })
      continue
    }

    if (moduleIdRef === 'NoteModuleID') {
      // Note text is Qt rich-text HTML. Keep only its plain text.
      const html = child(inst, 'text')?.textContent ?? ''
      const body = new DOMParser().parseFromString(html, 'text/html').body
      // One line per paragraph, as Qt writes them.
      const paras = Array.from(body.querySelectorAll('p'))
      const text = (paras.length ? paras.map((p) => p.textContent ?? '').join('\n') : (body.textContent ?? '')).trim()
      items.push({ kind: 'note', ...base, width: num(geo, 'width', 200), height: num(geo, 'height', 100), text })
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

    const props = new Map<string, { name: string; value: string }>()
    for (const pr of children(inst, 'property')) {
      const name = pr.getAttribute('name')
      if (name) props.set(name.toLowerCase(), { name, value: pr.getAttribute('value') ?? '' })
    }
    items.push({
      kind: 'part', ...base, moduleIdRef, transform, legs, props,
      links: readLinks(bb), locked: bb.getAttribute('locked') === 'true',
    })
  }

  items.sort((a, b) => a.z - b.z)
  return { name, fritzingVersion: root.getAttribute('fritzingVersion') ?? '', items, xml, bundled, defs: new Map(), removed: new Set() }
}

/** Every modelIndex in the file, including items we don't model (schematic traces etc.). */
export function allModelIndexes(s: Sketch): number[] {
  return Array.from(s.xml.querySelectorAll('instances > instance')).map((i) => num(i, 'modelIndex'))
}
