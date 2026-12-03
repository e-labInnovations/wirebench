// Fetches the Fritzing parts library and the Fritzing example sketches into vendor/.
// Both are shallow clones; re-running pulls the latest.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'

const git = (args, cwd) => execFileSync('git', args, { cwd, stdio: 'inherit' })

mkdirSync('vendor', { recursive: true })

if (existsSync('vendor/fritzing-parts/.git')) {
  git(['pull', '--depth', '1'], 'vendor/fritzing-parts')
} else {
  git(['clone', '--depth', '1', 'https://github.com/fritzing/fritzing-parts.git'], 'vendor')
}

// fritzing-app is large; only take the example sketches and the built-in parts
// (wire, breadboard logos, etc.) that live in the app, not in fritzing-parts.
if (existsSync('vendor/fritzing-app/.git')) {
  git(['pull', '--depth', '1'], 'vendor/fritzing-app')
} else {
  git(
    ['clone', '--depth', '1', '--filter=blob:none', '--sparse', 'https://github.com/fritzing/fritzing-app.git'],
    'vendor',
  )
  git(['sparse-checkout', 'set', 'sketches/core', 'resources/parts'], 'vendor/fritzing-app')
}
