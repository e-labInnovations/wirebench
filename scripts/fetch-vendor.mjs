// Fetches the Fritzing parts library and Fritzing's example sketches into vendor/,
// pinned to known commits so a build is reproducible. Bump the refs to update.
//
//   FRITZING_PARTS_REF / FRITZING_APP_REF env vars override the pins ("main" for latest).
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'

const PARTS_REF = process.env.FRITZING_PARTS_REF ?? '27535f2fd02097be9bed229b75aa8e9be282a4a0'
const APP_REF = process.env.FRITZING_APP_REF ?? '5aa56a510183c23084990a6b4481708cad24c15b'

const git = (args, cwd) => execFileSync('git', args, { cwd, stdio: 'inherit' })
const head = (cwd) => execFileSync('git', ['rev-parse', 'HEAD'], { cwd, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()

/** Shallow-fetch one commit (or branch) of a repo into dir, optionally sparse. */
function checkout(url, dir, ref, sparse) {
  if (!existsSync(`${dir}/.git`)) {
    mkdirSync(dir, { recursive: true })
    git(['init', '-q'], dir)
    git(['remote', 'add', 'origin', url], dir)
  }
  if (sparse) git(['sparse-checkout', 'set', ...sparse], dir)
  if (/^[0-9a-f]{40}$/.test(ref) && existsSync(`${dir}/.git/HEAD`)) {
    try {
      if (head(dir) === ref) return console.log(`${dir}: already at ${ref.slice(0, 7)}`)
    } catch {
      /* empty repo */
    }
  }
  git(['fetch', '-q', '--depth', '1', ...(sparse ? ['--filter=blob:none'] : []), 'origin', ref], dir)
  git(['-c', 'advice.detachedHead=false', 'checkout', '-q', 'FETCH_HEAD'], dir)
  console.log(`${dir}: ${head(dir).slice(0, 7)}`)
}

mkdirSync('vendor', { recursive: true })
checkout('https://github.com/fritzing/fritzing-parts.git', 'vendor/fritzing-parts', PARTS_REF)
// fritzing-app is large; only take the example sketches and the built-in parts
// (wire, logos...) and properties.xml from resources/.
checkout('https://github.com/fritzing/fritzing-app.git', 'vendor/fritzing-app', APP_REF, ['sketches/core', 'resources/parts'])
