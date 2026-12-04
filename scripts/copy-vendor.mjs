// After `vite build`: copy only the Fritzing files the app actually loads into dist/vendor/
// (breadboard SVGs, part definitions, example sketches). Schematic, PCB and icon images are
// not used, so they are left out.
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'

const DIST = 'dist'
const parts = JSON.parse(readFileSync('public/generated/parts.json', 'utf8'))
const examples = JSON.parse(readFileSync('public/generated/examples.json', 'utf8'))

const files = new Set()
for (const p of Object.values(parts)) {
  // Vendor-library parts live inside their .fzpz (fzp and bb are entry names in it).
  if (p.fzpz) {
    files.add(p.fzpz)
    continue
  }
  if (p.bb && !p.bb.startsWith('data:')) files.add(p.bb)
  if (p.fzp) files.add(p.fzp)
}
for (const e of examples) files.add(e)

let bytes = 0
let missing = 0
for (const f of files) {
  const from = join('vendor', f)
  if (!existsSync(from)) {
    missing++
    continue
  }
  const to = join(DIST, 'vendor', f)
  mkdirSync(dirname(to), { recursive: true })
  copyFileSync(from, to)
  bytes += statSync(from).size
}

// Licences travel with the files.
for (const [from, to] of [
  ['vendor/fritzing-parts/LICENSE.txt', 'vendor/fritzing-parts/LICENSE.txt'],
  ['vendor/fritzing-app/LICENSE.CC-BY-SA', 'vendor/fritzing-app/LICENSE.CC-BY-SA'],
  ['vendor/lib-adafruit/LICENSE', 'vendor/lib-adafruit/LICENSE'],
  ['vendor/lib-sparkfun/License.md', 'vendor/lib-sparkfun/License.md'],
  ['vendor/lib-seeed/README.md', 'vendor/lib-seeed/README.md'],
]) {
  if (existsSync(from)) {
    mkdirSync(dirname(join(DIST, to)), { recursive: true })
    copyFileSync(from, join(DIST, to))
  }
}

console.log(`copied ${files.size - missing} files (${(bytes / 1e6).toFixed(1)} MB) into ${DIST}/vendor${missing ? `, ${missing} missing` : ''}`)
