// Custom parts imported from .fzpz files ("My parts"). Kept in the browser (IndexedDB) so they
// survive reloads, and bundled into a .fzz when a sketch that uses them is saved, the way
// Fritzing does.
//
// A .fzpz is a zip holding part.<name>.fzp and its images as svg.<view>.<name>.svg, which is
// exactly how custom parts are stored inside a .fzz, so files copy across unchanged.
import JSZip from 'jszip'
import { parseFzp, type PartDef, type PartInfo } from './library'

interface Stored {
  moduleId: string
  name: string
  added: number
  zip: ArrayBuffer
}

const DB = 'wirebench'
const STORE = 'parts'
const defs = new Map<string, PartDef>()
const zips = new Map<string, JSZip>()

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'moduleId' })
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db()
  return new Promise((resolve, reject) => {
    const req = fn(d.transaction(STORE, mode).objectStore(STORE))
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

/** Image file inside a part zip: "breadboard/foo.svg" is stored as "svg.breadboard.foo.svg". */
export const zipImageName = (image: string) => `svg.${image.replace(/\//g, '.')}`

async function parseZip(zip: JSZip): Promise<PartDef> {
  const fzpName = Object.keys(zip.files).find((n) => /\.fzp$/i.test(n) && !zip.files[n].dir)
  if (!fzpName) throw new Error('There is no .fzp part definition inside this file.')
  const text = await zip.file(fzpName)!.async('string')
  const doc = new DOMParser().parseFromString(text, 'application/xml')
  if (doc.querySelector('parsererror')) throw new Error('The part definition is damaged.')
  const mod = doc.documentElement
  const image = mod.querySelector(':scope > views > breadboardView > layers')?.getAttribute('image')
  if (!image) throw new Error('This part has no breadboard view, so it can’t be placed on a breadboard.')
  const svgFile = zip.file(zipImageName(image)) ?? zip.file(new RegExp(`${image.split('/').pop()!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`))[0]
  if (!svgFile) throw new Error(`The breadboard image (${image}) is missing from this file.`)
  const svg = await svgFile.async('string')

  const props: Record<string, string> = {}
  let family = ''
  for (const p of mod.querySelectorAll(':scope > properties > property')) {
    const name = p.getAttribute('name')?.trim()
    if (!name) continue
    const value = p.textContent?.trim() ?? ''
    if (name.toLowerCase() === 'family') family = value
    else if (value.length <= 60) props[name] = value
  }
  const info: PartInfo = {
    bin: 'mine',
    fzp: fzpName,
    title: mod.querySelector(':scope > title')?.textContent?.trim() || fzpName,
    family,
    bb: `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`,
    icon: null,
    props,
  }
  const def = parseFzp(text, info, svg, fzpName.replace(/^part\./, ''))
  if (!def) throw new Error('The part definition has no module id.')
  return def
}

/** Load every saved custom part. Call once at startup. */
export async function loadUserParts(): Promise<void> {
  let rows: Stored[] = []
  try {
    rows = await tx('readonly', (s) => s.getAll() as IDBRequest<Stored[]>)
  } catch {
    return // storage unavailable (private window); custom parts just won't persist
  }
  for (const r of rows) {
    try {
      const zip = await JSZip.loadAsync(r.zip)
      const def = await parseZip(zip)
      defs.set(def.moduleId, def)
      zips.set(def.moduleId, zip)
    } catch {
      /* skip a damaged entry */
    }
  }
}

/** Import a .fzpz. Replaces an earlier import of the same part. */
export async function importFzpz(file: Blob, name: string): Promise<PartDef> {
  const buf = await file.arrayBuffer()
  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(buf)
  } catch {
    throw new Error('This isn’t a .fzpz part file.')
  }
  const def = await parseZip(zip)
  defs.set(def.moduleId, def)
  zips.set(def.moduleId, zip)
  try {
    await tx('readwrite', (s) => s.put({ moduleId: def.moduleId, name, added: Date.now(), zip: buf } satisfies Stored))
  } catch {
    /* kept for this session only */
  }
  return def
}

export async function removeUserPart(moduleId: string) {
  defs.delete(moduleId)
  zips.delete(moduleId)
  try {
    await tx('readwrite', (s) => s.delete(moduleId))
  } catch {
    /* nothing stored */
  }
}

export const userDef = (moduleId: string) => defs.get(moduleId) ?? null

/** Was this custom part made with the part designer (so it can be edited there)? */
export const hasUserSpec = (moduleId: string) => !!zips.get(moduleId)?.file('wirebench.json')

/** The designer description saved inside a part made with the part designer, if any. */
export async function userSpecText(moduleId: string): Promise<string | null> {
  const f = zips.get(moduleId)?.file('wirebench.json')
  return f ? f.async('string') : null
}
export const userParts = () => [...defs.values()]

/** The part's files, named as they go inside a .fzz. */
export async function userPartFiles(moduleId: string): Promise<[string, Uint8Array][]> {
  const zip = zips.get(moduleId)
  if (!zip) return []
  const out: [string, Uint8Array][] = []
  for (const [name, f] of Object.entries(zip.files)) {
    if (f.dir) continue
    // Only the part's own files (part.*.fzp, svg.*.svg); skip readmes and the like.
    if (!/^(part\..+\.fzp|svg\..+\.svg)$/i.test(name.split('/').pop()!)) continue
    out.push([name.split('/').pop()!, await f.async('uint8array')])
  }
  return out
}
