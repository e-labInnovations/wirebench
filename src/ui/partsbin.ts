// Left panel: search and browse the Fritzing parts library.
import { partImageUrl, type PartInfo } from '../library'

export const PART_MIME = 'application/x-wirebench-part'

const PAGE = 120

const zipObserver = new IntersectionObserver(
  (entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue
      const img = e.target as HTMLImageElement & { _part?: PartInfo }
      zipObserver.unobserve(img)
      if (img._part) partImageUrl(img._part).then((u) => (img.src = u))
    }
  },
  { rootMargin: '300px' },
)
function lazyZipImage(img: HTMLImageElement, p: PartInfo) {
  ;(img as HTMLImageElement & { _part?: PartInfo })._part = p
  zipObserver.observe(img)
}

/** Ignore leading symbols (`***Unproven***`, `#4`, `_h3`) and push untitled parts to the end. */
const sortKey = (title: string) => title.replace(/^[^\p{L}\p{N}]+/u, '') || '￿'

export type BinFilter = 'core' | 'contrib' | 'adafruit' | 'sparkfun' | 'seeed' | 'all' | 'mine'

export class PartsBin {
  private parts: [string, PartInfo][] = []
  private hits: [string, PartInfo][] = []
  private shown = 0
  private filter: BinFilter = 'core'
  private selected: string | null = null
  private grid: HTMLElement
  private count: HTMLElement
  private search: HTMLInputElement
  private sentinel = document.createElement('div')
  private onPick: (id: string, info: PartInfo) => void
  private root: HTMLElement

  constructor(root: HTMLElement, onPick: (id: string, info: PartInfo) => void) {
    this.onPick = onPick
    this.root = root
    this.grid = root.querySelector('.bin-grid')!
    this.count = root.querySelector('.bin-count')!
    this.search = root.querySelector('input[type=search]')!
    this.sentinel.className = 'bin-sentinel'

    this.search.addEventListener('input', () => this.refresh())
    for (const b of root.querySelectorAll<HTMLButtonElement>('[data-bin]')) {
      b.addEventListener('click', () => this.setFilter(b.dataset.bin as BinFilter))
    }
    // Render more tiles as the sentinel scrolls into view.
    new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) this.more()
    }, { root: this.grid, rootMargin: '400px' }).observe(this.sentinel)
  }

  setParts(index: Record<string, PartInfo>) {
    this.parts = Object.entries(index)
      .filter(([, p]) => p.bb && p.bin !== 'obsolete' && p.bin !== 'app')
      .sort((a, b) => sortKey(a[1].title).localeCompare(sortKey(b[1].title), undefined, { numeric: true }))
    const mine = this.parts.some(([, p]) => p.bin === 'mine')
    const chip = this.root.querySelector<HTMLButtonElement>('[data-bin="mine"]')
    if (chip) chip.hidden = !mine
    if (!mine && this.filter === 'mine') this.setFilter('core')
    this.refresh()
  }

  /** Switch the bin filter (e.g. to "mine" after an import). */
  setFilter(f: BinFilter) {
    this.filter = f
    for (const o of this.root.querySelectorAll('[data-bin]')) o.setAttribute('aria-pressed', String((o as HTMLElement).dataset.bin === f))
    this.refresh()
  }

  /** Select a part's tile (after importing it). */
  reveal(id: string) {
    this.selected = id
    for (const t of this.grid.querySelectorAll<HTMLElement>('.tile')) t.setAttribute('aria-pressed', String(t.dataset.id === id))
  }

  focusSearch() {
    this.search.focus()
    this.search.select()
  }

  private refresh() {
    const terms = this.search.value.toLowerCase().split(/\s+/).filter(Boolean)
    this.hits = this.parts.filter(([id, p]) => {
      if (this.filter !== 'all' && (p.bin === 'generated' ? 'core' : p.bin) !== this.filter) return false
      const hay = `${p.title} ${p.family} ${id}`.toLowerCase()
      return terms.every((t) => hay.includes(t))
    })
    this.count.textContent = `${this.hits.length.toLocaleString()} ${this.hits.length === 1 ? 'part' : 'parts'}`
    this.grid.replaceChildren()
    this.shown = 0
    if (!this.hits.length) {
      const p = document.createElement('p')
      p.className = 'bin-empty'
      p.textContent =
        this.filter === 'mine'
          ? 'No custom parts yet. Import a .fzpz part file, or drop one on the page.'
          : this.filter === 'all'
            ? 'No parts match.'
            : 'No parts match. Try “All” to include every bin.'
      this.grid.append(p)
      return
    }
    this.more()
  }

  private more() {
    if (this.shown >= this.hits.length) return
    const frag = document.createDocumentFragment()
    for (const [id, p] of this.hits.slice(this.shown, this.shown + PAGE)) {
      const b = document.createElement('button')
      b.className = 'tile'
      b.type = 'button'
      b.dataset.id = id
      b.title = `${p.title}\n${p.family || 'No family'}`
      b.setAttribute('aria-pressed', String(id === this.selected))
      const img = document.createElement('img')
      img.loading = 'lazy'
      img.decoding = 'async'
      img.alt = ''
      // Parts inside a .fzpz are unzipped on demand; only once the tile scrolls into view.
      if (p.fzpz) lazyZipImage(img, p)
      else partImageUrl(p).then((u) => (img.src = u))
      const cap = document.createElement('span')
      cap.textContent = p.title || 'Untitled part'
      b.append(img, cap)
      // Drag onto the board to place it.
      b.draggable = true
      b.addEventListener('dragstart', (e) => {
        e.dataTransfer?.setData(PART_MIME, id)
        e.dataTransfer?.setData('text/plain', p.title)
        if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy'
      })
      b.addEventListener('click', () => {
        this.selected = id
        for (const t of this.grid.querySelectorAll('.tile')) t.setAttribute('aria-pressed', String(t === b))
        this.onPick(id, p)
      })
      frag.append(b)
    }
    this.shown += PAGE
    this.grid.append(frag, this.sentinel)
  }

  clearSelection() {
    this.selected = null
    for (const t of this.grid.querySelectorAll('.tile')) t.setAttribute('aria-pressed', 'false')
  }
}
