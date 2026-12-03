import '@fontsource-variable/instrument-sans'
import './style.css'
import { loadExamples, loadIndex, VENDOR } from './library'
import { loadSketchFile, type Sketch } from './sketch'
import { renderBreadboard, type RenderResult } from './render'
import { Viewport } from './viewport'
import { DPI } from './partsvg'
import { hydrateIcons, icon } from './ui/icons'
import { initTheme, applyTheme } from './ui/theme'
import { Palette, type Command } from './ui/palette'
import { PartsBin } from './ui/partsbin'
import { Inspector } from './ui/inspector'
import { store } from './ui/store'

hydrateIcons()
initTheme()

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const stage = document.getElementById('stage') as unknown as SVGSVGElement
const layer = document.getElementById('layer') as unknown as SVGGElement
const selBox = document.getElementById('selection-box') as unknown as SVGRectElement
const canvas = $('canvas')
const status = $('status')
const isMac = /Mac|iPhone|iPad/.test(navigator.platform)
const MOD = isMac ? '⌘' : 'Ctrl+'
for (const k of document.querySelectorAll('.mod-k')) k.textContent = `${MOD}K`

// ---------- state ----------
let sketch: Sketch | null = null
let result: RenderResult | null = null
let selected: number | null = null

// ---------- canvas ----------
const zoomLevel = $('zoom-level')
const viewport = new Viewport(stage, {
  change(scale, vb) {
    zoomLevel.textContent = `${Math.round(scale * 100)}%`
    // Dot grid every 0.1 in, stepping up to 0.5 in when dots would crowd.
    const step = DPI * 0.1 * scale >= 7 ? DPI * 0.1 : DPI * 0.5
    const px = step * scale
    stage.style.backgroundSize = `${px}px ${px}px`
    stage.style.backgroundPosition = `${-((vb.x % step) * scale)}px ${-((vb.y % step) * scale)}px`
    placeSelection()
  },
  click(target) {
    const g = target.closest<SVGGElement>('#layer > .item')
    select(g ? Number(g.dataset.index) : null)
  },
})

stage.addEventListener('pointermove', (e) => {
  if (!sketch) return
  const m = stage.getScreenCTM()
  if (!m) return
  const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse())
  $('cursor').textContent = `${(p.x / DPI).toFixed(2)}, ${(p.y / DPI).toFixed(2)} in`
})
stage.addEventListener('pointerleave', () => ($('cursor').textContent = ''))

function fit() {
  if (layer.childElementCount) viewport.fit(layer.getBBox())
}

for (const b of document.querySelectorAll<HTMLButtonElement>('[data-zoom]')) {
  b.addEventListener('click', () => {
    const z = b.dataset.zoom
    if (z === 'in') viewport.zoomBy(1.25)
    else if (z === 'out') viewport.zoomBy(0.8)
    else fit()
  })
}
zoomLevel.addEventListener('click', () => viewport.zoomTo(1))

// ---------- selection ----------
const inspector = new Inspector($('inspector'))

function select(index: number | null) {
  selected = index
  for (const el of layer.querySelectorAll('.selected')) el.classList.remove('selected')
  if (index == null || !sketch) {
    selBox.setAttribute('visibility', 'hidden')
    if (sketch && result) inspector.showSketch(sketch, result)
    return
  }
  layer.querySelector(`[data-index="${index}"]`)?.classList.add('selected')
  bin.clearSelection()
  inspector.showItem(sketch.items[index], result?.info.get(index))
  placeSelection()
  if (isNarrow()) setPanel('inspector', true)
}

function placeSelection() {
  if (selected == null) return
  const g = layer.querySelector<SVGGraphicsElement>(`[data-index="${selected}"]`)
  const m = stage.getScreenCTM()
  if (!g || !m) return
  // Screen rect of the item -> scene coordinates.
  const r = g.getBoundingClientRect()
  const inv = m.inverse()
  const a = new DOMPoint(r.left, r.top).matrixTransform(inv)
  const b = new DOMPoint(r.right, r.bottom).matrixTransform(inv)
  const pad = 4 / viewport.scale
  selBox.setAttribute('x', String(a.x - pad))
  selBox.setAttribute('y', String(a.y - pad))
  selBox.setAttribute('width', String(b.x - a.x + 2 * pad))
  selBox.setAttribute('height', String(b.y - a.y + 2 * pad))
  selBox.setAttribute('rx', String(3 / viewport.scale))
  selBox.setAttribute('visibility', 'visible')
}

// ---------- opening sketches ----------
async function open(file: Blob, name: string) {
  setStatus(`Opening ${name}…`)
  try {
    const s = await loadSketchFile(file, name)
    const r = await renderBreadboard(s, layer)
    sketch = s
    result = r
    selected = null
    selBox.setAttribute('visibility', 'hidden')
    canvas.classList.add('has-sketch')
    $('empty').hidden = true
    document.querySelector<HTMLElement>('.zoom')!.hidden = false
    fit()
    inspector.showSketch(s, r)
    const title = name.replace(/\.fzz?$/i, '')
    document.title = `${title} – Wirebench`
    setStatus(
      `${title}: ${r.parts} parts and ${r.wires} wires` +
        (r.skipped.length ? `. ${r.skipped.length} not shown, see the inspector.` : ''),
    )
  } catch (e) {
    toast(`Couldn’t open ${name}. ${(e as Error).message}`)
    setStatus(sketch ? `Still showing ${sketch.name}.` : 'Ready.')
  }
}

async function openExample(path: string) {
  const res = await fetch(VENDOR + path)
  if (!res.ok) return toast(`Couldn’t load the example ${exampleName(path)}.`)
  await open(await res.blob(), path.split('/').pop()!)
}

const exampleName = (path: string) => path.split('/').pop()!.replace(/\.fzz$/, '').replace(/_/g, ' ')

const fileInput = $<HTMLInputElement>('file')
const pickFile = () => fileInput.click()
fileInput.addEventListener('change', () => {
  const f = fileInput.files?.[0]
  if (f) open(f, f.name)
  fileInput.value = ''
})
$('open-btn').addEventListener('click', pickFile)
$('empty-open').addEventListener('click', pickFile)

// Drag and drop anywhere on the page.
let dragDepth = 0
const dropHint = $('drop-hint')
addEventListener('dragenter', (e) => {
  if (!e.dataTransfer?.types.includes('Files')) return
  dragDepth++
  dropHint.hidden = false
})
addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1)
  if (!dragDepth) dropHint.hidden = true
})
addEventListener('dragover', (e) => e.preventDefault())
addEventListener('drop', (e) => {
  e.preventDefault()
  dragDepth = 0
  dropHint.hidden = true
  const f = e.dataTransfer?.files[0]
  if (f) open(f, f.name)
})

// ---------- panels ----------
type PanelName = 'bin' | 'inspector'
const narrowQuery = matchMedia('(max-width: 860px)')
const isNarrow = () => narrowQuery.matches
const workspace = $('workspace')

function setPanel(name: PanelName, open: boolean) {
  workspace.classList.toggle(`no-${name}`, !open)
  $(`toggle-${name}`).setAttribute('aria-pressed', String(open))
  if (isNarrow()) {
    // On small screens only one drawer at a time, over the canvas.
    if (open) setPanelQuiet(name === 'bin' ? 'inspector' : 'bin', false)
    $('scrim').hidden = workspace.classList.contains('no-bin') && workspace.classList.contains('no-inspector')
  } else {
    store.set(`panel:${name}`, open ? '1' : '0')
  }
  // The canvas changed size.
  requestAnimationFrame(placeSelection)
}
function setPanelQuiet(name: PanelName, open: boolean) {
  workspace.classList.toggle(`no-${name}`, !open)
  $(`toggle-${name}`).setAttribute('aria-pressed', String(open))
}
const panelOpen = (name: PanelName) => !workspace.classList.contains(`no-${name}`)

function initPanels() {
  for (const name of ['bin', 'inspector'] as PanelName[]) {
    const open = isNarrow() ? false : store.get(`panel:${name}`) !== '0'
    setPanelQuiet(name, open)
  }
  $('scrim').hidden = true
}
initPanels()
narrowQuery.addEventListener('change', initPanels)
$('toggle-bin').addEventListener('click', () => setPanel('bin', !panelOpen('bin')))
$('toggle-inspector').addEventListener('click', () => setPanel('inspector', !panelOpen('inspector')))
$('scrim').addEventListener('click', () => {
  setPanel('bin', false)
  setPanel('inspector', false)
})

// ---------- parts bin ----------
const bin = new PartsBin($('bin'), (id, info) => {
  select(null)
  inspector.showLibraryPart(id, info)
  if (isNarrow()) setPanel('inspector', true)
})

// ---------- command palette ----------
const palette = new Palette()
const openPalette = () => palette.open()
$('palette-btn').addEventListener('click', openPalette)
$('empty-examples').addEventListener('click', () => palette.open('example'))

function baseCommands(): Command[] {
  return [
    { id: 'open', label: 'Open a .fzz file', group: 'Actions', icon: 'open', hint: `${MOD}O`, run: pickFile },
    { id: 'fit', label: 'Fit sketch to screen', group: 'Actions', icon: 'fit', hint: 'F', run: fit },
    { id: 'bin', label: 'Show or hide the parts bin', group: 'Actions', icon: 'panelLeft', hint: 'B', run: () => setPanel('bin', !panelOpen('bin')) },
    { id: 'insp', label: 'Show or hide the inspector', group: 'Actions', icon: 'panelRight', hint: 'I', run: () => setPanel('inspector', !panelOpen('inspector')) },
    { id: 'find-part', label: 'Search the parts library', group: 'Actions', icon: 'part', hint: '/', run: findPart },
    { id: 'theme-system', label: 'Theme: match system', group: 'Theme', icon: 'system', run: () => applyTheme('system') },
    { id: 'theme-light', label: 'Theme: light', group: 'Theme', icon: 'light', run: () => applyTheme('light') },
    { id: 'theme-dark', label: 'Theme: dark', group: 'Theme', icon: 'dark', run: () => applyTheme('dark') },
  ]
}

function findPart() {
  setPanel('bin', true)
  bin.focusSearch()
}

// ---------- keyboard ----------
addEventListener('keydown', (e) => {
  const mod = isMac ? e.metaKey : e.ctrlKey
  if (mod && e.key.toLowerCase() === 'k') {
    e.preventDefault()
    openPalette()
    return
  }
  if (mod && e.key.toLowerCase() === 'o') {
    e.preventDefault()
    pickFile()
    return
  }
  const t = e.target as HTMLElement
  if (mod || e.altKey || t.closest('input, textarea, select, dialog')) return
  switch (e.key) {
    case 'f': fit(); break
    case '+': case '=': viewport.zoomBy(1.25); break
    case '-': case '_': viewport.zoomBy(0.8); break
    case '0': viewport.zoomTo(1); break
    case 'b': setPanel('bin', !panelOpen('bin')); break
    case 'i': setPanel('inspector', !panelOpen('inspector')); break
    case '/': e.preventDefault(); findPart(); break
    case 'Escape': select(null); break
    default: return
  }
})

// ---------- status + toast ----------
function setStatus(text: string) {
  status.textContent = text
}

let toastTimer = 0
function toast(text: string) {
  const t = $('toast')
  t.replaceChildren(icon('warning'), document.createTextNode(text))
  t.hidden = false
  clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => (t.hidden = true), 6000)
}

// ---------- empty state art ----------
{
  const holes = document.querySelector('.ea-holes')!
  for (let r = 0; r < 4; r++)
    for (let c = 0; c < 16; c++) {
      const h = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
      h.setAttribute('x', String(14 + c * 6))
      h.setAttribute('y', String(18 + r * 7 + (r > 1 ? 4 : 0)))
      h.setAttribute('width', '2.4')
      h.setAttribute('height', '2.4')
      holes.append(h)
    }
}

// ---------- boot ----------
const QUICK = ['Button', 'AnalogInputPot', 'Shift_Register', 'Melody']

Promise.all([loadIndex(), loadExamples()])
  .then(([index, examples]) => {
    bin.setParts(index)
    palette.setCommands([
      ...baseCommands(),
      ...examples.map<Command>((path) => ({
        id: path,
        label: exampleName(path),
        group: 'Fritzing examples',
        icon: 'board',
        run: () => openExample(path),
      })),
    ])
    const quick = $('quick')
    for (const name of QUICK) {
      const path = examples.find((p) => p.endsWith(`/${name}.fzz`))
      if (!path) continue
      const b = document.createElement('button')
      b.type = 'button'
      b.className = 'chip'
      b.textContent = exampleName(path)
      b.addEventListener('click', () => openExample(path))
      quick.append(b)
    }
    setStatus(`${Object.keys(index).length.toLocaleString()} parts ready. Open a sketch to start.`)
    const param = new URLSearchParams(location.search).get('example')
    const fromUrl = param && examples.find((p) => p.endsWith(`/${param}.fzz`))
    if (fromUrl) openExample(fromUrl)
  })
  .catch((e: Error) => {
    setStatus('The parts library didn’t load.')
    toast(e.message)
  })
