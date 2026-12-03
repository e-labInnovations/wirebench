import './style.css'
import { loadExamples, loadIndex, VENDOR, type PartInfo } from './library'
import { loadSketchFile } from './sketch'
import { renderBreadboard, type RenderReport } from './render'
import { Viewport } from './viewport'

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const stage = document.getElementById('stage') as unknown as SVGSVGElement
const layer = document.getElementById('layer') as unknown as SVGGElement
const status = $('status')
const viewport = new Viewport(stage)

async function open(file: Blob, name: string) {
  status.textContent = `Opening ${name}…`
  try {
    const sketch = await loadSketchFile(file, name)
    const report = await renderBreadboard(sketch, layer)
    $('empty').hidden = true
    showTab('sketch')
    viewport.fit(layer.getBBox())
    status.replaceChildren(summary(name, report))
    document.title = `${name.replace(/\.fzz?$/i, '')} · Wirebench`
  } catch (e) {
    status.textContent = `Could not open ${name}: ${(e as Error).message}`
  }
}

function summary(name: string, r: RenderReport): Node {
  const frag = document.createDocumentFragment()
  const skipped = [...r.skipped.values()].reduce((n, s) => n + s.count, 0)
  frag.append(`${name}: ${r.parts} parts, ${r.wires} wires, ${r.notes} notes`)
  if (skipped) {
    const d = document.createElement('details')
    const s = document.createElement('summary')
    s.textContent = `${skipped} not drawn`
    d.append(s)
    const ul = document.createElement('ul')
    for (const [id, { reason, count }] of r.skipped) {
      const li = document.createElement('li')
      li.textContent = `${count}× ${id}: ${reason}`
      ul.append(li)
    }
    d.append(ul)
    frag.append(' · ', d)
  }
  return frag
}

// File input, drag-and-drop, examples
$<HTMLInputElement>('file').addEventListener('change', (e) => {
  const f = (e.target as HTMLInputElement).files?.[0]
  if (f) open(f, f.name)
})
addEventListener('dragover', (e) => e.preventDefault())
addEventListener('drop', (e) => {
  e.preventDefault()
  const f = e.dataTransfer?.files[0]
  if (f) open(f, f.name)
})

const examples = $<HTMLSelectElement>('examples')
examples.addEventListener('change', async () => {
  const path = examples.value
  if (!path) return
  const res = await fetch(VENDOR + path)
  if (res.ok) open(await res.blob(), path.split('/').pop()!)
})

// Tabs
function showTab(name: string) {
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-tab]')) {
    b.setAttribute('aria-selected', String(b.dataset.tab === name))
  }
  $('tab-sketch').hidden = name !== 'sketch'
  $('tab-parts').hidden = name !== 'parts'
  if (name === 'parts') renderGallery()
}
for (const b of document.querySelectorAll<HTMLButtonElement>('[data-tab]')) {
  b.addEventListener('click', () => showTab(b.dataset.tab!))
}

// Parts gallery: raw breadboard SVGs as <img>, to eyeball how the library renders.
let parts: [string, PartInfo][] = []
const search = $<HTMLInputElement>('part-search')
search.addEventListener('input', () => renderGallery())

function renderGallery() {
  const q = search.value.trim().toLowerCase()
  const hits = parts.filter(
    ([id, p]) => !q || p.title.toLowerCase().includes(q) || p.family.toLowerCase().includes(q) || id.toLowerCase().includes(q),
  )
  $('part-count').textContent = `${hits.length} parts`
  const grid = $('part-grid')
  grid.replaceChildren(
    ...hits.slice(0, 300).map(([id, p]) => {
      const fig = document.createElement('figure')
      fig.title = `${p.title}\n${id}\n${p.bin} · ${p.fzp}`
      const img = document.createElement('img')
      img.loading = 'lazy'
      img.alt = p.title
      img.src = VENDOR + p.bb
      const cap = document.createElement('figcaption')
      cap.textContent = p.title
      fig.append(img, cap)
      return fig
    }),
  )
}

// Boot
Promise.all([loadIndex(), loadExamples()])
  .then(([index, list]) => {
    parts = Object.entries(index)
      .filter(([, p]) => p.bb && p.bin !== 'obsolete')
      .sort((a, b) => a[1].title.localeCompare(b[1].title))
    for (const path of list) examples.append(new Option(path.split('/').pop()!.replace(/\.fzz$/, ''), path))
    status.textContent = `${Object.keys(index).length} parts in library. Open a sketch to start.`
  })
  .catch((e: Error) => (status.textContent = e.message))
