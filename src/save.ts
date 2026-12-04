// Writes a sketch back to a .fzz that Fritzing can open.
//
// We start from a copy of the XML we read and only touch what Wirebench edits: breadboard
// geometry, breadboard connections, wire colour, and added or removed instances. Schematic and
// PCB views, traces, properties and bundled files are carried over unchanged.
import JSZip from 'jszip'
import type { Item, Link, PartItem, Sketch, WireItem } from './sketch'
import { child, NORMAL_WIRE_FLAG } from './sketch'
import type { Scene } from './scene'
import { userPartFiles } from './userparts'
import { libraryPartFiles } from './library'

const fmt = (n: number) => String(Math.round(n * 10000) / 10000)

export async function saveSketch(sketch: Sketch, scene: Scene): Promise<Blob> {
  const zip = new JSZip()
  const base = sketch.name.replace(/\.fzz?$/i, '') || 'Untitled'
  zip.file(`${base}.fz`, serializeSketch(sketch, scene))
  for (const [path, file] of sketch.bundled) zip.file(path, await file.async('uint8array'))
  // Custom parts from "My parts" travel inside the .fzz, as Fritzing stores them.
  const used = new Set(sketch.items.filter((i) => i.kind === 'part').map((i) => (i as PartItem).moduleIdRef))
  // So do parts from the Adafruit, SparkFun and Seeed libraries, which Fritzing doesn't ship.
  for (const id of used) {
    const info = scene.sketch?.defs.get(id)?.info
    if (!info) continue
    const files = info.bin === 'mine' ? await userPartFiles(id) : info.fzpz ? await libraryPartFiles(info) : []
    for (const [name, data] of files) if (!zip.file(name)) zip.file(name, data)
  }
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE', mimeType: 'application/octet-stream' })
}

export function serializeSketch(sketch: Sketch, scene: Scene): string {
  const doc = sketch.xml.cloneNode(true) as XMLDocument
  const root = doc.documentElement
  let instances = child(root, 'instances')
  if (!instances) {
    instances = doc.createElement('instances')
    root.append(instances)
  }
  // Match items to their <instance> in the copy by position, not modelIndex:
  // some real files contain duplicate modelIndexes.
  const origInsts = Array.from(sketch.xml.querySelectorAll('module > instances > instance'))
  const copyInsts = Array.from(doc.querySelectorAll('module > instances > instance'))
  const copyOf = new Map<Element, Element>(origInsts.map((el, i) => [el, copyInsts[i]]))
  const elByMi = new Map<number, Element>()
  for (const inst of copyInsts) {
    const mi = Number(inst.getAttribute('modelIndex'))
    if (!elByMi.has(mi)) elByMi.set(mi, inst)
  }

  // Removed items, and every reference to them.
  const live = new Set(sketch.items.map((i) => i.el).filter(Boolean))
  for (const orig of origInsts) {
    const mi = Number(orig.getAttribute('modelIndex'))
    if (!sketch.removed.has(mi) || live.has(orig)) continue
    copyOf.get(orig)?.remove()
    elByMi.delete(mi)
    for (const c of Array.from(doc.querySelectorAll(`connect[modelIndex="${mi}"]`))) c.remove()
  }

  const byMi = new Map<number, Item>(sketch.items.map((i) => [i.mi, i]))
  const layerOf = (mi: number): string => {
    const it = byMi.get(mi)
    if (it?.kind === 'wire') return 'breadboardWire'
    if (it?.kind === 'part') {
      const def = scene.def(it)
      if (def?.viewLayers.breadboardView) return def.viewLayers.breadboardView
    }
    return elByMi.get(mi)?.querySelector('views > breadboardView')?.getAttribute('layer') ?? 'breadboard'
  }

  for (const item of sketch.items) {
    if (!scene.editable(item)) continue
    let inst = item.el ? copyOf.get(item.el) : undefined
    if (!inst) {
      inst = newInstance(doc, item, scene)
      instances.append(inst)
      elByMi.set(item.mi, inst)
    }
    const views = child(inst, 'views')!
    const bb = child(views, 'breadboardView')!
    const geo = child(bb, 'geometry')!
    geo.setAttribute('x', fmt(item.pos.x))
    geo.setAttribute('y', fmt(item.pos.y))
    geo.setAttribute('z', String(item.z))
    setTitle(doc, inst, item.title)

    if (item.kind === 'part') {
      const def = scene.def(item)!
      if (inst.getAttribute('moduleIdRef') !== item.moduleIdRef) {
        // Swapped for another part: new module, and the layers it uses in each view.
        inst.setAttribute('moduleIdRef', item.moduleIdRef)
        inst.setAttribute('path', def.file)
        for (const [view, layer] of Object.entries(def.viewLayers)) child(views, view)?.setAttribute('layer', layer)
      }
      writeProps(doc, inst, item)
      if (item.locked) bb.setAttribute('locked', 'true')
      else bb.removeAttribute('locked')
      let t = child(geo, 'transform')
      if (item.transform && !isIdentity(item.transform)) {
        if (!t) {
          t = doc.createElement('transform')
          geo.append(t)
        }
        const [a, b, c, d, e, f] = item.transform
        for (const [k, v] of [['m11', a], ['m12', b], ['m13', 0], ['m21', c], ['m22', d], ['m23', 0], ['m31', e], ['m32', f], ['m33', 1]] as const) {
          t.setAttribute(k, fmt(v))
        }
      } else t?.remove()
      writeConnectors(doc, bb, layerOf(item.mi), partConnectorIds(item, scene), item, layerOf)
    } else if (item.kind === 'note') {
      geo.setAttribute('width', fmt(item.width))
      geo.setAttribute('height', fmt(item.height))
      if (item.textEdited) {
        let t = child(inst, 'text')
        if (!t) {
          t = doc.createElement('text')
          child(inst, 'title')!.after(t)
        }
        t.textContent = noteHtml(item.text)
      }
    } else if (item.kind === 'wire') {
      writeWire(doc, bb, geo, item)
      writeConnectors(doc, bb, 'breadboardWire', ['connector0', 'connector1'], item, layerOf)
    }
  }

  const text = new XMLSerializer().serializeToString(doc)
  return text.startsWith('<?xml') ? text : `<?xml version="1.0" encoding="UTF-8"?>\n${text}`
}

/** Instance properties go just before <title>, as Fritzing writes them. */
function writeProps(doc: XMLDocument, inst: Element, item: PartItem) {
  for (const p of Array.from(inst.children).filter((c) => c.tagName === 'property')) p.remove()
  const title = child(inst, 'title')
  for (const { name, value } of item.props.values()) {
    const p = doc.createElement('property')
    p.setAttribute('name', name)
    p.setAttribute('value', value)
    if (title) title.before(p)
    else inst.append(p)
  }
}

/** Note text as the Qt rich text Fritzing stores: one paragraph per line. */
function noteHtml(text: string): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const paras = text.split('\n').map((line) =>
    line
      ? `<p style="margin-top:0px; margin-bottom:0px; margin-left:0px; margin-right:0px; -qt-block-indent:0; text-indent:0px;">${esc(line)}</p>`
      : '<p style="-qt-paragraph-type:empty; margin-top:0px; margin-bottom:0px; margin-left:0px; margin-right:0px; -qt-block-indent:0; text-indent:0px;"><br /></p>',
  )
  return (
    '<!DOCTYPE HTML PUBLIC "-//W3C//DTD HTML 4.0//EN" "http://www.w3.org/TR/REC-html40/strict.dtd">\n' +
    '<html><head><meta name="qrichtext" content="1" /><style type="text/css">\np, li { white-space: pre-wrap; }\n</style></head>' +
    `<body style=" font-family:'Droid Sans'; font-size:9pt; font-weight:400; font-style:normal;">\n${paras.join('\n')}</body></html>`
  )
}

function isIdentity(t: number[]) {
  return t[0] === 1 && t[1] === 0 && t[2] === 0 && t[3] === 1 && t[4] === 0 && t[5] === 0
}

function setTitle(doc: XMLDocument, inst: Element, title: string) {
  let t = child(inst, 'title')
  if (!t) {
    t = doc.createElement('title')
    inst.prepend(t)
  }
  t.textContent = title
}

function partConnectorIds(item: PartItem, scene: Scene): string[] {
  const def = scene.def(item)
  const ids = new Set<string>(item.links.keys())
  for (const l of item.legs) ids.add(l.connectorId)
  if (!def) return [...ids]
  // The .fzp order first (tidy diffs), then anything the file had that the .fzp doesn't.
  const ordered = def.connectors.map((c) => c.id).filter((id) => ids.has(id))
  return [...ordered, ...[...ids].filter((id) => !ordered.includes(id))]
}

function writeWire(doc: XMLDocument, bb: Element, geo: Element, w: WireItem) {
  geo.setAttribute('x1', fmt(w.p1.x))
  geo.setAttribute('y1', fmt(w.p1.y))
  geo.setAttribute('x2', fmt(w.p2.x))
  geo.setAttribute('y2', fmt(w.p2.y))
  if (!geo.getAttribute('wireFlags')) geo.setAttribute('wireFlags', String(NORMAL_WIRE_FLAG))
  let extras = child(bb, 'wireExtras')
  if (!extras) {
    extras = doc.createElement('wireExtras')
    extras.setAttribute('mils', '22.2222')
    extras.setAttribute('opacity', '1')
    extras.setAttribute('banded', '0')
    geo.after(extras)
  }
  extras.setAttribute('color', w.color)
  let bez = child(extras, 'bezier')
  if (w.cp) {
    if (!bez) {
      bez = doc.createElement('bezier')
      extras.append(bez)
    }
    bez.replaceChildren()
    w.cp.forEach((p, i) => {
      const cp = doc.createElement(`cp${i}`)
      cp.setAttribute('x', fmt(p.x))
      cp.setAttribute('y', fmt(p.y))
      bez!.append(cp)
    })
  } else bez?.remove()
}

function writeConnectors(
  doc: XMLDocument,
  view: Element,
  ownLayer: string,
  ids: string[],
  item: PartItem | WireItem,
  layerOf: (mi: number) => string,
) {
  child(view, 'connectors')?.remove()
  const connectors = doc.createElement('connectors')
  for (const id of ids) {
    const links: Link[] = item.links.get(id) ?? []
    const leg = item.kind === 'part' ? item.legs.find((l) => l.connectorId === id) : undefined
    if (!links.length && !leg) continue
    const c = doc.createElement('connector')
    c.setAttribute('connectorId', id)
    c.setAttribute('layer', ownLayer)
    const g = doc.createElement('geometry')
    g.setAttribute('x', fmt(leg?.origin.x ?? 0))
    g.setAttribute('y', fmt(leg?.origin.y ?? 0))
    c.append(g)
    if (leg) {
      const legEl = doc.createElement('leg')
      for (const p of leg.points) {
        const pt = doc.createElement('point')
        pt.setAttribute('x', fmt(p.x))
        pt.setAttribute('y', fmt(p.y))
        legEl.append(pt, doc.createElement('bezier'))
      }
      c.append(legEl)
    }
    const connects = doc.createElement('connects')
    for (const l of links) {
      const x = doc.createElement('connect')
      x.setAttribute('connectorId', l.cid)
      x.setAttribute('modelIndex', String(l.mi))
      x.setAttribute('layer', layerOf(l.mi))
      connects.append(x)
    }
    c.append(connects)
    connectors.append(c)
  }
  if (connectors.childElementCount) view.append(connectors)
}

function newInstance(doc: XMLDocument, item: Item, scene: Scene): Element {
  const inst = doc.createElement('instance')
  const views = doc.createElement('views')
  const view = (name: string, layer: string) => {
    const v = doc.createElement(name)
    v.setAttribute('layer', layer)
    const g = doc.createElement('geometry')
    g.setAttribute('z', String(item.z))
    g.setAttribute('x', fmt(item.pos.x))
    g.setAttribute('y', fmt(item.pos.y))
    v.append(g)
    views.append(v)
    return v
  }

  if (item.kind === 'note') {
    inst.setAttribute('moduleIdRef', 'NoteModuleID')
    inst.setAttribute('modelIndex', String(item.mi))
    inst.setAttribute('path', ':/resources/parts/core/note.fzp')
    view('breadboardView', 'breadboardNote')
  } else if (item.kind === 'wire') {
    inst.setAttribute('moduleIdRef', 'WireModuleID')
    inst.setAttribute('modelIndex', String(item.mi))
    inst.setAttribute('path', ':/resources/parts/core/wire.fzp')
    const v = view('breadboardView', 'breadboardWire')
    child(v, 'geometry')!.setAttribute('wireFlags', String(NORMAL_WIRE_FLAG))
  } else if (item.kind === 'part') {
    const def = scene.def(item)!
    inst.setAttribute('moduleIdRef', def.moduleId)
    inst.setAttribute('modelIndex', String(item.mi))
    inst.setAttribute('path', def.file)
    view('breadboardView', def.viewLayers.breadboardView ?? 'breadboard')
    // Fritzing places the part in its other views too; it will tidy positions there.
    if (def.viewLayers.schematicView) view('schematicView', def.viewLayers.schematicView)
    if (def.viewLayers.pcbView) view('pcbView', def.viewLayers.pcbView)
  }
  const title = doc.createElement('title')
  title.textContent = item.title
  inst.prepend(title)
  inst.append(views)
  return inst
}
