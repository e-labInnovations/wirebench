// Fetch a .fzpz part or a .fzz sketch from a link.
//
// Browsers only let a page download a file from another site if that site allows it (CORS).
// GitHub's raw file host and jsDelivr do; most forums don't. github.com page links are rewritten
// to the raw host, and anything that refuses gets a plain explanation.

const MAX_BYTES = 25 * 1024 * 1024

/** Turn the link people copy into one the browser can download from. */
export function normalizeUrl(input: string): URL {
  let text = input.trim()
  if (!/^[a-z]+:\/\//i.test(text)) text = `https://${text}`
  const url = new URL(text)
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('Use an http or https link.')
  // github.com/<owner>/<repo>/(blob|raw)/<ref>/<path>  ->  raw.githubusercontent.com/<owner>/<repo>/<ref>/<path>
  const gh = /^\/([^/]+)\/([^/]+)\/(?:blob|raw)\/(.+)$/.exec(url.pathname)
  if (/^(www\.)?github\.com$/i.test(url.hostname) && gh) {
    return new URL(`https://raw.githubusercontent.com/${gh[1]}/${gh[2]}/${gh[3]}`)
  }
  return url
}

export interface RemoteFile {
  blob: Blob
  name: string
  url: URL
}

export async function fetchRemote(input: string): Promise<RemoteFile> {
  const url = normalizeUrl(input)
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 30_000)
  let res: Response
  try {
    res = await fetch(url, { signal: ctrl.signal, credentials: 'omit', redirect: 'follow' })
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw new Error('The download took too long.')
    throw new Error(
      `${url.hostname} doesn’t let other websites download its files. Download the file yourself, then drop it on this page.`,
    )
  } finally {
    clearTimeout(timer)
  }
  if (!res.ok) throw new Error(res.status === 404 ? 'There’s no file at that link.' : `The server answered ${res.status}.`)
  const declared = Number(res.headers.get('content-length') ?? 0)
  if (declared > MAX_BYTES) throw new Error('That file is too big (over 25 MB).')
  const blob = await res.blob()
  if (blob.size > MAX_BYTES) throw new Error('That file is too big (over 25 MB).')
  const name = decodeURIComponent(url.pathname.split('/').pop() || 'download')
  return { blob, name, url }
}

/** Is this a part (.fzpz) or a sketch (.fzz/.fz)? Decided by name, then by content. */
export async function kindOf(file: RemoteFile): Promise<'part' | 'sketch' | null> {
  if (/\.fzpz$/i.test(file.name)) return 'part'
  if (/\.fzz?$/i.test(file.name)) return 'sketch'
  const head = new Uint8Array(await file.blob.slice(0, 4).arrayBuffer())
  if (head[0] === 0x50 && head[1] === 0x4b) {
    const JSZip = (await import('jszip')).default
    const zip = await JSZip.loadAsync(file.blob)
    const names = Object.keys(zip.files)
    if (names.some((n) => /\.fz$/i.test(n))) return 'sketch'
    if (names.some((n) => /\.fzp$/i.test(n))) return 'part'
    return null
  }
  const text = await file.blob.slice(0, 2000).text()
  return /<module[\s>]/.test(text) && /<instances/.test(await file.blob.text()) ? 'sketch' : null
}
