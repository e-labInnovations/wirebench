// Fetches the Fritzing parts library and Fritzing's example sketches into vendor/,
// pinned to known commits so a build is reproducible. Bump the refs to update.
//
//   FRITZING_PARTS_REF / FRITZING_APP_REF env vars override the pins ("main" for latest).
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const PARTS_REF = process.env.FRITZING_PARTS_REF ?? '27535f2fd02097be9bed229b75aa8e9be282a4a0'
const APP_REF = process.env.FRITZING_APP_REF ?? '5aa56a510183c23084990a6b4481708cad24c15b'

// Vendor part libraries, all CC BY-SA (credited in the About dialog and the README).
const LIBS = [
  ['adafruit/Fritzing-Library', 'vendor/lib-adafruit', process.env.ADAFRUIT_REF ?? '0f9dc4089b3f45ba8cdd1b35ea9b08acbf0c0e1a'],
  ['sparkfun/Fritzing_Parts', 'vendor/lib-sparkfun', process.env.SPARKFUN_REF ?? '71b17bbea66f92123f0a39dcf6f8c9ae566e31d1'],
  ['Seeed-Studio/fritzing_parts', 'vendor/lib-seeed', process.env.SEEED_REF ?? 'aec4c5d84a93a3ecac34c1e2fb5de92975d1ddcc'],
]
// From the libraries we only need the parts and the licence files.
const KEEP = /\.fzpz$|^(LICENSE|License\.md|README\.md)$/

/** Delete every file in dir that doesn't match KEEP, and empty folders. */
function prune(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      prune(path)
      if (!readdirSync(path).length) rmSync(path, { recursive: true })
    } else if (!KEEP.test(name)) rmSync(path)
  }
}

/**
 * Download one commit of a GitHub repo as an archive (with retries; sturdier than git on a
 * flaky connection) and keep only the part files. Skipped when that commit is already there.
 */
function fetchArchive(repo, dir, ref) {
  const stamp = join(dir, '.wirebench-ref')
  if (existsSync(stamp) && readFileSync(stamp, 'utf8').trim() === ref) return console.log(`${dir}: already at ${ref.slice(0, 7)}`)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const tgz = `${dir}.tar.gz`
  execFileSync('curl', ['-fL', '--retry', '8', '--retry-all-errors', '--retry-delay', '5', '-o', tgz, `https://codeload.github.com/${repo}/tar.gz/${ref}`], { stdio: 'inherit' })
  execFileSync('tar', ['-xzf', tgz, '-C', dir, '--strip-components', '1'])
  rmSync(tgz)
  prune(dir)
  writeFileSync(stamp, ref)
  console.log(`${dir}: ${ref.slice(0, 7)}`)
}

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
for (const [repo, dir, ref] of LIBS) fetchArchive(repo, dir, ref)
