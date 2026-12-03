// Part properties: the pickers Fritzing shows in its inspector, part swapping within a
// family, and resistor values with their colour bands.
import type { PartInfo } from './library'

// ---------- family swapping ----------

export interface PropOption {
  name: string
  current: string
  values: string[]
}

const IGNORE = new Set(['family', 'editable pin labels', 'layer', 'variant', 'part number', 'mn', 'mpn', 'url'])

const norm = (v: string) => v.trim().toLowerCase()
const lowerKeys = (o: Record<string, string> = {}) =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [k.toLowerCase(), v]))

function familyOf(index: Record<string, PartInfo>, family: string): [string, PartInfo][] {
  const f = norm(family)
  return Object.entries(index).filter(([, p]) => p.bb && p.bin !== 'obsolete' && norm(p.family) === f)
}

/**
 * Property pickers for a part: for each of its properties, the values found across its
 * family. Only properties with a choice are returned.
 */
export function propOptions(index: Record<string, PartInfo>, moduleId: string, overrides: Map<string, string>): PropOption[] {
  const me = index[moduleId]
  if (!me?.family || !me.props) return []
  const members = familyOf(index, me.family)
  const out: PropOption[] = []
  for (const [name, value] of Object.entries(me.props)) {
    const key = name.toLowerCase()
    if (IGNORE.has(key)) continue
    const values = new Set<string>()
    for (const [, p] of members) {
      const v = lowerKeys(p.props)[key]
      if (v) values.add(v)
    }
    if (values.size < 2) continue
    out.push({
      name,
      current: overrides.get(key) ?? value,
      values: [...values].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
    })
  }
  return out
}

/**
 * The family member to swap to when property `name` changes to `value`: it must have that
 * value, and should match as many of the part's other properties as possible.
 */
export function bestSwap(index: Record<string, PartInfo>, moduleId: string, name: string, value: string): string | null {
  const me = index[moduleId]
  if (!me) return null
  const mine = lowerKeys(me.props)
  const key = name.toLowerCase()
  let best: string | null = null
  let bestScore = -Infinity
  for (const [id, p] of familyOf(index, me.family)) {
    const theirs = lowerKeys(p.props)
    if (norm(theirs[key] ?? '') !== norm(value)) continue
    let score = 0
    for (const [k, v] of Object.entries(mine)) if (k !== key && theirs[k] && norm(theirs[k]) === norm(v)) score += 2
    if (p.bin === 'core') score += 1
    if (id === moduleId) score += 0.5
    if (score > bestScore) {
      bestScore = score
      best = id
    }
  }
  return best
}

// ---------- resistors ----------

/** Parse "220", "4.7k", "4k7", "1M", "220Ω" into ohms. */
export function parseOhms(text: string): number | null {
  const t = text.replace(/[Ωω\s]|ohms?/gi, '').replace(',', '.')
  const m = /^(\d*\.?\d+)([kKmMgGrR]?)(\d*)$/.exec(t)
  if (!m) return null
  const mult = { '': 1, r: 1, k: 1e3, m: 1e6, g: 1e9 }[m[2].toLowerCase()] ?? 1
  // "4k7" style: the letter is the decimal point.
  const n = m[3] ? Number(`${m[1]}.${m[3]}`) : Number(m[1])
  const v = n * mult
  return Number.isFinite(v) && v > 0 && v < 1e10 ? v : null
}

/** Format ohms the way Fritzing writes them: 220Ω, 4.7kΩ, 1MΩ. */
export function formatOhms(v: number): string {
  const [div, suffix] = v >= 1e6 ? [1e6, 'M'] : v >= 1e3 ? [1e3, 'k'] : [1, '']
  const n = Math.round((v / div) * 1000) / 1000
  return `${n}${suffix}Ω`
}

/** Common E12 values from 1Ω to 10MΩ, for the resistance picker. */
export const E12 = (() => {
  const base = [1, 1.2, 1.5, 1.8, 2.2, 2.7, 3.3, 3.9, 4.7, 5.6, 6.8, 8.2]
  const out: string[] = []
  for (let e = 0; e <= 6; e++) for (const b of base) out.push(formatOhms(Math.round(b * 10 ** e * 100) / 100))
  out.push(formatOhms(1e7))
  return out
})()

const BAND_COLORS = ['#000000', '#8a3d06', '#c40808', '#ff7300', '#ffd800', '#008f00', '#1c2fd6', '#8e2bd1', '#7d7d7d', '#ffffff']
const GOLD = '#ad9f4e'
const SILVER = '#c0c0c0'

/** 4-band colour code: two digits, multiplier. */
export function bandColors(ohms: number): [string, string, string] {
  let exp = Math.floor(Math.log10(ohms)) - 1
  let digits = Math.round(ohms / 10 ** exp)
  if (digits >= 100) {
    digits = Math.round(digits / 10)
    exp++
  }
  const d1 = Math.floor(digits / 10)
  const d2 = digits % 10
  const mult = exp === -1 ? GOLD : exp === -2 ? SILVER : BAND_COLORS[Math.max(0, Math.min(9, exp))]
  return [BAND_COLORS[d1], BAND_COLORS[d2], mult]
}

/** Recolour a rendered resistor's bands (ids from Fritzing's resistor SVGs). */
export function paintResistor(root: Element, prefix: string, ohms: number) {
  const [a, b, m] = bandColors(ohms)
  for (const [id, color] of [['band_1_st', a], ['band_2_nd', b], ['band_rd_multiplier', m]] as const) {
    const el = root.querySelector(`[id="${prefix}${id}"]`)
    if (!el) continue
    el.setAttribute('fill', color)
    ;(el as SVGElement).style.fill = color
  }
}

export const isResistor = (moduleId: string) => moduleId === 'ResistorModuleID'

// ---------- Fritzing's properties.xml pickers ----------

export interface XmlPropDef {
  name: string
  suffixes: string[]
  symbol: string
  numeric: boolean
  editable: boolean
  defaultValue: string
  values: { value: string; adjunct?: string }[]
}

let xmlDefs: XmlPropDef[] = []

export async function loadPropDefs() {
  const res = await fetch(`${import.meta.env.BASE_URL}generated/properties.json`)
  if (res.ok) xmlDefs = (await res.json()) as XmlPropDef[]
}

/** properties.xml entries for a module (matched by moduleId suffix, as Fritzing does). */
export function xmlPropsFor(moduleId: string): XmlPropDef[] {
  const seen = new Set<string>()
  return xmlDefs.filter((d) => {
    if (!d.suffixes.some((s) => moduleId.endsWith(s)) || seen.has(d.name)) return false
    seen.add(d.name)
    return true
  })
}

const SI: [number, string][] = [[1e9, 'G'], [1e6, 'M'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'µ'], [1e-9, 'n'], [1e-12, 'p']]

/** Show a raw menu value: numbers get an SI prefix and the unit (0.0000001 F -> 100nF). */
export function displayValue(def: XmlPropDef, raw: string): string {
  if (!def.numeric) return raw
  const n = Number(raw)
  if (!Number.isFinite(n) || raw.trim() === '') return raw
  if (n === 0) return `0${def.symbol}`
  const [div, p] = SI.find(([d]) => Math.abs(n) >= d * 0.9999) ?? SI[SI.length - 1]
  return `${Math.round((n / div) * 1000) / 1000}${p}${def.symbol}`
}

/** The colour to paint an LED, from its "color" property. */
export function ledColor(moduleId: string, value: string | undefined): string | null {
  const def = xmlPropsFor(moduleId).find((d) => d.name.toLowerCase() === 'color')
  const v = value ?? def?.defaultValue
  return def?.values.find((x) => x.value === v)?.adjunct ?? null
}

/** Recolour the shapes Fritzing marks with `color_` ids. */
export function paintColorParts(root: Element, prefix: string, color: string) {
  for (const el of root.querySelectorAll(`[id^="${prefix}color_"]`)) {
    el.setAttribute('fill', color)
    ;(el as SVGElement).style.fill = color
  }
}
