// Parts Fritzing generates in code instead of shipping as files: pin headers, DIP chips,
// perfboard and stripboard. The module id says what to build (generic_female_pin_header_6_100mil,
// generic_ic_dip_16_300mil, 15.20Stripboard2ModuleID); Fritzing rebuilds its own drawing from
// it when the file is opened, so we only need matching connector ids and positions.
//
// The drawings here are our own. Sizes and pin positions follow Fritzing's so that a part
// sits on the same holes in both programs.
import type { ConnectorDef, PartDef, PartInfo } from './library'

type Header = { kind: 'header'; form: 'male' | 'female' | 'rounded_female'; pins: number }
type Dip = { kind: 'dip'; pins: number; mil: number }
type Board = { kind: 'board'; strip: boolean; cols: number; rows: number; suffix: string }
type Spec = Header | Dip | Board

export function parseGenerated(moduleId: string): Spec | null {
  let m = /^generic_(male|female|rounded_female)_pin_header_(\d+)_100mil$/.exec(moduleId)
  if (m && +m[2] >= 1 && +m[2] <= 64) return { kind: 'header', form: m[1] as Header['form'], pins: +m[2] }
  m = /^generic_ic_dip_(\d+)_(\d+)mil$/.exec(moduleId)
  if (m && +m[1] >= 4 && +m[1] <= 64 && +m[1] % 2 === 0) return { kind: 'dip', pins: +m[1], mil: +m[2] }
  m = /^(\d+)\.(\d+)(PerfboardModuleID|Stripboard2ModuleID|StripboardModuleID)$/.exec(moduleId)
  if (m && +m[1] >= 1 && +m[2] >= 1 && +m[1] <= 200 && +m[2] <= 200) {
    return { kind: 'board', strip: m[3] !== 'PerfboardModuleID', cols: +m[1], rows: +m[2], suffix: m[3] }
  }
  return null
}

export const headerId = (form: Header['form'], pins: number) => `generic_${form}_pin_header_${pins}_100mil`
export const dipId = (pins: number, mil: number) => `generic_ic_dip_${pins}_${mil}mil`
export const boardId = (strip: boolean, cols: number, rows: number) =>
  `${cols}.${rows}${strip ? 'Stripboard2ModuleID' : 'PerfboardModuleID'}`

const FORM_LABEL: Record<Header['form'], string> = { male: 'Male', female: 'Female', rounded_female: 'Female (rounded)' }

// ---------- drawings ----------

function headerSvg(h: Header): { svg: string; connectors: ConnectorDef[] } {
  // 1 unit = 1/10000 in; one pin per 0.1 in cell, as Fritzing lays them out.
  const W = 1000 * h.pins
  const cells: string[] = []
  const connectors: ConnectorDef[] = []
  for (let i = 0; i < h.pins; i++) {
    const x = i * 1000
    if (h.form === 'male') {
      cells.push(
        `<path fill="#3b3b3b" d="M${x + 210} 0h580l210 210v580l-210 210h-580l-210-210v-580z"/>`,
        `<rect x="${x + 330}" y="330" width="340" height="340" rx="40" fill="#b9ad7e"/>`,
        `<rect x="${x + 410}" y="410" width="180" height="180" fill="#8c8663"/>`,
      )
    } else {
      const r = h.form === 'rounded_female' ? 'rx="190"' : ''
      cells.push(
        `<rect x="${x + 160}" y="160" width="680" height="680" ${r} fill="#2b2b2b"/>`,
        `<rect x="${x + 307}" y="307" width="386" height="386" ${r} fill="#0f0f0f"/>`,
      )
    }
    // Connector areas at Fritzing's positions.
    cells.push(
      `<rect id="connector${i}pin" x="${x + 306.727}" y="306.727" width="386.544" height="386.544" fill="none"/>`,
      `<rect id="connector${i}terminal" x="${x + 349.77}" y="343.131" width="299.763" height="313.414" fill="none"/>`,
    )
    connectors.push({ id: `connector${i}`, name: `Pin ${i + 1}`, type: h.form === 'male' ? 'male' : 'female', svgId: `connector${i}pin` })
  }
  const body = h.form === 'male' ? '' : `<rect width="${W}" height="1000" fill="#404040"/>`
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${h.pins / 10}in" height="0.1in" viewBox="0 0 ${W} 1000"><g id="breadboard">${body}${cells.join('')}</g></svg>`,
    connectors,
  }
}

function dipSvg(d: Dip): { svg: string; connectors: ConnectorDef[] } {
  // 1 unit = 0.01 in. Pins 0..n/2-1 along the bottom left to right, the rest back along the top.
  const half = d.pins / 2
  const W = 10 * half
  const s = d.mil / 10 // row spacing in units
  const H = s + 3
  const parts: string[] = [
    `<rect x="0" y="3" width="${W}" height="${s - 3}" fill="#2e2e2e"/>`,
    `<rect x="0" y="3" width="${W}" height="2.4" fill="#3d3d3d"/>`,
    `<rect x="0" y="${s - 2.4}" width="${W}" height="2.4" fill="#141414"/>`,
    `<path d="M0 ${H / 2 - 3}a3 3 0 0 1 0 6z" fill="#1a1a1a"/>`,
    `<circle cx="6.5" cy="${s - 6.5}" r="1.9" fill="#1f1f1f"/>`,
    `<text x="${Math.max(9, W / 2)}" y="${H / 2 + 2.6}" fill="#e6e6e6" font-family="Arial, sans-serif" font-size="7" text-anchor="middle">IC</text>`,
  ]
  const connectors: ConnectorDef[] = []
  for (let i = 0; i < half; i++) {
    const x = 3.5 + 10 * i
    const bottom = i
    const top = d.pins - 1 - i
    parts.push(
      `<rect id="connector${bottom}pin" x="${x}" y="${s - 1.34}" width="3" height="4.34" fill="#a3a3a3"/>`,
      `<rect id="connector${top}pin" x="${x}" y="0" width="3" height="4.34" fill="#a3a3a3"/>`,
    )
  }
  for (let i = 0; i < d.pins; i++) connectors.push({ id: `connector${i}`, name: `pin${i + 1}`, type: 'male', svgId: `connector${i}pin` })
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${W / 100}in" height="${H / 100}in" viewBox="0 0 ${W} ${H}"><g id="breadboard">${parts.join('')}</g></svg>`,
    connectors,
  }
}

function boardSvg(b: Board): { svg: string; connectors: ConnectorDef[] } {
  // 1 unit = 1/1000 in; holes every 0.1 in starting 0.1 in in, ids row*1000+column.
  const W = b.cols * 100 + 100
  const H = b.rows * 100 + 100
  const out: string[] = [
    `<rect width="${W}" height="${H}" fill="#deb675"/>`,
    `<rect x="4" y="4" width="${W - 8}" height="${H - 8}" fill="none" stroke="#c9a15f" stroke-width="8"/>`,
  ]
  if (b.strip) {
    for (let r = 0; r < b.rows; r++) {
      out.push(`<rect x="60" y="${100 + r * 100 - 38}" width="${b.cols * 100 - 20}" height="76" rx="6" fill="#c8874f"/>`)
    }
  }
  const connectors: ConnectorDef[] = []
  for (let r = 0; r < b.rows; r++) {
    for (let c = 0; c < b.cols; c++) {
      const id = r * 1000 + c
      const cx = 100 + c * 100
      const cy = 100 + r * 100
      out.push(
        b.strip ? '' : `<circle cx="${cx}" cy="${cy}" r="27.5" fill="none" stroke="#c49c59" stroke-width="20"/>`,
        `<circle cx="${cx}" cy="${cy}" r="17.5" fill="#5c4524"/>`,
        `<rect id="connector${id}pin" x="${cx - 37.5}" y="${cy - 37.5}" width="75" height="75" fill="none"/>`,
      )
      connectors.push({ id: `connector${id}`, name: `${c}.${r}`, type: 'female', svgId: `connector${id}pin` })
    }
  }
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${W / 1000}in" height="${H / 1000}in" viewBox="0 0 ${W} ${H}"><g id="breadboardbreadboard">${out.join('')}</g></svg>`,
    connectors,
  }
}

// ---------- definitions ----------

const cache = new Map<string, PartDef>()

export function generatedDef(moduleId: string): PartDef | null {
  const hit = cache.get(moduleId)
  if (hit) return hit
  const spec = parseGenerated(moduleId)
  if (!spec) return null
  let title: string
  let label: string
  let family: string
  let props: Record<string, string>
  let drawn: { svg: string; connectors: ConnectorDef[] }
  let bbLayer = 'breadboard'
  if (spec.kind === 'header') {
    drawn = headerSvg(spec)
    title = `Generic ${FORM_LABEL[spec.form].toLowerCase()} header - ${spec.pins} pins`
    label = 'J'
    family = 'Pin Header'
    props = { Pins: String(spec.pins), Form: FORM_LABEL[spec.form], 'Pin Spacing': '0.1in (2.54mm)', package: 'THT' }
  } else if (spec.kind === 'dip') {
    drawn = dipSvg(spec)
    title = `Generic IC - DIP ${spec.pins} pins`
    label = 'IC'
    family = 'Generic IC'
    props = { Pins: String(spec.pins), package: `DIP (Dual Inline) [THT]`, 'Pin Spacing': `${spec.mil}mil` }
  } else {
    drawn = boardSvg(spec)
    title = spec.strip ? 'Stripboard' : 'Perfboard'
    label = title
    family = 'Prototyping Board'
    props = { Size: `${spec.cols}.${spec.rows}` }
    bbLayer = 'breadboardbreadboard'
  }
  const info: PartInfo = {
    bin: 'generated',
    fzp: '',
    title,
    family,
    bb: `data:image/svg+xml;utf8,${encodeURIComponent(drawn.svg)}`,
    icon: null,
    props,
  }
  const def: PartDef = {
    moduleId,
    title,
    label,
    family,
    file: `${moduleId}.fzp`,
    viewLayers: { breadboardView: bbLayer, schematicView: spec.kind === 'board' ? bbLayer : 'schematic', pcbView: spec.kind === 'board' ? bbLayer : 'copper0' },
    connectors: drawn.connectors,
    flip: { h: false, v: false },
    svg: drawn.svg,
    info,
  }
  cache.set(moduleId, def)
  return def
}

/** Generated parts to list in the parts bin (sizes adjustable in the inspector). */
export const GENERATED_DEFAULTS = [
  headerId('female', 6),
  headerId('male', 6),
  headerId('rounded_female', 6),
  dipId(8, 300),
  dipId(16, 300),
  boardId(false, 20, 15),
  boardId(true, 20, 15),
]

// ---------- inspector pickers ----------

export interface GenOption {
  name: string
  current: string
  values: string[]
  /** Free number entry instead of a list. */
  number?: { min: number; max: number; step: number }
}

export function generatedOptions(moduleId: string): GenOption[] {
  const s = parseGenerated(moduleId)
  if (!s) return []
  const range = (a: number, b: number, step = 1) => Array.from({ length: (b - a) / step + 1 }, (_, i) => String(a + i * step))
  if (s.kind === 'header') {
    return [
      { name: 'Form', current: FORM_LABEL[s.form], values: Object.values(FORM_LABEL) },
      { name: 'Pins', current: String(s.pins), values: range(1, 64) },
    ]
  }
  if (s.kind === 'dip') {
    return [
      { name: 'Pins', current: String(s.pins), values: range(4, 64, 2) },
      { name: 'Row spacing', current: `${s.mil}mil`, values: ['300mil', '400mil', '600mil'] },
    ]
  }
  return [
    { name: 'Type', current: s.strip ? 'Stripboard' : 'Perfboard', values: ['Perfboard', 'Stripboard'] },
    { name: 'Columns', current: String(s.cols), values: [], number: { min: 1, max: 200, step: 1 } },
    { name: 'Rows', current: String(s.rows), values: [], number: { min: 1, max: 200, step: 1 } },
  ]
}

/** The module id after changing one generated-part option. */
export function generatedSwap(moduleId: string, name: string, value: string): string | null {
  const s = parseGenerated(moduleId)
  if (!s) return null
  const n = Number.parseInt(value, 10)
  if (s.kind === 'header') {
    if (name === 'Form') {
      const form = (Object.entries(FORM_LABEL).find(([, v]) => v === value)?.[0] ?? s.form) as Header['form']
      return headerId(form, s.pins)
    }
    if (name === 'Pins' && n >= 1 && n <= 64) return headerId(s.form, n)
  } else if (s.kind === 'dip') {
    if (name === 'Pins' && n >= 4 && n <= 64 && n % 2 === 0) return dipId(n, s.mil)
    if (name === 'Row spacing' && n > 0) return dipId(s.pins, n)
  } else {
    if (name === 'Type') return boardId(value === 'Stripboard', s.cols, s.rows)
    if (name === 'Columns' && n >= 1 && n <= 200) return boardId(s.strip, n, s.rows)
    if (name === 'Rows' && n >= 1 && n <= 200) return boardId(s.strip, s.cols, n)
  }
  return null
}
