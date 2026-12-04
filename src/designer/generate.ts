// Turns a PartSpec into a Fritzing part: breadboard, schematic, PCB and icon SVGs, the .fzp
// definition, and a .fzpz zip of them (plus the spec, so the part can be edited again).
import JSZip from 'jszip'
import { PITCH, rowStart, type PartSpec, type Side } from './spec'

/** Drawing units: 1/1000 in. */
const U = 1000
const f = (n: number) => String(Math.round(n * U * 100) / 100)
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export interface Pin {
  index: number
  name: string
  side: Side
  /** Centre, in inches from the board's top-left. */
  x: number
  y: number
}

export function pinsOf(s: PartSpec): Pin[] {
  const out: Pin[] = []
  for (const r of s.pins) {
    const horizontal = r.side === 'top' || r.side === 'bottom'
    const along = horizontal ? s.board.width : s.board.height
    const start = r.start ?? rowStart(r, along)
    const inset = r.inset ?? 0.05
    r.names.forEach((name, i) => {
      const t = start + i * PITCH
      const x = horizontal ? t : r.side === 'left' ? inset : s.board.width - inset
      const y = horizontal ? (r.side === 'top' ? inset : s.board.height - inset) : t
      out.push({ index: out.length, name, side: r.side, x, y })
    })
  }
  return out
}

/** Black or white, whichever reads better on this colour. */
function ink(hex: string) {
  const n = parseInt(hex.slice(1), 16)
  const l = 0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)
  return l > 150 ? '#1a1a1a' : '#ffffff'
}

function features(s: PartSpec): string {
  return (s.features ?? [])
    .map((ft) => {
      const fill = ft.fill ?? (ft.type === 'text' ? ink(s.board.color) : 'none')
      const stroke = 'stroke' in ft && ft.stroke ? ` stroke="${ft.stroke}" stroke-width="${f(0.01)}"` : ''
      if (ft.type === 'rect') return `<rect x="${f(ft.x)}" y="${f(ft.y)}" width="${f(ft.w)}" height="${f(ft.h)}" rx="${f(ft.rx ?? 0)}" fill="${fill}"${stroke}/>`
      if (ft.type === 'circle') return `<circle cx="${f(ft.x)}" cy="${f(ft.y)}" r="${f(ft.r)}" fill="${fill}"${stroke}/>`
      return `<text x="${f(ft.x)}" y="${f(ft.y)}" font-family="Arial, Helvetica, sans-serif" font-size="${f(ft.size ?? 0.08)}" fill="${fill}" text-anchor="${ft.anchor ?? 'start'}">${esc(ft.text)}</text>`
    })
    .join('\n')
}

export function breadboardSvg(s: PartSpec, group = 'breadboard'): string {
  const W = s.board.width
  const H = s.board.height
  const pins = pinsOf(s)
  const label = ink(s.board.color)
  const out: string[] = [
    `<rect width="${f(W)}" height="${f(H)}" rx="${f(s.board.corner ?? 0.04)}" fill="${s.board.color}"/>`,
    features(s),
  ]
  for (const p of pins) {
    const cx = p.x
    const cy = p.y
    if (s.pinType === 'male') {
      // A header pin seen from above: plastic collar and a gold pin.
      out.push(`<rect x="${f(cx - 0.045)}" y="${f(cy - 0.045)}" width="${f(0.09)}" height="${f(0.09)}" rx="${f(0.01)}" fill="#2b2b2b"/>`)
      out.push(`<rect x="${f(cx - 0.022)}" y="${f(cy - 0.022)}" width="${f(0.044)}" height="${f(0.044)}" fill="#c9a643"/>`)
    } else {
      out.push(`<rect x="${f(cx - 0.048)}" y="${f(cy - 0.048)}" width="${f(0.096)}" height="${f(0.096)}" fill="#2b2b2b"/>`)
      out.push(`<rect x="${f(cx - 0.02)}" y="${f(cy - 0.02)}" width="${f(0.04)}" height="${f(0.04)}" fill="#0d0d0d"/>`)
    }
    // Connector areas (where pins meet holes and wires).
    out.push(`<rect id="connector${p.index}pin" x="${f(cx - 0.03)}" y="${f(cy - 0.03)}" width="${f(0.06)}" height="${f(0.06)}" fill="none"/>`)
    out.push(`<rect id="connector${p.index}terminal" x="${f(cx - 0.005)}" y="${f(cy - 0.005)}" width="${f(0.01)}" height="${f(0.01)}" fill="none"/>`)
    if (s.showPinLabels !== false) {
      const size = 0.045
      const gap = 0.065
      let t = ''
      if (p.side === 'bottom') t = `<text x="0" y="0" transform="translate(${f(cx + size / 3)} ${f(cy - gap)}) rotate(-90)" text-anchor="start"`
      else if (p.side === 'top') t = `<text x="0" y="0" transform="translate(${f(cx + size / 3)} ${f(cy + gap)}) rotate(-90)" text-anchor="end"`
      else if (p.side === 'left') t = `<text x="${f(cx + gap)}" y="${f(cy + size / 3)}" text-anchor="start"`
      else t = `<text x="${f(cx - gap)}" y="${f(cy + size / 3)}" text-anchor="end"`
      out.push(`${t} font-family="Arial, Helvetica, sans-serif" font-size="${f(size)}" fill="${label}">${esc(p.name)}</text>`)
    }
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}in" height="${H}in" viewBox="0 0 ${f(W)} ${f(H)}">
<g id="${group}">
${out.join('\n')}
</g>
</svg>
`
}

/** A box with pins on the left (first half) and right (second half), on Fritzing's 0.1 in grid. */
export function schematicSvg(s: PartSpec): string {
  const pins = pinsOf(s)
  const leftN = Math.ceil(pins.length / 2)
  const left = pins.slice(0, leftN)
  const right = pins.slice(leftN)
  const longest = Math.max(4, ...pins.map((p) => p.name.length))
  const boxW = Math.max(0.6, Math.ceil((longest * 0.06 * 2 + 0.2) * 10) / 10)
  const rows = Math.max(left.length, right.length)
  const boxH = (rows + 1) * PITCH
  const lead = 0.2
  const W = boxW + 2 * lead
  const H = boxH + 0.2
  const top = 0.2
  const out: string[] = [
    `<rect x="${f(lead)}" y="${f(top)}" width="${f(boxW)}" height="${f(boxH)}" fill="#ffffff" stroke="#000000" stroke-width="${f(0.01)}"/>`,
    `<text x="${f(W / 2)}" y="${f(0.13)}" font-family="Arial, Helvetica, sans-serif" font-size="${f(0.07)}" text-anchor="middle" fill="#000000">${esc(s.title)}</text>`,
  ]
  const pin = (p: Pin, i: number, onLeft: boolean) => {
    const y = top + PITCH * (i + 1)
    const x0 = onLeft ? 0 : lead + boxW
    out.push(`<line x1="${f(x0)}" y1="${f(y)}" x2="${f(x0 + lead)}" y2="${f(y)}" stroke="#555555" stroke-width="${f(0.01)}"/>`)
    out.push(`<rect id="connector${p.index}pin" x="${f(x0)}" y="${f(y - 0.005)}" width="${f(lead)}" height="${f(0.01)}" fill="none"/>`)
    const tx = onLeft ? 0 : W - 0.01
    out.push(`<rect id="connector${p.index}terminal" x="${f(tx)}" y="${f(y - 0.005)}" width="${f(0.01)}" height="${f(0.01)}" fill="none"/>`)
    out.push(
      `<text x="${f(onLeft ? lead + 0.04 : lead + boxW - 0.04)}" y="${f(y + 0.02)}" font-family="Arial, Helvetica, sans-serif" font-size="${f(0.06)}" text-anchor="${onLeft ? 'start' : 'end'}" fill="#000000">${esc(p.name)}</text>`,
    )
    out.push(
      `<text x="${f(onLeft ? 0.02 : W - 0.02)}" y="${f(y - 0.015)}" font-family="Arial, Helvetica, sans-serif" font-size="${f(0.04)}" text-anchor="${onLeft ? 'start' : 'end'}" fill="#555555">${p.index + 1}</text>`,
    )
  }
  left.forEach((p, i) => pin(p, i, true))
  right.forEach((p, i) => pin(p, i, false))
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}in" height="${H}in" viewBox="0 0 ${f(W)} ${f(H)}">
<g id="schematic">
${out.join('\n')}
</g>
</svg>
`
}

/** Through-hole pads where the pins are, with the board outline on the silkscreen. */
export function pcbSvg(s: PartSpec): string {
  const W = s.board.width
  const H = s.board.height
  const pads = pinsOf(s)
    .map(
      (p) =>
        `<circle id="connector${p.index}pin" cx="${f(p.x)}" cy="${f(p.y)}" r="${f(0.0325)}" fill="none" stroke="#F7BD13" stroke-width="${f(0.02)}"/>`,
    )
    .join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}in" height="${H}in" viewBox="0 0 ${f(W)} ${f(H)}">
<g id="silkscreen">
<rect x="${f(0.005)}" y="${f(0.005)}" width="${f(W - 0.01)}" height="${f(H - 0.01)}" fill="none" stroke="#ffffff" stroke-width="${f(0.01)}"/>
</g>
<g id="copper1"><g id="copper0">
${pads}
</g></g>
</svg>
`
}

function hash(text: string) {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  return (h >>> 0).toString(16).padStart(8, '0')
}

export function moduleIdOf(s: PartSpec) {
  if (s.id) return s.id
  const slug = s.title.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || 'part'
  return `wirebench_${slug}_${hash(JSON.stringify(s))}`
}

export function fzp(s: PartSpec, id: string): string {
  const pins = pinsOf(s)
  const props = Object.entries({ family: s.family, ...s.properties, 'Pin Spacing': '0.1in (2.54mm)' })
    .map(([k, v]) => `    <property name="${esc(k)}">${esc(String(v))}</property>`)
    .join('\n')
  const connectors = pins
    .map(
      (p) => `    <connector id="connector${p.index}" name="${esc(p.name)}" type="${s.pinType}">
      <description>${esc(p.name)}</description>
      <views>
        <breadboardView><p layer="breadboard" svgId="connector${p.index}pin" terminalId="connector${p.index}terminal"/></breadboardView>
        <schematicView><p layer="schematic" svgId="connector${p.index}pin" terminalId="connector${p.index}terminal"/></schematicView>
        <pcbView><p layer="copper0" svgId="connector${p.index}pin"/><p layer="copper1" svgId="connector${p.index}pin"/></pcbView>
      </views>
    </connector>`,
    )
    .join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>
<module fritzingVersion="1.0.6" moduleId="${id}">
  <version>1</version>
  <author>Wirebench part designer</author>
  <title>${esc(s.title)}</title>
  <label>${esc(s.label || 'U')}</label>
  <date>${new Date().toISOString().slice(0, 10)}</date>
  <tags><tag>wirebench</tag></tags>
  <properties>
${props}
  </properties>
  <description>${esc(s.description ?? '')}</description>
  <views>
    <iconView><layers image="icon/${id}_icon.svg"><layer layerId="icon"/></layers></iconView>
    <breadboardView><layers image="breadboard/${id}_breadboard.svg"><layer layerId="breadboard"/></layers></breadboardView>
    <schematicView><layers image="schematic/${id}_schematic.svg"><layer layerId="schematic"/></layers></schematicView>
    <pcbView><layers image="pcb/${id}_pcb.svg"><layer layerId="copper0"/><layer layerId="silkscreen"/><layer layerId="copper1"/></layers></pcbView>
  </views>
  <connectors>
${connectors}
  </connectors>
</module>
`
}

/** The whole part as a .fzpz (Fritzing's part file), with the spec inside for editing later. */
export async function fzpzOf(s: PartSpec): Promise<{ blob: Blob; id: string; name: string }> {
  const id = moduleIdOf(s)
  s = { ...s, id }
  const zip = new JSZip()
  zip.file(`part.${id}.fzp`, fzp(s, id))
  zip.file(`svg.breadboard.${id}_breadboard.svg`, breadboardSvg(s))
  zip.file(`svg.schematic.${id}_schematic.svg`, schematicSvg(s))
  zip.file(`svg.pcb.${id}_pcb.svg`, pcbSvg(s))
  zip.file(`svg.icon.${id}_icon.svg`, breadboardSvg(s, 'icon'))
  zip.file('wirebench.json', JSON.stringify(s, null, 2))
  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' })
  const name = `${s.title.replace(/[^\w.-]+/g, '_')}.fzpz`
  return { blob, id, name }
}
