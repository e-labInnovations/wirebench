// Parts library: the index built by scripts/build-index.mjs, plus parts bundled inside a .fzz.
import type { Sketch } from './sketch'

export interface PartInfo {
  bin: string
  fzp: string
  title: string
  family: string
  /** Breadboard SVG path under vendor/, or null when the part has none. */
  bb: string | null
  icon: string | null
  legIds?: string[]
}

export const VENDOR = `${import.meta.env.BASE_URL}vendor/`
const GENERATED = `${import.meta.env.BASE_URL}generated/`

let index: Record<string, PartInfo> | null = null

export async function loadIndex(): Promise<Record<string, PartInfo>> {
  if (index) return index
  const res = await fetch(`${GENERATED}parts.json`)
  if (!res.ok) throw new Error('Parts index missing. Run `npm run fetch:parts && npm run index:parts`.')
  index = (await res.json()) as Record<string, PartInfo>
  return index
}

export async function loadExamples(): Promise<string[]> {
  const res = await fetch(`${GENERATED}examples.json`)
  return res.ok ? ((await res.json()) as string[]) : []
}

export interface ResolvedPart {
  info: PartInfo
  svg: string
}

const svgCache = new Map<string, Promise<string | null>>()

function fetchText(url: string): Promise<string | null> {
  let p = svgCache.get(url)
  if (!p) {
    p = fetch(url).then((r) => (r.ok ? r.text() : null)).catch(() => null)
    svgCache.set(url, p)
  }
  return p
}

/**
 * Finds a part's breadboard SVG. Parts bundled in the sketch win over the library,
 * as in Fritzing. Bundled parts are stored as `part.<name>.fzp` with their SVGs as
 * `svg.<view>.<file>.svg`.
 */
export async function resolvePart(moduleId: string, sketch: Sketch): Promise<ResolvedPart | null> {
  const bundled = await bundledParts(sketch)
  const own = bundled.get(moduleId)
  if (own) return own

  const info = (await loadIndex())[moduleId]
  if (!info?.bb) return null
  const svg = await fetchText(VENDOR + info.bb)
  return svg ? { info, svg } : null
}

const bundledCache = new WeakMap<Sketch, Promise<Map<string, ResolvedPart>>>()

function bundledParts(sketch: Sketch) {
  let p = bundledCache.get(sketch)
  if (!p) {
    p = readBundled(sketch)
    bundledCache.set(sketch, p)
  }
  return p
}

async function readBundled(sketch: Sketch): Promise<Map<string, ResolvedPart>> {
  const out = new Map<string, ResolvedPart>()
  for (const [path, file] of sketch.bundled) {
    if (!/\.fzp$/i.test(path)) continue
    const doc = new DOMParser().parseFromString(await file.async('string'), 'application/xml')
    const mod = doc.documentElement
    const moduleId = mod.getAttribute('moduleId')
    const image = mod.querySelector('views > breadboardView > layers')?.getAttribute('image')
    if (!moduleId || !image) continue
    const svgFile = sketch.bundled.get(`svg.${image.replace(/\//g, '.')}`)
    if (!svgFile) continue
    const legIds = Array.from(mod.querySelectorAll('connector breadboardView p[legId]')).map(
      (p) => p.getAttribute('legId')!,
    )
    out.set(moduleId, {
      info: {
        bin: 'sketch',
        fzp: path,
        title: mod.querySelector('title')?.textContent ?? moduleId,
        family: '',
        bb: null,
        icon: null,
        legIds,
      },
      svg: await svgFile.async('string'),
    })
  }
  return out
}
