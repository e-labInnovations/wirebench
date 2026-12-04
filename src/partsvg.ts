// Turns a Fritzing part SVG file into an <svg> element that can sit inside our scene.
//
// Fritzing scene units are pixels at 90 dpi. Part SVGs give their size in in/mm/cm/pt,
// or in bare numbers, which Fritzing reads as 72 dpi for Illustrator files and 90 otherwise.

const SVG_NS = 'http://www.w3.org/2000/svg'
export const DPI = 90

export interface LegStyle {
  stroke: string
  /** Width in scene px. */
  width: number
  /** The straight leg drawn in the SVG, in part px: start and end. Absent if not a <line>. */
  line?: [{ x: number; y: number }, { x: number; y: number }]
}

export interface PreparedPart {
  el: SVGSVGElement
  width: number
  height: number
  legStyles: Map<string, LegStyle>
}

const UNIT_PX: Record<string, number> = { in: DPI, mm: DPI / 25.4, cm: DPI / 2.54, pt: DPI / 72, pc: DPI / 6 }

function parseLength(v: string | null, barePxDpi: number): number | null {
  if (!v) return null
  const m = /^\s*([-+]?[\d.]+(?:e[-+]?\d+)?)\s*([a-z%]*)\s*$/i.exec(v)
  if (!m) return null
  const n = Number(m[1])
  const unit = m[2].toLowerCase()
  if (unit === '' || unit === 'px') return (n * DPI) / barePxDpi
  if (unit === '%') return null
  return unit in UNIT_PX ? n * UNIT_PX[unit] : null
}

function styleValue(el: Element, prop: string): string | null {
  const attr = el.getAttribute(prop)
  if (attr) return attr
  const m = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`).exec(el.getAttribute('style') ?? '')
  return m ? m[1].trim() : null
}

const num = (el: Element, a: string) => Number.parseFloat(el.getAttribute(a) ?? '0') || 0

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export function preparePartSvg(text: string, prefix: string, legIds: string[] = []): PreparedPart {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml')
  const root = doc.documentElement
  if (root.querySelector('parsererror') || root.nodeName !== 'svg') throw new Error('not a valid SVG')

  const barePxDpi = /Illustrator/i.test(text.slice(0, 2000)) ? 72 : DPI
  const vb = (root.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number)
  const hasVb = vb.length === 4 && vb.every(Number.isFinite) && vb[2] > 0 && vb[3] > 0

  let width = parseLength(root.getAttribute('width'), barePxDpi)
  let height = parseLength(root.getAttribute('height'), barePxDpi)
  if (width == null && hasVb) width = (vb[2] * DPI) / barePxDpi
  if (height == null && hasVb) height = (vb[3] * DPI) / barePxDpi
  if (width == null || height == null) throw new Error('SVG has no usable size')

  if (!hasVb) {
    // Without a viewBox, user units are the bare numbers in width/height.
    const rawW = parseFloat(root.getAttribute('width') ?? '') || width
    const rawH = parseFloat(root.getAttribute('height') ?? '') || height
    root.setAttribute('viewBox', `0 0 ${rawW} ${rawH}`)
  }
  const vbNow = root.getAttribute('viewBox')!.trim().split(/[\s,]+/).map(Number)
  const pxPerUnit = width / vbNow[2]
  const toPx = (x: number, y: number) => ({ x: (x - vbNow[0]) * pxPerUnit, y: (y - vbNow[1]) * (height! / vbNow[3]) })

  // Bendable legs are drawn from the sketch's leg points, so drop the SVG's straight ones.
  const legStyles = new Map<string, LegStyle>()
  for (const id of legIds) {
    const leg = doc.getElementById(id)
    if (!leg) continue
    const isLine = leg.tagName === 'line'
    legStyles.set(id, {
      stroke: styleValue(leg, 'stroke') ?? '#8c8c8c',
      width: Number.parseFloat(styleValue(leg, 'stroke-width') ?? '1') * pxPerUnit,
      line: isLine
        ? [toPx(num(leg, 'x1'), num(leg, 'y1')), toPx(num(leg, 'x2'), num(leg, 'y2'))]
        : undefined,
    })
    leg.remove()
  }

  sanitize(root)
  scopeIdsAndClasses(root, prefix)

  const el = document.importNode(root, true) as unknown as SVGSVGElement
  el.setAttribute('x', '0')
  el.setAttribute('y', '0')
  el.setAttribute('width', String(width))
  el.setAttribute('height', String(height))
  el.setAttribute('overflow', 'visible')
  el.setAttribute('preserveAspectRatio', 'none')
  el.removeAttribute('id')
  return { el, width, height, legStyles }
}

/**
 * Part SVGs can come from anywhere (a .fzz, a .fzpz, a link), and they are inlined into the
 * page, so strip anything that could run code or load from elsewhere.
 */
const UNSAFE_TAGS = ['script', 'foreignObject', 'iframe', 'object', 'embed', 'audio', 'video', 'handler', 'listener']
export function sanitize(root: Element) {
  for (const tag of UNSAFE_TAGS) for (const el of Array.from(root.getElementsByTagName(tag))) el.remove()
  for (const el of [root, ...Array.from(root.querySelectorAll('*'))]) {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase()
      const value = attr.value.trim().toLowerCase()
      if (name.startsWith('on')) el.removeAttribute(attr.name)
      else if ((name === 'href' || name.endsWith(':href')) && !value.startsWith('#') && !value.startsWith('data:image/')) {
        el.removeAttribute(attr.name)
      } else if (/javascript:|expression\(|url\(\s*['"]?\s*(https?:|\/\/)/.test(value)) el.removeAttribute(attr.name)
    }
  }
  // <style> blocks: drop imports and remote URLs.
  for (const st of Array.from(root.getElementsByTagName('style'))) {
    st.textContent = (st.textContent ?? '').replace(/@import[^;]*;?/gi, '').replace(/url\(\s*['"]?\s*(https?:|\/\/)[^)]*\)/gi, 'none')
  }
}

/**
 * Inline SVGs share one document, so ids (gradients, clip paths) and CSS classes
 * (Illustrator's `.st0`) from different parts would clash. Prefix them per instance.
 */
function scopeIdsAndClasses(root: Element, prefix: string) {
  const all = [root, ...Array.from(root.querySelectorAll('*'))]

  const ids = new Set<string>()
  for (const el of all) {
    const id = el.getAttribute('id')
    if (id) {
      ids.add(id)
      el.setAttribute('id', prefix + id)
    }
  }
  const classes = new Set<string>()
  for (const el of all) {
    const cls = el.getAttribute('class')
    if (!cls) continue
    const names = cls.split(/\s+/).filter(Boolean)
    names.forEach((c) => classes.add(c))
    el.setAttribute('class', names.map((c) => prefix + c).join(' '))
  }

  const fixRefs = (s: string) =>
    s
      .replace(/url\(\s*['"]?#([^'")\s]+)['"]?\s*\)/g, (m, id) => (ids.has(id) ? `url(#${prefix}${id})` : m))
      .replace(/^#(.+)$/, (m, id) => (ids.has(id) ? `#${prefix}${id}` : m))

  for (const el of all) {
    for (const attr of Array.from(el.attributes)) {
      if (attr.value.includes('#')) el.setAttribute(attr.name, fixRefs(attr.value))
    }
  }

  for (const style of Array.from(root.querySelectorAll('style'))) {
    let css = fixRefsInCss(style.textContent ?? '', ids, prefix)
    for (const c of classes) css = css.replace(new RegExp(`\\.${esc(c)}(?![\\w-])`, 'g'), `.${prefix}${c}`)
    for (const id of ids) css = css.replace(new RegExp(`#${esc(id)}(?![\\w-])`, 'g'), `#${prefix}${id}`)
    style.textContent = css
  }
}

function fixRefsInCss(css: string, ids: Set<string>, prefix: string) {
  return css.replace(/url\(\s*['"]?#([^'")\s]+)['"]?\s*\)/g, (m, id) => (ids.has(id) ? `url(#${prefix}${id})` : m))
}

export function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}) {
  const el = document.createElementNS(SVG_NS, tag)
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v))
  return el
}
