// The part description the designer works from: filled in by the form, pasted from an AI,
// or edited as JSON. Everything is measured in inches from the board's top-left corner,
// and pins sit 0.1 in apart, so a generated part always fits a breadboard.

export type Side = 'top' | 'bottom' | 'left' | 'right'

export interface PinRow {
  side: Side
  /** Pin names in order: left to right for top/bottom rows, top to bottom for left/right. */
  names: string[]
  /** Distance from the board's left (or top) edge to the first pin's centre. Omit to centre the row. */
  start?: number
  /** Distance from the board's edge to the pin row's centre line. Default 0.05 in. */
  inset?: number
}

export type Feature =
  | { type: 'rect'; x: number; y: number; w: number; h: number; fill?: string; stroke?: string; rx?: number }
  | { type: 'circle'; x: number; y: number; r: number; fill?: string; stroke?: string }
  | { type: 'text'; x: number; y: number; text: string; size?: number; fill?: string; anchor?: 'start' | 'middle' | 'end' }

export interface PartSpec {
  format: 'wirebench-part@1'
  /** Module id, fixed once the part is first saved so later edits update the same part. */
  id?: string
  title: string
  /** Prefix for labels on the board: "U" gives U1, U2... */
  label: string
  family: string
  description?: string
  board: { width: number; height: number; color: string; corner?: number }
  /** male pins plug into breadboard holes; female pins (headers) take jumper wires. */
  pinType: 'male' | 'female'
  pins: PinRow[]
  /** Print pin names on the board next to the pins. */
  showPinLabels?: boolean
  /** Extra drawing on the board: chips, sensors, text. */
  features?: Feature[]
  properties?: Record<string, string>
}

export const PITCH = 0.1

export function blankSpec(): PartSpec {
  return {
    format: 'wirebench-part@1',
    title: 'My module',
    label: 'U',
    family: 'Module',
    board: { width: 1, height: 0.6, color: '#1d5fa8', corner: 0.04 },
    pinType: 'male',
    pins: [{ side: 'bottom', names: ['VCC', 'GND', 'SIG'] }],
    showPinLabels: true,
    features: [],
    properties: {},
  }
}

/** An example the AI prompt shows (an HC-SR04 ultrasonic sensor). */
export const EXAMPLE: PartSpec = {
  format: 'wirebench-part@1',
  title: 'HC-SR04 Ultrasonic Sensor',
  label: 'U',
  family: 'Ultrasonic Sensor',
  description: 'Ultrasonic distance sensor, 2 cm to 4 m, 5 V.',
  board: { width: 1.8, height: 0.8, color: '#1a5ea8', corner: 0.04 },
  pinType: 'male',
  pins: [{ side: 'bottom', names: ['VCC', 'TRIG', 'ECHO', 'GND'] }],
  showPinLabels: true,
  features: [
    { type: 'circle', x: 0.4, y: 0.36, r: 0.3, fill: '#c9ccd1', stroke: '#8a8f96' },
    { type: 'circle', x: 0.4, y: 0.36, r: 0.2, fill: '#2b2f36' },
    { type: 'circle', x: 1.4, y: 0.36, r: 0.3, fill: '#c9ccd1', stroke: '#8a8f96' },
    { type: 'circle', x: 1.4, y: 0.36, r: 0.2, fill: '#2b2f36' },
    { type: 'rect', x: 0.78, y: 0.12, w: 0.24, h: 0.12, fill: '#c9ccd1', rx: 0.02 },
    { type: 'text', x: 0.9, y: 0.5, text: 'HC-SR04', size: 0.07, fill: '#ffffff', anchor: 'middle' },
  ],
  properties: { voltage: '5V' },
}

// ---------- validation ----------

const HEX = /^#[0-9a-f]{6}$/i
const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v)

/** Check a spec; returns readable problems (empty when it's fine). */
export function validate(s: PartSpec): string[] {
  const e: string[] = []
  if (!s || typeof s !== 'object') return ['The description must be a JSON object.']
  if (!s.title?.trim()) e.push('“title” is missing.')
  if (!s.board || !num(s.board.width) || !num(s.board.height)) e.push('“board” needs a numeric width and height (in inches).')
  else {
    if (s.board.width < 0.1 || s.board.width > 12 || s.board.height < 0.1 || s.board.height > 12) e.push('The board must be between 0.1 and 12 inches on each side.')
    if (s.board.color && !HEX.test(s.board.color)) e.push(`Board colour “${s.board.color}” must be a hex colour like #1d5fa8.`)
  }
  if (!Array.isArray(s.pins) || !s.pins.length) e.push('“pins” needs at least one pin row.')
  let total = 0
  for (const [i, r] of (s.pins ?? []).entries()) {
    const n = `Pin row ${i + 1}`
    if (!['top', 'bottom', 'left', 'right'].includes(r.side)) e.push(`${n}: “side” must be top, bottom, left or right.`)
    if (!Array.isArray(r.names) || !r.names.length) e.push(`${n}: “names” needs at least one pin name.`)
    total += r.names?.length ?? 0
    if (r.start != null && !num(r.start)) e.push(`${n}: “start” must be a number (inches).`)
    if (r.inset != null && !num(r.inset)) e.push(`${n}: “inset” must be a number (inches).`)
    if (s.board && num(s.board.width) && r.names?.length) {
      const along = r.side === 'top' || r.side === 'bottom' ? s.board.width : s.board.height
      const first = r.start ?? rowStart(r, along)
      const last = first + (r.names.length - 1) * PITCH
      if (first < 0 || last > along + 1e-6) e.push(`${n}: ${r.names.length} pins 0.1 in apart don’t fit along the ${r.side} edge (${along} in).`)
    }
  }
  if (total > 200) e.push('At most 200 pins.')
  for (const [i, f] of (s.features ?? []).entries()) {
    if (!f || !['rect', 'circle', 'text'].includes(f.type)) e.push(`Feature ${i + 1}: “type” must be rect, circle or text.`)
    else if (!num(f.x) || !num(f.y)) e.push(`Feature ${i + 1}: needs numeric x and y.`)
    for (const c of ['fill', 'stroke'] as const) {
      const v = (f as Record<string, unknown>)?.[c]
      if (v != null && v !== 'none' && !HEX.test(String(v))) e.push(`Feature ${i + 1}: ${c} “${v}” must be a hex colour or "none".`)
    }
  }
  return e
}

/** Where a row's first pin goes when "start" is omitted: centred on its edge, on the 0.1 in grid. */
export function rowStart(r: PinRow, along: number): number {
  const span = (r.names.length - 1) * PITCH
  return Math.max(0.05, Math.round(((along - span) / 2) * 100) / 100)
}

/** Pull the JSON object out of an AI answer (it may be wrapped in ``` fences and prose). */
export function parseSpecText(text: string): PartSpec {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text)
  const body = fenced ? fenced[1] : text
  const start = body.indexOf('{')
  const end = body.lastIndexOf('}')
  if (start < 0 || end <= start) throw new Error('No JSON object found. Paste the AI’s whole answer.')
  let spec: PartSpec
  try {
    spec = JSON.parse(body.slice(start, end + 1))
  } catch (e) {
    throw new Error(`The JSON isn’t valid: ${(e as Error).message}`)
  }
  return normalize(spec)
}

/** Fill defaults and convert millimetres (if the AI used "unit": "mm"). */
export function normalize(raw: PartSpec & { unit?: string }): PartSpec {
  const s = structuredClone(raw) as PartSpec & { unit?: string }
  s.format = 'wirebench-part@1'
  s.label ||= 'U'
  s.family ||= 'Module'
  s.pinType = s.pinType === 'female' ? 'female' : 'male'
  s.features ??= []
  s.properties ??= {}
  s.board ??= { width: 1, height: 0.6, color: '#1d5fa8' }
  s.board.color ||= '#1d5fa8'
  if (s.unit === 'mm') {
    const k = 1 / 25.4
    s.board.width *= k
    s.board.height *= k
    if (s.board.corner) s.board.corner *= k
    for (const r of s.pins ?? []) {
      if (r.start != null) r.start *= k
      if (r.inset != null) r.inset *= k
    }
    for (const f of s.features) {
      f.x *= k
      f.y *= k
      if (f.type === 'rect') {
        f.w *= k
        f.h *= k
        if (f.rx) f.rx *= k
      } else if (f.type === 'circle') f.r *= k
      else if (f.size) f.size *= k
    }
  }
  delete s.unit
  for (const r of s.pins ?? []) r.names = (r.names ?? []).map((n) => String(n).trim()).filter(Boolean)
  return s
}

/** The prompt to paste into any AI chat. */
export function aiPrompt(what: string): string {
  return `Make a breadboard part for Wirebench (a Fritzing-compatible breadboard editor) for: ${what.trim() || '<describe the module>'}

Reply with ONE JSON object in a \`\`\`json code block and nothing else, in this format:

${JSON.stringify(EXAMPLE, null, 2)}

Rules:
- All sizes and positions are in inches, measured from the board's top-left corner. Use the real module's dimensions.
- "pins": one entry per row of pins along an edge ("top", "bottom", "left" or "right"). Pins in a row are exactly 0.1 in apart. List "names" in order: left to right for top/bottom rows, top to bottom for left/right rows. Use the labels printed on the real board.
- "start" (optional): distance from the board's left edge (top edge for left/right rows) to the first pin's centre. Leave it out to centre the row. "inset" (optional): distance from the edge to the pin row, default 0.05.
- For boards with two pin rows (like an ESP32 or Arduino Nano), use a top and a bottom row whose distance apart matches the real board (for example 0.9 in or 1.0 in).
- "pinType": "male" for pins that plug into a breadboard, "female" for header sockets.
- "features": optional drawing details on the board: "rect" (x, y, w, h, fill, rx), "circle" (x, y = centre, r, fill) and "text" (x, y, text, size, fill, anchor). Colours are hex like #1d5fa8. Keep it simple and recognisable.
- "label" is the short prefix for this part's name on a sketch (U, J, M, S...).`
}
