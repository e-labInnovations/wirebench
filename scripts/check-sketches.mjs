// For every example sketch: which breadboard-view parts resolve to an SVG via the index,
// and which don't. Prints a summary and the unresolved moduleIds.
import { readFileSync } from 'node:fs'
import JSZip from 'jszip'
import { XMLParser } from 'fast-xml-parser'

const parts = JSON.parse(readFileSync('public/generated/parts.json', 'utf8'))
const examples = JSON.parse(readFileSync('public/generated/examples.json', 'utf8'))
const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '', isArray: (n) => n === 'instance' })

// Handled by the renderer itself, not via an SVG file.
const BUILTIN = new Set(['WireModuleID'])

let total = 0
let resolved = 0
const missing = new Map()

for (const ex of examples) {
  const zip = await JSZip.loadAsync(readFileSync(`vendor/${ex}`))
  const fzName = Object.keys(zip.files).find((n) => n.endsWith('.fz'))
  const sketch = xml.parse(await zip.file(fzName).async('string'))
  for (const inst of sketch.module?.instances?.instance ?? []) {
    if (!inst.views?.breadboardView) continue
    total++
    const id = inst.moduleIdRef
    if (BUILTIN.has(id) || parts[id]?.bb) {
      resolved++
      continue
    }
    const why = parts[id] ? 'no breadboard svg' : 'not in library'
    const key = `${id} (${why})`
    missing.set(key, (missing.get(key) ?? 0) + 1)
  }
}

console.log(`breadboard instances: ${total}, resolved: ${resolved} (${((100 * resolved) / total).toFixed(1)}%)`)
for (const [k, n] of [...missing].sort((a, b) => b[1] - a[1])) console.log(`  ${n}\t${k}`)
