import '@fontsource-variable/instrument-sans'
import './style.css'
import { loadExamples, loadIndex, VENDOR } from './library'
import { emptySketch, loadSketchFile, type Sketch } from './sketch'
import { Scene } from './scene'
import { Editor } from './editor'
import { attachInteractions } from './interact'
import { saveSketch, serializeSketch } from './save'
import { bomCsv, bomHtml, bomRows, breadboardPng, breadboardSvg, download } from './export'
import { Viewport } from './viewport'
import { DPI } from './partsvg'
import { hydrateIcons, icon } from './ui/icons'
import { initTheme, applyTheme } from './ui/theme'
import { Palette, type Command } from './ui/palette'
import { PartsBin, PART_MIME } from './ui/partsbin'
import { Inspector } from './ui/inspector'
import { store } from './ui/store'
import { openMenu, type MenuEntry } from './ui/menu'
import { bestSwap, displayValue, formatOhms, isResistor, loadPropDefs, parseOhms, propOptions, xmlPropsFor } from './props'
import { addToIndex, removeFromIndex, type PartInfo } from './library'
import { hasUserSpec, importFzpz, removeUserPart, userSpecText } from './userparts'
import { Designer } from './designer/ui'
import { fzpzOf } from './designer/generate'
import type { PartSpec } from './designer/spec'
import { fetchRemote, kindOf, normalizeUrl } from './remote'
import { generatedOptions, generatedSwap, parseGenerated } from './generated'

hydrateIcons()

/** ?embed: a read-only breadboard viewer for iframes. */
const EMBED = new URLSearchParams(location.search).has('embed')
if (EMBED) {
  document.documentElement.classList.add('embed')
  // Don't touch the visitor's saved theme from inside someone else's page.
  const t = new URLSearchParams(location.search).get('theme')
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t
} else initTheme()

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const stage = document.getElementById('stage') as unknown as SVGSVGElement
const layer = document.getElementById('layer') as unknown as SVGGElement
const selBox = document.getElementById('selection-box') as unknown as SVGRectElement
const canvas = $('canvas')
const status = $('status')
const isMac = /Mac|iPhone|iPad/.test(navigator.platform)
const MOD = isMac ? '⌘' : 'Ctrl+'
for (const k of document.querySelectorAll('.mod-k')) k.textContent = `${MOD}K`

/** The half-size breadboard that new sketches start with (Fritzing's default). */
const STARTER_BREADBOARD = '0152b316-ca6e-11ee-a6fa-8be78db221f8BreadboardModuleID'

// ---------- state ----------
const scene = new Scene(layer)
let editor: Editor | null = null
let partIndex: Record<string, PartInfo> | null = null

/** A property picker changed: swap the selected part for the family member that matches. */
async function pickProp(name: string, value: string) {
  const ed = editor
  const it = ed?.item(ed.selected)
  if (!ed || it?.kind !== 'part' || !partIndex) return
  const target = bestSwap(partIndex, it.moduleIdRef, name, value)
  if (!target) return toast(`No part in this family has ${name} “${value}”.`)
  if (target !== it.moduleIdRef && !(await ed.swapPart(it.mi, target))) toast('That part couldn’t be loaded.')
}

// ---------- canvas ----------
const zoomLevel = $('zoom-level')
const viewport = new Viewport(stage, {
  scrollPans: !EMBED,
  change(scale, vb) {
    zoomLevel.textContent = `${Math.round(scale * 100)}%`
    // Dot grid every 0.1 in, stepping up to 0.5 in when dots would crowd.
    const step = DPI * 0.1 * scale >= 7 ? DPI * 0.1 : DPI * 0.5
    const px = step * scale
    stage.style.backgroundSize = `${px}px ${px}px`
    stage.style.backgroundPosition = `${-((vb.x % step) * scale)}px ${-((vb.y % step) * scale)}px`
    placeSelection()
    editor?.drawMarks()
  },
  click(target) {
    // Clicks on items are handled by the editor; this is a click on empty canvas.
    if (!target.closest('#layer > .item')) editor?.select(null)
  },
})
attachInteractions(stage, () => (EMBED ? null : editor), scene, () => viewport.scale, {
  contextMenu: (x, y, at, onItem) => openMenu(x, y, onItem ? itemMenu() : canvasMenu(at)),
})

function itemMenu(): MenuEntry[] {
  const ed = editor!
  const items = ed.selectedItems()
  const parts = items.filter((i) => i.kind === 'part')
  const locked = parts.length > 0 && parts.every((p) => p.kind === 'part' && p.locked)
  const n = items.length
  return [
    { label: 'Rotate 90° clockwise', kbd: 'R', icon: 'rotate', run: () => ed.rotateSelected(90), disabled: locked },
    { label: 'Rotate 90° counter-clockwise', kbd: '⇧R', run: () => ed.rotateSelected(-90), disabled: locked },
    { label: 'Flip horizontal', kbd: 'H', run: () => ed.flipSelected('h'), disabled: !ed.flippable('h').length },
    { label: 'Flip vertical', kbd: 'V', run: () => ed.flipSelected('v'), disabled: !ed.flippable('v').length },
    'sep',
    { label: 'Bring to front', kbd: `⇧${MOD}]`, run: () => ed.restack('front') },
    { label: 'Send to back', kbd: `⇧${MOD}[`, run: () => ed.restack('back') },
    ...(parts.length ? [{ label: locked ? 'Unlock' : 'Lock in place', kbd: `${MOD}L`, run: () => ed.toggleLock() } as MenuEntry] : []),
    'sep',
    { label: 'Cut', kbd: `${MOD}X`, run: () => ed.cut() },
    { label: 'Copy', kbd: `${MOD}C`, run: () => ed.copy() },
    { label: 'Duplicate', kbd: `${MOD}D`, run: () => ed.duplicate() },
    'sep',
    { label: n > 1 ? `Delete ${n} items` : 'Delete', kbd: '⌫', icon: 'trash', danger: true, run: () => ed.deleteSelected() },
  ]
}

function canvasMenu(at: { x: number; y: number }): MenuEntry[] {
  const ed = editor!
  return [
    { label: 'Paste here', kbd: `${MOD}V`, run: () => ed.paste(at), disabled: !ed.hasClipboard },
    { label: 'Add a note here', icon: 'note', run: () => ed.addNote(at) },
    { label: 'Select all', kbd: `${MOD}A`, run: () => ed.selectAll() },
    'sep',
    { label: 'Fit to screen', kbd: 'F', icon: 'fit', run: fit },
    { label: ed.curvy ? 'Curvy wires: on' : 'Curvy wires: off', icon: 'cable', run: () => ed.setCurvy(!ed.curvy) },
  ]
}

stage.addEventListener('pointermove', (e) => {
  if (!editor) return
  const p = editor.toScene(e)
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

// ---------- inspector + selection ----------
const inspector = new Inspector($('inspector'), {
  rotate: () => editor?.rotateSelected(),
  remove: () => editor?.deleteSelected(),
  flip: (axis) => editor?.flipSelected(axis),
  pickProp: (name, value) => pickProp(name, value),
  pickGenerated: async (name, value) => {
    const it = editor?.item(editor.selected)
    if (it?.kind !== 'part') return
    const target = generatedSwap(it.moduleIdRef, name, value)
    if (!target) return toast(`“${value}” isn’t a valid ${name.toLowerCase()}.`)
    await editor!.swapPart(it.mi, target)
  },
  removeUserPart: async (id) => {
    const inUse = editor?.sketch.items.some((i) => i.kind === 'part' && i.moduleIdRef === id)
    if (inUse && !confirm('This part is used in the open sketch. It stays there, but won’t be in the parts bin any more. Remove it?')) return
    await removeUserPart(id)
    removeFromIndex(id)
    if (partIndex) bin.setParts(partIndex)
    inspector.showNothing()
    setStatus('Removed from My parts.')
  },
  editUserPart: (id) => void editUserPart(id),
  canEditUserPart: (id) => hasUserSpec(id),
  setTitle: (title) => editor?.selected != null && editor.setTitle(editor.selected, title),
  setNoteText: (text) => editor?.selected != null && editor.setNoteText(editor.selected, text),
  setProp: (name, value) => {
    if (editor?.selected != null) editor.setProp(editor.selected, name, value)
  },
  lock: () => editor?.toggleLock(),
  wireColor: (hex) => editor?.setWireColor(hex),
  addPart: (id) => addPartAtCentre(id),
  setCurvy: (on) => editor?.setCurvy(on),
})

function showSelection(mi: number | null) {
  const ed = editor
  if (!ed) return
  const item = ed.item(mi)
  if (!item) {
    selBox.setAttribute('visibility', 'hidden')
    inspector.showSketch(ed.sketch, scene.skipped, ed.wireCount())
    return
  }
  bin.clearSelection()
  const many = ed.selectedItems()
  // A wire made of several pieces counts once: key each chain by its lowest modelIndex.
  const wholeWires = new Set(many.filter((i) => i.kind === 'wire').map((w) => Math.min(...ed.chainOf(w as never).map((x) => x.mi))))
  const count = many.filter((i) => i.kind !== 'wire').length + wholeWires.size
  if (count > 1) {
    inspector.showMulti(many, count, { flipH: ed.flippable('h').length > 0, flipV: ed.flippable('v').length > 0 })
    placeSelection()
    return
  }
  inspector.showItem(
    item,
    item.kind === 'part' ? scene.def(item) : undefined,
    scene.editable(item),
    item.kind === 'wire' ? { chain: ed.chainOf(item), curvy: ed.curvy } : undefined,
    item.kind === 'part' && partIndex
      ? {
          options: parseGenerated(item.moduleIdRef)
            ? []
            : propOptions(partIndex, item.moduleIdRef, new Map([...item.props].map(([k, v]) => [k, v.value]))),
          generated: generatedOptions(item.moduleIdRef),
          fritzing: xmlPropsFor(item.moduleIdRef).map((d) => {
            const fzp = Object.entries(partIndex![item.moduleIdRef]?.props ?? {}).find(([k]) => k.toLowerCase() === d.name.toLowerCase())?.[1]
            return {
              name: d.name,
              current: item.props.get(d.name.toLowerCase())?.value ?? fzp ?? displayValue(d, d.defaultValue),
              values: d.values.map((v) => [displayValue(d, v.value), displayValue(d, v.value)] as [string, string]),
              editable: d.editable,
            }
          }),
          resistance: isResistor(item.moduleIdRef)
            ? (() => {
                const raw = item.props.get('resistance')?.value ?? partIndex[item.moduleIdRef]?.props?.Resistance ?? '220'
                const ohms = parseOhms(raw)
                return ohms ? formatOhms(ohms) : raw
              })()
            : undefined,
        }
      : undefined,
  )
  placeSelection()
}

function placeSelection() {
  const nodes = (editor?.selectionMis() ?? []).map((mi) => scene.node(mi)).filter((n): n is SVGGElement => !!n)
  const m = stage.getScreenCTM()
  if (!nodes.length || !m) {
    selBox.setAttribute('visibility', 'hidden')
    return
  }
  // Screen rect of the selection (a wire may be several pieces) -> scene coordinates.
  const rs = nodes.map((n) => n.getBoundingClientRect())
  const inv = m.inverse()
  const a = new DOMPoint(Math.min(...rs.map((r) => r.left)), Math.min(...rs.map((r) => r.top))).matrixTransform(inv)
  const b = new DOMPoint(Math.max(...rs.map((r) => r.right)), Math.max(...rs.map((r) => r.bottom))).matrixTransform(inv)
  const pad = 4 / viewport.scale
  selBox.setAttribute('x', String(a.x - pad))
  selBox.setAttribute('y', String(a.y - pad))
  selBox.setAttribute('width', String(b.x - a.x + 2 * pad))
  selBox.setAttribute('height', String(b.y - a.y + 2 * pad))
  selBox.setAttribute('rx', String(3 / viewport.scale))
  selBox.setAttribute('visibility', 'visible')
}

/** Refresh everything that depends on the model: buttons, title, inspector. */
function refreshChrome() {
  const ed = editor
  $<HTMLButtonElement>('undo-btn').disabled = !ed?.canUndo
  $<HTMLButtonElement>('redo-btn').disabled = !ed?.canRedo
  $<HTMLButtonElement>('save-btn').disabled = !ed
  $<HTMLButtonElement>('export-btn').disabled = !ed
  if (!ed) return
  const title = ed.sketch.name.replace(/\.fzz?$/i, '')
  document.title = `${ed.dirty ? '• ' : ''}${title} – Wirebench`
  showSelection(ed.selected)
  const parts = ed.sketch.items.filter((i) => i.kind === 'part').length - scene.skipped.length
  const wires = ed.wireCount()
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`
  setStatus(`${title}${ed.dirty ? ' (unsaved)' : ''}: ${plural(parts, 'part')} and ${plural(wires, 'wire')}`)
}

// ---------- opening, new, saving ----------
async function showSketch(s: Sketch, opts: { fit?: boolean } = {}) {
  await scene.load(s)
  editor = new Editor(s, scene, stage, { change: refreshChrome, select: showSelection }, () => viewport.scale)
  canvas.classList.add('has-sketch')
  $('empty').hidden = true
  document.querySelector<HTMLElement>('.zoom')!.hidden = false
  if (opts.fit !== false) fit()
  editor.drawMarks()
  editor.select(null)
  refreshChrome()
  if (EMBED) {
    // "Open in Wirebench" opens the same sketch in the full editor.
    const params = new URLSearchParams(location.search)
    params.delete('embed')
    params.delete('theme')
    const a = $<HTMLAnchorElement>('embed-open')
    a.href = `${location.origin}${location.pathname}?${params}`
    a.hidden = false
    $('embed-msg').hidden = true
  }
}

function embedMessage(text: string) {
  const m = $('embed-msg')
  m.textContent = text
  m.hidden = false
}

function confirmDiscard() {
  return !editor?.dirty || confirm('You have unsaved changes. Discard them?')
}

async function open(file: Blob, name: string) {
  if (!EMBED && !confirmDiscard()) return
  sketchUrl = null
  currentExample = null
  setStatus(`Opening ${name}…`)
  try {
    const s = await loadSketchFile(file, name)
    await showSketch(s)
    if (scene.skipped.length) setStatus(`${status.textContent}. ${scene.skipped.length} not shown, see the inspector.`)
  } catch (e) {
    toast(`Couldn’t open ${name}. ${(e as Error).message}`)
    setStatus(editor ? `Still showing ${editor.sketch.name}.` : 'Ready.')
  }
}

async function newSketch() {
  if (!confirmDiscard()) return
  const s = emptySketch('Untitled.fzz')
  await showSketch(s, { fit: false })
  const bb = await editor!.addPart(STARTER_BREADBOARD, { x: 0, y: 0 })
  if (bb) {
    editor!.select(null)
    fit()
  }
  // A fresh sketch has nothing to undo back to, and nothing unsaved yet.
  editor!.resetHistory()
}

async function save() {
  const ed = editor
  if (!ed) return
  try {
    const blob = await saveSketch(ed.sketch, scene)
    const name = /\.fzz$/i.test(ed.sketch.name) ? ed.sketch.name : `${ed.sketch.name.replace(/\.fz$/i, '')}.fzz`
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = name
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
    ed.dirty = false
    refreshChrome()
    setStatus(`Saved ${name}.`)
  } catch (e) {
    toast(`Couldn’t save. ${(e as Error).message}`)
  }
}

function addNoteAtCentre() {
  if (!editor) return
  const r = stage.getBoundingClientRect()
  editor.addNote(editor.toScene({ clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }))
}

// ---------- custom parts ----------
async function importParts(files: File[]) {
  let last: string | null = null
  for (const f of files) {
    try {
      const def = await importFzpz(f, f.name)
      addToIndex(def)
      last = def.moduleId
      setStatus(`Added “${def.title}” to My parts.`)
    } catch (e) {
      toast(`Couldn’t import ${f.name}. ${(e as Error).message}`)
    }
  }
  if (!last || !partIndex) return
  bin.setParts(partIndex)
  bin.setFilter('mine')
  bin.reveal(last)
  setPanel('bin', true)
  inspector.showLibraryPart(last, partIndex[last], !!editor)
}
// ---------- part designer ----------
const designer = new Designer({
  async save(spec: PartSpec) {
    const { blob, id, name } = await fzpzOf(spec)
    spec.id = id // later edits update this same part
    const def = await importFzpz(new File([blob], name), name)
    addToIndex(def)
    if (partIndex) bin.setParts(partIndex)
    bin.setFilter('mine')
    bin.reveal(def.moduleId)
    // Parts already placed in the open sketch pick up the new drawing.
    if (editor && scene.sketch?.defs.has(def.moduleId)) {
      scene.sketch.defs.set(def.moduleId, def)
      scene.redrawAll()
      editor.drawMarks()
    }
    setPanel('bin', true)
    if (partIndex) inspector.showLibraryPart(def.moduleId, partIndex[def.moduleId], !!editor)
    setStatus(`Saved “${def.title}” to My parts.`)
  },
  async download(spec: PartSpec) {
    const { blob, name } = await fzpzOf(spec)
    download(blob, name)
  },
})

async function editUserPart(id: string) {
  const text = await userSpecText(id)
  if (!text) return toast('This part wasn’t made with the part designer, so it can’t be edited there.')
  designer.open(JSON.parse(text))
}

const partFile = $<HTMLInputElement>('part-file')
$('import-part').addEventListener('click', (e) => {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
  openMenu(r.left, r.bottom + 4, [
    { label: 'Design a part…', icon: 'design', run: () => designer.open() },
    { label: 'Design a part with an AI…', run: () => designer.open(undefined, 'ai') },
    'sep',
    { label: 'From a file…', icon: 'upload', run: () => partFile.click() },
    { label: 'From a link…', icon: 'link', run: () => openLinkDialog('part') },
  ])
})

// ---------- links ----------
/** The link the open sketch came from, for "Copy link". */
let sketchUrl: string | null = null
const linkDialog = $<HTMLDialogElement>('link-dialog')
const linkInput = $<HTMLInputElement>('link-url')
const linkError = $('link-error')

function openLinkDialog(kind: 'part' | 'sketch') {
  $('link-title').textContent = kind === 'part' ? 'Import a part from a link' : 'Open a sketch from a link'
  $('link-go').textContent = kind === 'part' ? 'Import' : 'Open'
  linkError.hidden = true
  linkInput.value = ''
  linkDialog.showModal()
  linkInput.focus()
}

$('link-form').addEventListener('submit', async (e) => {
  if ((e as SubmitEvent).submitter?.getAttribute('value') !== 'go') return
  e.preventDefault()
  const go = $<HTMLButtonElement>('link-go')
  go.disabled = true
  linkError.hidden = true
  try {
    await loadFromLink(linkInput.value)
    linkDialog.close()
  } catch (err) {
    linkError.textContent = (err as Error).message
    linkError.hidden = false
  } finally {
    go.disabled = false
  }
})

/** Fetch a link and import it as a part or open it as a sketch, whichever it is. */
async function loadFromLink(input: string) {
  setStatus('Downloading…')
  const file = await fetchRemote(input)
  const kind = await kindOf(file)
  if (kind === 'part') await importParts([new File([file.blob], file.name)])
  else if (kind === 'sketch') {
    await open(file.blob, file.name)
    sketchUrl = file.url.href
  } else throw new Error('That link isn’t a Fritzing part (.fzpz) or sketch (.fzz).')
}

/** A link that opens the current sketch in Wirebench (only for sketches opened from a link). */
function copyOpenLink() {
  if (!sketchUrl) return toast('Only sketches opened from a link can be shared as a link. Save the file and share it instead.')
  const link = `${location.origin}${location.pathname}?open=${encodeURIComponent(sketchUrl)}`
  navigator.clipboard.writeText(link).then(
    () => setStatus('Link copied. Anyone can open this sketch in Wirebench with it.'),
    () => toast(link),
  )
}
partFile.addEventListener('change', () => {
  importParts([...(partFile.files ?? [])])
  partFile.value = ''
})

// ---------- keyboard shortcuts panel ----------
const keysDialog = $<HTMLDialogElement>('keys-dialog')
function openShortcuts() {
  const M = isMac ? '⌘' : 'Ctrl'
  const S = isMac ? '⇧' : 'Shift'
  const k = (...keys: string[]) => keys.map((x) => `<kbd>${x}</kbd>`).join(' ')
  const groups: [string, [string, string][]][] = [
    ['File', [
      ['New sketch', 'from the toolbar'],
      ['Open', k(M, 'O')],
      ['Save', k(M, 'S')],
      ['Copy image', k(S, M, 'C')],
      ['Search examples and actions', k(M, 'K')],
    ]],
    ['Edit', [
      ['Undo', k(M, 'Z')],
      ['Redo', `${k(S, M, 'Z')} or ${k(M, 'Y')}`],
      ['Cut, copy, paste', `${k(M, 'X')} ${k(M, 'C')} ${k(M, 'V')}`],
      ['Duplicate', k(M, 'D')],
      ['Select all', k(M, 'A')],
      ['Delete', `${k('Delete')} or ${k('Backspace')}`],
      ['Clear selection', k('Esc')],
    ]],
    ['Arrange', [
      ['Rotate 90°', `${k('R')} (${k(S, 'R')} the other way)`],
      ['Flip', `${k('H')} ${k('V')}`],
      ['Nudge', `arrow keys (${k(S)} for 1 in)`],
      ['Bring to front, send to back', `${k(S, M, ']')} ${k(S, M, '[')}`],
      ['Lock in place', k(M, 'L')],
    ]],
    ['Wires', [
      ['Add a bendpoint', 'drag a wire’s middle'],
      ['Curve a wire', `${k(M)} + drag`],
      ['Move a wire segment', `${k(isMac ? '⌥' : 'Alt')} + drag`],
      ['Remove a bendpoint', 'double-click it'],
    ]],
    ['View', [
      ['Pan', `scroll, ${k('Space')} + drag, or middle-drag`],
      ['Zoom', `pinch or ${k(M)} + scroll, ${k('+')} ${k('-')}`],
      ['Fit to screen, 100%', `${k('F')} ${k('0')}`],
      ['Parts bin, inspector', `${k('B')} ${k('I')}`],
      ['Search parts', k('/')],
      ['This list', k('?')],
    ]],
  ]
  $('keys-grid').innerHTML = groups
    .map(([g, rows]) => `<section><h3>${g}</h3><dl>${rows.map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join('')}</dl></section>`)
    .join('')
  keysDialog.showModal()
}
$('keys-btn').addEventListener('click', openShortcuts)
keysDialog.addEventListener('click', (e) => {
  if (e.target === keysDialog) keysDialog.close()
})

// ---------- about ----------
const about = $<HTMLDialogElement>('about')
const openAbout = () => about.showModal()
$('about-btn').addEventListener('click', openAbout)
about.addEventListener('click', (e) => {
  if (e.target === about) about.close()
})

// ---------- export ----------
const baseName = () => (editor?.sketch.name ?? 'Untitled').replace(/\.fzz?$/i, '')

/** PNG scale: 1x is the breadboard's size at 100% zoom (90 dpi). */
const SCALES = ['1x', '2x', '3x', '4x']
let pngScale = SCALES.includes(store.get('pngScale') ?? '') ? store.get('pngScale')! : '2x'
const pngDpi = () => DPI * Number.parseInt(pngScale, 10)

/** Pixel size of the PNG at the current scale, for the menu label. */
function pngSize() {
  if (!layer.childElementCount) return ''
  const b = layer.getBBox()
  const k = Number.parseInt(pngScale, 10)
  const m = 0.2 * DPI
  return `${Math.round((b.width + m) * k)} × ${Math.round((b.height + m) * k)} px`
}

async function exportAs(kind: 'png' | 'svg' | 'bomHtml' | 'bomCsv') {
  const ed = editor
  if (!ed) return
  try {
    if (kind === 'svg') download(new Blob([breadboardSvg(layer).svg], { type: 'image/svg+xml' }), `${baseName()}_breadboard.svg`)
    else if (kind === 'png') {
      setStatus('Rendering image…')
      download(await breadboardPng(layer, pngDpi()), `${baseName()}_breadboard${pngScale === '1x' ? '' : `@${pngScale}`}.png`)
    } else {
      const rows = bomRows(ed.sketch, scene)
      if (kind === 'bomCsv') download(new Blob([bomCsv(rows)], { type: 'text/csv' }), `${baseName()}_parts.csv`)
      else download(new Blob([bomHtml(baseName(), rows)], { type: 'text/html' }), `${baseName()}_parts.html`)
    }
    setStatus('Exported.')
  } catch (e) {
    toast(`Couldn’t export. ${(e as Error).message}`)
  }
}

/** Put the breadboard on the clipboard as a PNG, ready to paste into a chat or a doc. */
async function copyImage() {
  if (!editor) return
  try {
    // Pass a promise so Safari keeps the click's permission while the image renders.
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': breadboardPng(layer, pngDpi()) })])
    setStatus(`Image copied at ${pngScale}. Paste it into a chat, a doc or slides.`)
  } catch {
    toast('This browser won’t copy images. Use Export → PNG instead.')
  }
}

async function copySvg() {
  if (!editor) return
  try {
    await navigator.clipboard.writeText(breadboardSvg(layer).svg)
    setStatus('SVG code copied.')
  } catch {
    toast('Couldn’t copy to the clipboard.')
  }
}

let exportMenuAt = { x: 0, y: 0 }
function showExportMenu() {
  openMenu(exportMenuAt.x, exportMenuAt.y, exportMenu())
}

function exportMenu(): MenuEntry[] {
  return [
    {
      choice: 'Image scale',
      options: SCALES,
      value: pngScale,
      pick: (v) => {
        pngScale = v
        store.set('pngScale', v)
        showExportMenu() // refresh the size shown below
      },
    },
    { label: `Copy image (${pngScale})`, icon: 'copy', kbd: `⇧${MOD}C`, run: copyImage },
    { label: `Download PNG (${pngSize()})`, icon: 'image', run: () => exportAs('png') },
    'sep',
    { label: 'Copy SVG code', run: copySvg },
    { label: 'Download SVG', run: () => exportAs('svg') },
    'sep',
    { label: 'Parts list (HTML, printable)', icon: 'sheet', run: () => exportAs('bomHtml') },
    { label: 'Parts list (CSV, for spreadsheets)', run: () => exportAs('bomCsv') },
    'sep',
    { label: 'Embed in a web page…', icon: 'code', run: openEmbed },
  ]
}

// ---------- embed ----------
const embedDialog = $<HTMLDialogElement>('embed-dialog')
const embedUrl = $<HTMLInputElement>('embed-url')
const embedCode = $<HTMLTextAreaElement>('embed-code')
const appBase = () => `${location.origin}${location.pathname}`

/** The viewer link for the dialog's current settings, or null without a sketch link. */
function embedSrc(): string | null {
  const params = new URLSearchParams()
  params.set('embed', '')
  const link = embedUrl.value.trim()
  if (link.startsWith('example:')) params.set('example', link.slice(8))
  else if (link) {
    try {
      params.set('open', normalizeUrl(link).href)
    } catch {
      return null
    }
  } else return null
  const theme = $<HTMLSelectElement>('embed-theme').value
  if (theme) params.set('theme', theme)
  return `${appBase()}?${params.toString().replace('embed=&', 'embed&')}`
}

function refreshEmbed() {
  const src = embedSrc()
  const name = (editor?.sketch.name ?? 'sketch').replace(/\.fzz?$/i, '').replace(/"/g, '')
  embedCode.value = src
    ? `<iframe src="${src}" title="${name} breadboard (Wirebench)" width="100%" height="${$<HTMLSelectElement>('embed-height').value}" style="border:1px solid #dde1e8;border-radius:8px" loading="lazy" allow="fullscreen"></iframe>`
    : ''
  for (const id of ['embed-copy', 'embed-copy-link', 'embed-preview-btn']) $<HTMLButtonElement>(id).disabled = !src
}

function openEmbed() {
  const note = $('embed-note')
  if (currentExample) {
    embedUrl.value = `example:${currentExample}`
    note.textContent = 'This is one of Fritzing’s examples, so it embeds by name.'
  } else if (sketchUrl) {
    embedUrl.value = sketchUrl
    note.textContent = 'This sketch was opened from a link, so it can be embedded as it is online.'
  } else {
    embedUrl.value = ''
    note.textContent =
      'The sketch needs to be online. Save it, put the .fzz on GitHub (or any site that allows downloads), and paste its link here. Unsaved changes aren’t included.'
  }
  $('embed-preview').replaceChildren()
  refreshEmbed()
  embedDialog.showModal()
  if (!embedUrl.value) embedUrl.focus()
}

for (const id of ['embed-url', 'embed-height', 'embed-theme']) $(id).addEventListener('input', refreshEmbed)
$('embed-close').addEventListener('click', () => embedDialog.close())
$('embed-copy').addEventListener('click', () =>
  navigator.clipboard.writeText(embedCode.value).then(() => setStatus('Embed code copied.'), () => embedCode.select()),
)
$('embed-copy-link').addEventListener('click', () => {
  const src = embedSrc()
  if (src) navigator.clipboard.writeText(src.replace('?embed&', '?')).then(() => setStatus('Link copied.'))
})
$('embed-preview-btn').addEventListener('click', () => {
  const src = embedSrc()
  if (!src) return
  const f = document.createElement('iframe')
  f.src = src
  f.title = 'Embed preview'
  $('embed-preview').replaceChildren(f)
})

$('export-btn').addEventListener('click', (e) => {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
  exportMenuAt = { x: r.left, y: r.bottom + 4 }
  showExportMenu()
})

async function addPartAtCentre(id: string) {
  if (!editor) await newSketch()
  if (!editor) return
  const r = stage.getBoundingClientRect()
  const p = editor.toScene({ clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 })
  const added = await editor.addPart(id, p)
  if (!added) toast('That part has no breadboard image, so it can’t be placed yet.')
  if (isNarrow()) setPanel('bin', false)
}

addEventListener('beforeunload', (e) => {
  if (!EMBED && editor?.dirty) e.preventDefault()
})

async function openExample(path: string) {
  const res = await fetch(VENDOR + path)
  if (!res.ok) return toast(`Couldn’t load the example ${exampleName(path)}.`)
  await open(await res.blob(), path.split('/').pop()!)
  currentExample = path.split('/').pop()!.replace(/\.fzz$/, '')
}

/** The built-in example that's open, if any (embeddable by name). */
let currentExample: string | null = null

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
$('new-btn').addEventListener('click', newSketch)
$('empty-new').addEventListener('click', newSketch)
$('save-btn').addEventListener('click', save)
$('undo-btn').addEventListener('click', () => editor?.undo())
$('redo-btn').addEventListener('click', () => editor?.redo())

// Drag and drop: .fzz files anywhere, library parts onto the board.
let dragDepth = 0
const dropHint = $('drop-hint')
const isFileDrag = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files')
const isPartDrag = (e: DragEvent) => !!e.dataTransfer?.types.includes(PART_MIME)
addEventListener('dragenter', (e) => {
  if (!isFileDrag(e)) return
  dragDepth++
  dropHint.hidden = false
})
addEventListener('dragleave', (e) => {
  if (!isFileDrag(e)) return
  dragDepth = Math.max(0, dragDepth - 1)
  if (!dragDepth) dropHint.hidden = true
})
addEventListener('dragover', (e) => {
  e.preventDefault()
  if (e.dataTransfer && (isPartDrag(e) || isFileDrag(e))) e.dataTransfer.dropEffect = 'copy'
})
addEventListener('drop', async (e) => {
  e.preventDefault()
  dragDepth = 0
  dropHint.hidden = true
  const partId = e.dataTransfer?.getData(PART_MIME)
  if (partId) {
    if (!(e.target as Element).closest?.('#canvas')) return
    if (!editor) await newSketch()
    const added = await editor!.addPart(partId, editor!.toScene(e))
    if (!added) toast('That part has no breadboard image, so it can’t be placed yet.')
    return
  }
  const files = [...(e.dataTransfer?.files ?? [])]
  const parts = files.filter((f) => /\.fzpz$/i.test(f.name))
  if (parts.length) return importParts(parts)
  const f = files[0]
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
  editor?.select(null)
  inspector.showLibraryPart(id, info, !!editor)
  if (isNarrow()) setPanel('inspector', true)
})

// ---------- command palette ----------
const palette = new Palette()
const openPalette = () => palette.open()
$('palette-btn').addEventListener('click', openPalette)
$('empty-examples').addEventListener('click', () => palette.open('example'))

function baseCommands(): Command[] {
  return [
    { id: 'new', label: 'New sketch', group: 'Actions', icon: 'newFile', run: newSketch },
    { id: 'open', label: 'Open a .fzz file', group: 'Actions', icon: 'open', hint: `${MOD}O`, run: pickFile },
    { id: 'save', label: 'Save as .fzz', group: 'Actions', icon: 'save', hint: `${MOD}S`, run: save },
    { id: 'copy-image', label: 'Copy breadboard image', group: 'Export', icon: 'copy', hint: `⇧${MOD}C`, run: copyImage },
    { id: 'embed', label: 'Embed in a web page', group: 'Export', icon: 'code', run: openEmbed },
    { id: 'export-png', label: 'Download breadboard image (PNG)', group: 'Export', icon: 'image', run: () => exportAs('png') },
    { id: 'export-svg', label: 'Export breadboard image (SVG)', group: 'Export', icon: 'image', run: () => exportAs('svg') },
    { id: 'export-bom', label: 'Export parts list (HTML)', group: 'Export', icon: 'sheet', run: () => exportAs('bomHtml') },
    { id: 'export-csv', label: 'Export parts list (CSV)', group: 'Export', icon: 'sheet', run: () => exportAs('bomCsv') },
    { id: 'undo', label: 'Undo', group: 'Actions', icon: 'undo', hint: `${MOD}Z`, run: () => editor?.undo() },
    { id: 'redo', label: 'Redo', group: 'Actions', icon: 'redo', hint: `⇧${MOD}Z`, run: () => editor?.redo() },
    { id: 'note', label: 'Add a note', group: 'Actions', icon: 'note', run: () => addNoteAtCentre() },
    { id: 'curvy', label: 'Curvy wires: turn on or off', group: 'Actions', icon: 'cable', run: () => editor?.setCurvy(!editor.curvy) },
    { id: 'fit', label: 'Fit sketch to screen', group: 'Actions', icon: 'fit', hint: 'F', run: fit },
    { id: 'bin', label: 'Show or hide the parts bin', group: 'Actions', icon: 'panelLeft', hint: 'B', run: () => setPanel('bin', !panelOpen('bin')) },
    { id: 'insp', label: 'Show or hide the inspector', group: 'Actions', icon: 'panelRight', hint: 'I', run: () => setPanel('inspector', !panelOpen('inspector')) },
    { id: 'design-part', label: 'Design a new part', group: 'Actions', icon: 'design', run: () => designer.open() },
    { id: 'design-part-ai', label: 'Design a part with an AI', group: 'Actions', icon: 'design', run: () => designer.open(undefined, 'ai') },
    { id: 'import-part', label: 'Import a custom part (.fzpz)', group: 'Actions', icon: 'upload', run: () => partFile.click() },
    { id: 'import-part-link', label: 'Import a part from a link', group: 'Actions', icon: 'link', run: () => openLinkDialog('part') },
    { id: 'open-link', label: 'Open a sketch from a link', group: 'Actions', icon: 'link', run: () => openLinkDialog('sketch') },
    { id: 'copy-link', label: 'Copy an “Open in Wirebench” link', group: 'Actions', icon: 'link', run: copyOpenLink },
    { id: 'find-part', label: 'Search the parts library', group: 'Actions', icon: 'part', hint: '/', run: findPart },
    { id: 'keys', label: 'Keyboard shortcuts', group: 'Help', icon: 'command', hint: '?', run: openShortcuts },
    { id: 'about', label: 'About Wirebench and credits', group: 'Help', icon: 'info', run: openAbout },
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
  if (EMBED) {
    if (e.key === 'f') fit()
    else if (e.key === '+' || e.key === '=') viewport.zoomBy(1.25)
    else if (e.key === '-') viewport.zoomBy(0.8)
    else if (e.key === '0') viewport.zoomTo(1)
    return
  }
  const mod = isMac ? e.metaKey : e.ctrlKey
  const key = e.key.toLowerCase()
  const t = e.target as HTMLElement
  const typing = !!t.closest('input, textarea, select, [contenteditable]')
  if (mod && key === 'k') return e.preventDefault(), openPalette()
  if (mod && key === 'o') return e.preventDefault(), pickFile()
  if (mod && key === 's') return e.preventDefault(), save()
  if (typing || t.closest('dialog')) return
  if (mod && key === 'z') return e.preventDefault(), e.shiftKey ? editor?.redo() : editor?.undo()
  if (mod && key === 'y') return e.preventDefault(), editor?.redo()
  if (mod && key === 'a') return e.preventDefault(), editor?.selectAll()
  if (mod && e.shiftKey && key === 'c') return e.preventDefault(), void copyImage()
  if (mod && key === 'c') return void editor?.copy()
  if (mod && key === 'x') return e.preventDefault(), editor?.cut()
  if (mod && key === 'v') return e.preventDefault(), editor?.paste()
  if (mod && key === 'd') return e.preventDefault(), editor?.duplicate()
  if (mod && key === 'l') return e.preventDefault(), editor?.toggleLock()
  if (mod && e.shiftKey && (e.code === 'BracketRight' || e.code === 'BracketLeft')) {
    return e.preventDefault(), editor?.restack(e.code === 'BracketRight' ? 'front' : 'back')
  }
  if (mod || e.altKey) return
  const step = e.shiftKey ? DPI : DPI * 0.1
  switch (e.key) {
    case 'f': fit(); break
    case '+': case '=': viewport.zoomBy(1.25); break
    case '-': case '_': viewport.zoomBy(0.8); break
    case '0': viewport.zoomTo(1); break
    case 'b': setPanel('bin', !panelOpen('bin')); break
    case 'i': setPanel('inspector', !panelOpen('inspector')); break
    case 'r': case 'R': editor?.rotateSelected(e.shiftKey ? -90 : 90); break
    case 'h': case 'H': editor?.flipSelected('h'); break
    case 'v': case 'V': editor?.flipSelected('v'); break
    case 'Delete': case 'Backspace': editor?.deleteSelected(); break
    case 'ArrowLeft': editor?.nudge(-step, 0); break
    case 'ArrowRight': editor?.nudge(step, 0); break
    case 'ArrowUp': editor?.nudge(0, -step); break
    case 'ArrowDown': editor?.nudge(0, step); break
    case '/': findPart(); break
    case '?': openShortcuts(); break
    case 'Escape': editor?.select(null); break
    default: return
  }
  e.preventDefault()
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

Promise.all([loadIndex(), loadExamples(), loadPropDefs()])
  .then(([index, examples]) => {
    partIndex = index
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
    setStatus(`${Object.keys(index).length.toLocaleString()} parts ready. Start a new sketch or open one.`)
    const params = new URLSearchParams(location.search)
    const param = params.get('example')
    const fromUrl = param && examples.find((p) => p.endsWith(`/${param}.fzz`))
    if (fromUrl) openExample(fromUrl)
    else if (params.get('open')) {
      if (EMBED) embedMessage('Loading the breadboard…')
      loadFromLink(params.get('open')!).catch((e: Error) =>
        EMBED ? embedMessage(`Couldn’t load this breadboard. ${e.message}`) : toast(`Couldn’t open that link. ${e.message}`),
      )
    } else if (EMBED) embedMessage('Nothing to show: this embed has no sketch link.')
    else if (params.get('part')) {
      // Importing keeps the part in this browser, so ask first.
      const link = params.get('part')!
      let host = link
      try {
        host = normalizeUrl(link).hostname
      } catch {
        /* shown as given */
      }
      if (confirm(`Add the part from ${host} to My parts?`)) {
        loadFromLink(link).catch((e: Error) => toast(`Couldn’t import that part. ${e.message}`))
      }
    } else if (params.has('new')) newSketch()
  })
  .catch((e: Error) => {
    setStatus('The parts library didn’t load.')
    toast(e.message)
  })

// For automated checks in the browser.
Object.assign(window, {
  wirebench: {
    get editor() { return editor },
    scene, save, newSketch,
    serialize: () => editor && serializeSketch(editor.sketch, scene),
    saveBlob: () => editor && saveSketch(editor.sketch, scene),
    index: () => partIndex,
    exportSvg: () => breadboardSvg(layer).svg,
    exportPng: async (dpi: number) => { const b = await breadboardPng(layer, dpi); return b.size },
    bom: () => editor && bomHtml(baseName(), bomRows(editor.sketch, scene)),
    bomCsv: () => editor && bomCsv(bomRows(editor.sketch, scene)),
  },
})
