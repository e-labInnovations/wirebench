// Export the breadboard view as SVG or PNG, and the parts list (BOM) as HTML or CSV.
import type { PartItem, Sketch } from './sketch'
import type { Scene } from './scene'
import { DPI } from './partsvg'
import { parseGenerated } from './generated'

const SVG_NS = 'http://www.w3.org/2000/svg'

/** A standalone SVG of the breadboard view, 1 px = 1/90 in, on white. */
export function breadboardSvg(layer: SVGGElement): { svg: string; width: number; height: number } {
  const box = layer.getBBox()
  const m = 0.1 * DPI
  const x = box.x - m
  const y = box.y - m
  const w = box.width + 2 * m
  const h = box.height + 2 * m

  const root = document.createElementNS(SVG_NS, 'svg')
  root.setAttribute('xmlns', SVG_NS)
  root.setAttribute('viewBox', `${x} ${y} ${w} ${h}`)
  root.setAttribute('width', `${w / DPI}in`)
  root.setAttribute('height', `${h / DPI}in`)
  const bg = document.createElementNS(SVG_NS, 'rect')
  Object.entries({ x, y, width: w, height: h, fill: '#ffffff' }).forEach(([k, v]) => bg.setAttribute(k, String(v)))
  root.append(bg)

  const copy = layer.cloneNode(true) as SVGGElement
  copy.removeAttribute('id')
  for (const el of copy.querySelectorAll('.selected')) el.classList.remove('selected')
  for (const el of copy.querySelectorAll('.wire-hit')) el.remove()
  // HTML inside SVG (notes) can't be rasterised; turn it into SVG text.
  for (const fo of Array.from(copy.querySelectorAll('foreignObject'))) fo.replaceWith(noteText(fo))
  // Notes are styled by the app's CSS; inline what the export needs.
  for (const r of copy.querySelectorAll('.note-paper')) {
    r.setAttribute('fill', '#fff7c2')
    r.setAttribute('stroke', '#e2d68a')
  }
  root.append(copy)
  return { svg: new XMLSerializer().serializeToString(root), width: w, height: h }
}

function noteText(fo: Element): SVGTextElement {
  const x = Number(fo.getAttribute('x'))
  const y = Number(fo.getAttribute('y'))
  const width = Number(fo.getAttribute('width'))
  const t = document.createElementNS(SVG_NS, 'text')
  t.setAttribute('font-family', 'Arial, Helvetica, sans-serif')
  t.setAttribute('font-size', '10')
  t.setAttribute('fill', '#333333')
  const perLine = Math.max(8, Math.floor(width / 5.2))
  let line = 0
  for (const para of (fo.textContent ?? '').split('\n')) {
    // Greedy word wrap.
    let cur = ''
    const flush = () => {
      const span = document.createElementNS(SVG_NS, 'tspan')
      span.setAttribute('x', String(x))
      span.setAttribute('y', String(y + 10 + line++ * 13))
      span.textContent = cur
      t.append(span)
      cur = ''
    }
    for (const word of para.split(/\s+/)) {
      if (cur && (cur + ' ' + word).length > perLine) flush()
      cur = cur ? `${cur} ${word}` : word
    }
    flush()
  }
  return t
}

/** Rasterise the breadboard view at `dpi`. */
export async function breadboardPng(layer: SVGGElement, dpi: number): Promise<Blob> {
  const { svg, width, height } = breadboardSvg(layer)
  const scale = dpi / DPI
  const img = new Image()
  img.src = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
  try {
    await img.decode()
    const canvas = document.createElement('canvas')
    // Browsers cap canvas size; stay well inside it.
    const k = Math.min(scale, 16000 / width, 16000 / height)
    canvas.width = Math.round(width * k)
    canvas.height = Math.round(height * k)
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
    return await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('PNG encoding failed'))), 'image/png'))
  } finally {
    URL.revokeObjectURL(img.src)
  }
}

// ---------- parts list ----------

export interface BomRow {
  label: string
  part: string
  properties: string
}

const SKIP_PROPS = new Set(['family', 'leg', 'editable pin labels', 'layer', 'variant'])

export function bomRows(sketch: Sketch, scene: Scene): BomRow[] {
  const rows: BomRow[] = []
  for (const it of sketch.items) {
    if (it.kind !== 'part') continue
    const def = scene.def(it)
    const props = new Map<string, string>()
    for (const [k, v] of Object.entries(def?.info.props ?? {})) if (v.trim() && !SKIP_PROPS.has(k.toLowerCase())) props.set(k.toLowerCase(), `${k}: ${v}`)
    for (const [k, { name, value }] of (it as PartItem).props) if (value.trim() && !SKIP_PROPS.has(k)) props.set(k, `${name}: ${value}`)
    const resistance = (it as PartItem).props.get('resistance')?.value
    let part = def?.title ?? it.moduleIdRef
    if (resistance) part = `${resistance} Resistor`
    else if (!def && parseGenerated(it.moduleIdRef)) part = it.moduleIdRef
    rows.push({ label: it.title, part, properties: [...props.values()].join('; ') })
  }
  return rows.sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }))
}

/** Rows grouped into a shopping list: amount of each part with the same properties. */
export function shoppingList(rows: BomRow[]): { amount: number; part: string; properties: string }[] {
  const groups = new Map<string, { amount: number; part: string; properties: string }>()
  for (const r of rows) {
    const key = `${r.part}\u0000${r.properties}`
    const g = groups.get(key)
    if (g) g.amount++
    else groups.set(key, { amount: 1, part: r.part, properties: r.properties })
  }
  return [...groups.values()].sort((a, b) => a.part.localeCompare(b.part))
}

const csvCell = (s: string | number) => {
  const v = String(s)
  return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v
}

export function bomCsv(rows: BomRow[]): string {
  return ['Label,Part,Properties', ...rows.map((r) => [r.label, r.part, r.properties].map(csvCell).join(','))].join('\r\n')
}

export function bomHtml(title: string, rows: BomRow[]): string {
  const esc = (s: string | number) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const shop = shoppingList(rows)
  const tr = (cells: (string | number)[]) => `<tr>${cells.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${esc(title)} – parts list</title>
<style>
body{font:14px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;color:#1a1f2b;margin:32px auto;max-width:900px;padding:0 16px}
h1{font-size:22px;margin:0 0 4px}h2{font-size:16px;margin:28px 0 8px}p{color:#5b6474;margin:0}
table{width:100%;border-collapse:collapse;font-size:13px}th,td{text-align:left;padding:6px 8px;border-bottom:1px solid #dde1e8;vertical-align:top}
th{color:#5b6474;font-weight:600}td:first-child{white-space:nowrap}
@media print{body{margin:0}}
</style></head><body>
<h1>${esc(title)}</h1>
<p>${rows.length} parts. Made with Wirebench on ${esc(new Date().toLocaleDateString())}.</p>
<h2>Shopping list</h2>
<table><thead><tr><th>Amount</th><th>Part</th><th>Properties</th></tr></thead><tbody>
${shop.map((s) => tr([s.amount, s.part, s.properties])).join('\n')}
</tbody></table>
<h2>Every part</h2>
<table><thead><tr><th>Label</th><th>Part</th><th>Properties</th></tr></thead><tbody>
${rows.map((r) => tr([r.label, r.part, r.properties])).join('\n')}
</tbody></table>
</body></html>
`
}

export function download(blob: Blob, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
}
