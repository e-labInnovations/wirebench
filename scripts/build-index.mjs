// Builds public/generated/parts.json (moduleId -> part summary) and examples.json
// from the Fritzing parts library and example sketches in vendor/.
import { readdirSync, readFileSync, existsSync, mkdirSync, writeFileSync, statSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { XMLParser } from 'fast-xml-parser'
import JSZip from 'jszip'

const PARTS = 'vendor/fritzing-parts'
const APP = 'vendor/fritzing-app/resources/parts'
const SKETCHES = 'vendor/fritzing-app/sketches/core'
const OUT = 'public/generated'

if (!existsSync(PARTS) || !existsSync(APP)) {
  console.error('vendor/ missing. Run `npm run fetch:parts` first.')
  process.exit(1)
}

const xml = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '',
  textNodeName: '#text',
  isArray: (name) => ['connector', 'p', 'layer', 'property', 'tag'].includes(name),
})

// Some part files escape twice (`&amp;#8486;`), so numeric references survive parsing.
const decode = (s) =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
const text = (v) => decode(v == null ? '' : typeof v === 'object' ? String(v['#text'] ?? '') : String(v))

// Bins in increasing priority: a moduleId found in a later bin replaces an earlier one.
const bins = [
  { bin: 'obsolete', fzpDir: `${PARTS}/obsolete`, svgRoots: [`${PARTS}/svg/obsolete`, `${PARTS}/svg/core`] },
  { bin: 'user', fzpDir: `${PARTS}/user`, svgRoots: [`${PARTS}/svg/user`, `${PARTS}/svg/core`] },
  { bin: 'contrib', fzpDir: `${PARTS}/contrib`, svgRoots: [`${PARTS}/svg/contrib`, `${PARTS}/svg/core`] },
  { bin: 'core', fzpDir: `${PARTS}/core`, svgRoots: [`${PARTS}/svg/core`, `${PARTS}/svg/contrib`, `${PARTS}/svg/obsolete`] },
  { bin: 'app', fzpDir: `${APP}/core`, svgRoots: [`${APP}/svg/core`, `${PARTS}/svg/core`] },
]

const parts = {}
const stats = { fzp: 0, parseErrors: 0, noBreadboardImage: 0, missingSvg: 0 }

for (const { bin, fzpDir, svgRoots } of bins) {
  if (!existsSync(fzpDir)) continue
  for (const file of readdirSync(fzpDir)) {
    if (!file.endsWith('.fzp')) continue
    stats.fzp++
    let mod
    try {
      mod = xml.parse(readFileSync(join(fzpDir, file), 'utf8')).module
    } catch {
      stats.parseErrors++
      continue
    }
    if (!mod?.moduleId) {
      stats.parseErrors++
      continue
    }

    const props = {}
    // Original-case name -> value, for the inspector's property pickers.
    const shown = {}
    for (const p of mod.properties?.property ?? []) {
      const name = String(p.name ?? '').trim()
      if (!name) continue
      props[name.toLowerCase()] = text(p)
      if (name.toLowerCase() !== 'family' && text(p).length <= 60) shown[name] = text(p)
    }

    const views = mod.views ?? {}
    const resolve = (image) => {
      if (!image) return null
      for (const root of svgRoots) {
        const path = join(root, image)
        if (existsSync(path)) return path.replace(/^vendor\//, '')
      }
      return undefined // referenced but not found
    }

    const bbImage = views.breadboardView?.layers?.image
    const bb = resolve(bbImage)
    if (!bbImage) stats.noBreadboardImage++
    else if (bb === undefined) stats.missingSvg++

    // Bendable ("rubber-band") legs: connectors with a legId in breadboard view.
    const legIds = []
    for (const c of mod.connectors?.connector ?? []) {
      for (const p of c.views?.breadboardView?.p ?? []) if (p.legId) legIds.push(p.legId)
    }

    parts[mod.moduleId] = {
      bin,
      fzp: join(fzpDir, file).replace(/^vendor\//, ''),
      title: text(mod.title),
      family: props.family ?? '',
      bb: bb ?? null,
      icon: resolve(views.iconView?.layers?.image) ?? null,
      ...(legIds.length ? { legIds } : {}),
      ...(Object.keys(shown).length ? { props: shown } : {}),
    }
  }
}

// ---------- vendor part libraries (shipped as .fzpz) ----------
// The site serves these .fzpz files as they are (about a fifth of the size of their unpacked
// drawings); the browser unzips a part when it's shown or placed. For them, `fzp` and `bb` are
// entry names inside the zip, and the zip is bundled into saved sketches as Fritzing doesn't
// ship these parts itself.
const LIBS = [
  { bin: 'adafruit', dir: 'vendor/lib-adafruit' },
  { bin: 'sparkfun', dir: 'vendor/lib-sparkfun' },
  { bin: 'seeed', dir: 'vendor/lib-seeed' },
]
const SKIP_DIRS = new Set(['.git', '.github', 'obsolete', 'dev', 'templates', 'Bin icons'])

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue
    const path = join(dir, name)
    if (statSync(path).isDirectory()) walk(path, out)
    else if (/\.fzpz$/i.test(name)) out.push(path)
  }
  return out
}

rmSync('vendor/extracted', { recursive: true, force: true }) // from older builds
const libStats = {}
for (const { bin, dir } of LIBS) {
  if (!existsSync(dir)) continue
  const s = (libStats[bin] = { fzpz: 0, added: 0, duplicate: 0, broken: 0 })
  for (const file of walk(dir).sort()) {
    s.fzpz++
    try {
      const zip = await JSZip.loadAsync(readFileSync(file))
      const fzpName = Object.keys(zip.files).find((f) => /\.fzp$/i.test(f) && !zip.files[f].dir)
      if (!fzpName) throw new Error('no fzp')
      const fzpText = await zip.file(fzpName).async('string')
      const mod = xml.parse(fzpText).module
      if (!mod?.moduleId) throw new Error('no moduleId')
      if (parts[mod.moduleId]) {
        s.duplicate++
        continue
      }
      const views = mod.views ?? {}
      const image = views.breadboardView?.layers?.image
      if (!image) throw new Error('no breadboard view')
      const base = image.split('/').pop()
      const svgEntry =
        zip.file(`svg.${image.replace(/\//g, '.')}`) ??
        zip.file(new RegExp(`(^|[./])${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)).find((f) => !/^svg\.(schematic|pcb|icon)\./.test(f.name.split('/').pop()))
      if (!svgEntry) throw new Error('no breadboard svg')

      const props = {}
      const shown = {}
      for (const p of mod.properties?.property ?? []) {
        const name = String(p.name ?? '').trim()
        if (!name) continue
        props[name.toLowerCase()] = text(p)
        if (name.toLowerCase() !== 'family' && text(p).length <= 60) shown[name] = text(p)
      }
      const legIds = []
      for (const c of mod.connectors?.connector ?? []) {
        for (const p of c.views?.breadboardView?.p ?? []) if (p.legId) legIds.push(p.legId)
      }
      parts[mod.moduleId] = {
        bin,
        fzp: fzpName,
        title: text(mod.title),
        family: props.family ?? '',
        bb: svgEntry.name,
        icon: null,
        fzpz: file.replace(/^vendor\//, ''),
        ...(legIds.length ? { legIds } : {}),
        ...(Object.keys(shown).length ? { props: shown } : {}),
      }
      s.added++
    } catch {
      s.broken++
    }
  }
}

const examples = existsSync(SKETCHES)
  ? readdirSync(SKETCHES).filter((f) => f.endsWith('.fzz')).sort()
  : []

// Fritzing's per-module property pickers (LED colours, capacitance...), from properties.xml.
const propsXml = 'vendor/fritzing-app/resources/properties.xml'
const propDefs = []
if (existsSync(propsXml)) {
  const px = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '',
    isArray: (n) => ['property', 'suffix', 'menuItem'].includes(n),
  })
  for (const p of px.parse(readFileSync(propsXml, 'utf8')).properties?.property ?? []) {
    propDefs.push({
      name: p.name,
      suffixes: (p.suffix ?? []).map((x) => x.suffix),
      symbol: p.symbol ?? '',
      numeric: p.numeric === 'yes',
      editable: p.editable === 'yes',
      defaultValue: p.defaultValue ?? '',
      values: (p.menuItem ?? []).map((m) => (m.adjunct ? { value: m.value, adjunct: m.adjunct } : { value: m.value })),
    })
  }
}

mkdirSync(OUT, { recursive: true })
writeFileSync(`${OUT}/properties.json`, JSON.stringify(propDefs))
writeFileSync(`${OUT}/parts.json`, JSON.stringify(parts))
writeFileSync(`${OUT}/examples.json`, JSON.stringify(examples.map((f) => `fritzing-app/sketches/core/${f}`)))

console.log(`parts indexed: ${Object.keys(parts).length}`, stats, libStats, `examples: ${examples.length}`, `property pickers: ${propDefs.length}`)
