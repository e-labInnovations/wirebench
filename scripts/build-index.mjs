// Builds public/generated/parts.json (moduleId -> part summary) and examples.json
// from the Fritzing parts library and example sketches in vendor/.
import { readdirSync, readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { XMLParser } from 'fast-xml-parser'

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
    for (const p of mod.properties?.property ?? []) props[String(p.name).toLowerCase()] = text(p)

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
    }
  }
}

const examples = existsSync(SKETCHES)
  ? readdirSync(SKETCHES).filter((f) => f.endsWith('.fzz')).sort()
  : []

mkdirSync(OUT, { recursive: true })
writeFileSync(`${OUT}/parts.json`, JSON.stringify(parts))
writeFileSync(`${OUT}/examples.json`, JSON.stringify(examples.map((f) => `fritzing-app/sketches/core/${f}`)))

console.log(`parts indexed: ${Object.keys(parts).length}`, stats, `examples: ${examples.length}`)
