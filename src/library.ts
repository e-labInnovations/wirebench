// Parts library: the index built by scripts/build-index.mjs, part definitions (.fzp),
// and parts bundled inside a .fzz.
import type { Sketch } from './sketch'
import { GENERATED_DEFAULTS, generatedDef } from './generated'
import { loadUserParts, userDef, userParts } from './userparts'

export interface PartInfo {
  bin: string
  /** .fzp path under vendor/. */
  fzp: string
  title: string
  family: string
  /** Breadboard SVG path under vendor/, or null when the part has none. */
  bb: string | null
  icon: string | null
  legIds?: string[]
  /** The part's properties from its .fzp (name as written -> value), without family. */
  props?: Record<string, string>
  /** Vendor-library parts: the original .fzpz under vendor/, bundled into saved sketches. */
  fzpz?: string
}

export interface ConnectorDef {
  id: string
  name: string
  /** male, female, wire or pad. */
  type: string
  /** Element id of the connector in the breadboard SVG. */
  svgId: string
  /** Element id of a bendable leg, for parts like LEDs and resistors. */
  legId?: string
}

/** A part definition: what Wirebench needs from a .fzp, plus its breadboard SVG. */
export interface PartDef {
  moduleId: string
  title: string
  /** Prefix for instance titles: "LED" gives LED1, LED2... */
  label: string
  family: string
  /** .fzp file name, written to the instance's `path` attribute. */
  file: string
  /** Layer for each view the part appears in, e.g. breadboardView -> breadboard. */
  viewLayers: Record<string, string>
  connectors: ConnectorDef[]
  /** Whether Fritzing allows flipping this part in breadboard view. */
  flip: { h: boolean; v: boolean }
  svg: string
  info: PartInfo
}

export const VENDOR = `${import.meta.env.BASE_URL}vendor/`

/** URL for a part image: generated parts carry their SVG inline. */
export const imageUrl = (path: string) => (path.startsWith('data:') ? path : VENDOR + path)

// ---------- parts inside .fzpz files (Adafruit, SparkFun, Seeed libraries) ----------
const zipCache = new Map<string, Promise<import('jszip')>>()
function openZip(path: string) {
  let z = zipCache.get(path)
  if (!z) {
    z = (async () => {
      const res = await fetch(VENDOR + path)
      if (!res.ok) throw new Error(`Couldn’t load ${path}`)
      const JSZip = (await import('jszip')).default
      return JSZip.loadAsync(await res.arrayBuffer())
    })()
    zipCache.set(path, z)
    z.catch(() => zipCache.delete(path))
  }
  return z
}
async function zipText(path: string, entry: string): Promise<string | null> {
  const f = (await openZip(path)).file(entry)
  return f ? f.async('string') : null
}

const imageCache = new Map<string, Promise<string>>()
/** Image URL for any part: a file, an inline SVG, or a drawing inside a .fzpz (unzipped here). */
export function partImageUrl(info: PartInfo): Promise<string> {
  if (!info.fzpz || !info.bb) return Promise.resolve(info.bb ? imageUrl(info.bb) : '')
  const key = `${info.fzpz}#${info.bb}`
  let u = imageCache.get(key)
  if (!u) {
    u = zipText(info.fzpz, info.bb).then((svg) => (svg ? URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' })) : ''))
    imageCache.set(key, u)
  }
  return u
}
const GENERATED = `${import.meta.env.BASE_URL}generated/`

let index: Record<string, PartInfo> | null = null

export async function loadIndex(): Promise<Record<string, PartInfo>> {
  if (index) return index
  const res = await fetch(`${GENERATED}parts.json`)
  if (!res.ok) throw new Error('The parts index is missing. Run `npm run fetch:parts && npm run index:parts`.')
  const [data] = await Promise.all([res.json() as Promise<Record<string, PartInfo>>, loadUserParts()])
  index = data
  // Custom parts the user imported (.fzpz).
  for (const def of userParts()) index[def.moduleId] = def.info
  // Parts Fritzing builds in code (pin headers, DIP chips, boards): list the common sizes.
  for (const id of GENERATED_DEFAULTS) {
    const def = generatedDef(id)
    if (def && !index[id]) index[id] = def.info
  }
  return index
}

export async function loadExamples(): Promise<string[]> {
  const res = await fetch(`${GENERATED}examples.json`)
  return res.ok ? ((await res.json()) as string[]) : []
}

const textCache = new Map<string, Promise<string | null>>()

function fetchText(url: string): Promise<string | null> {
  let p = textCache.get(url)
  if (!p) {
    p = fetch(url).then((r) => (r.ok ? r.text() : null)).catch(() => null)
    textCache.set(url, p)
  }
  return p
}

const VIEWS = ['breadboardView', 'schematicView', 'pcbView'] as const

export function parseFzp(text: string, info: PartInfo, svg: string, file: string): PartDef | null {
  const doc = new DOMParser().parseFromString(text, 'application/xml')
  if (doc.querySelector('parsererror')) return null
  const mod = doc.documentElement
  const moduleId = mod.getAttribute('moduleId')
  if (!moduleId) return null

  const viewLayers: Record<string, string> = {}
  for (const v of VIEWS) {
    const layer = mod.querySelector(`:scope > views > ${v} > layers > layer`)?.getAttribute('layerId')
    if (layer) viewLayers[v] = layer
  }

  const connectors: ConnectorDef[] = []
  for (const c of mod.querySelectorAll(':scope > connectors > connector')) {
    const p = c.querySelector('views > breadboardView > p')
    if (!p) continue
    connectors.push({
      id: c.getAttribute('id') ?? '',
      name: c.getAttribute('name') ?? '',
      type: (c.getAttribute('type') ?? 'male').toLowerCase(),
      svgId: p.getAttribute('svgId') ?? '',
      legId: p.getAttribute('legId') ?? undefined,
    })
  }

  const bbView = mod.querySelector(':scope > views > breadboardView')
  const flip = {
    h: bbView?.getAttribute('fliphorizontal') === 'true',
    v: bbView?.getAttribute('flipvertical') === 'true',
  }
  const title = mod.querySelector(':scope > title')?.textContent?.trim() || info.title
  return {
    moduleId,
    title,
    label: mod.querySelector(':scope > label')?.textContent?.trim() || 'Part',
    family: info.family,
    file,
    viewLayers,
    connectors,
    flip,
    svg,
    info,
  }
}

/** Files of a vendor-library part, named as they go inside a .fzz (part.*.fzp, svg.*.svg). */
export async function libraryPartFiles(info: PartInfo): Promise<[string, Uint8Array][]> {
  if (!info.fzpz) return []
  const zip = await openZip(info.fzpz)
  const out: [string, Uint8Array][] = []
  for (const [name, f] of Object.entries(zip.files)) {
    const base = name.split('/').pop()!
    if (!f.dir && /^(part\..+\.fzp|svg\..+\.svg)$/i.test(base)) out.push([base, await f.async('uint8array')])
  }
  return out
}

/** Register a just-imported custom part in the index (it's already resolvable). */
export function addToIndex(def: PartDef) {
  if (index) index[def.moduleId] = def.info
}
export function removeFromIndex(moduleId: string) {
  if (index) delete index[moduleId]
}

/** Load a library part's definition, independent of any sketch. */
const libDefs = new Map<string, Promise<PartDef | null>>()
export function loadLibraryDef(moduleId: string): Promise<PartDef | null> {
  let p = libDefs.get(moduleId)
  if (!p) {
    p = (async () => {
      const info = (await loadIndex())[moduleId]
      if (!info?.bb || info.bin === 'generated') return generatedDef(moduleId)
      if (info.fzpz) {
        const [fzp, svg] = await Promise.all([zipText(info.fzpz, info.fzp), zipText(info.fzpz, info.bb)])
        if (!fzp || !svg) return null
        return parseFzp(fzp, info, svg, info.fzp.split('/').pop()!.replace(/^part\./, ''))
      }
      const [fzp, svg] = await Promise.all([fetchText(VENDOR + info.fzp), fetchText(VENDOR + info.bb)])
      if (!fzp || !svg) return null
      return parseFzp(fzp, info, svg, info.fzp.split('/').pop()!)
    })()
    libDefs.set(moduleId, p)
  }
  return p
}

/**
 * Finds a part's definition for a sketch. Parts bundled in the sketch win over the library,
 * as in Fritzing. Bundled parts are stored as `part.<name>.fzp` with their SVGs as
 * `svg.<view>.<file>.svg`.
 */
export async function resolvePart(moduleId: string, sketch: Sketch): Promise<PartDef | null> {
  const known = sketch.defs.get(moduleId)
  if (known) return known
  const own = (await bundledParts(sketch)).get(moduleId)
  const def = own ?? userDef(moduleId) ?? (await loadLibraryDef(moduleId))
  if (def) sketch.defs.set(moduleId, def)
  return def
}

const bundledCache = new WeakMap<Sketch, Promise<Map<string, PartDef>>>()

function bundledParts(sketch: Sketch) {
  let p = bundledCache.get(sketch)
  if (!p) {
    p = readBundled(sketch)
    bundledCache.set(sketch, p)
  }
  return p
}

async function readBundled(sketch: Sketch): Promise<Map<string, PartDef>> {
  const out = new Map<string, PartDef>()
  for (const [path, file] of sketch.bundled) {
    if (!/\.fzp$/i.test(path)) continue
    const text = await file.async('string')
    const doc = new DOMParser().parseFromString(text, 'application/xml')
    const image = doc.querySelector('module > views > breadboardView > layers')?.getAttribute('image')
    const svgFile = image ? sketch.bundled.get(`svg.${image.replace(/\//g, '.')}`) : undefined
    if (!svgFile) continue
    const info: PartInfo = { bin: 'sketch', fzp: path, title: '', family: '', bb: null, icon: null }
    const def = parseFzp(text, info, await svgFile.async('string'), path)
    if (def) {
      info.title = def.title
      out.set(def.moduleId, def)
    }
  }
  return out
}
