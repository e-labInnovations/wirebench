// The designer's preview: one view of the part (breadboard, schematic or PCB) that can be
// zoomed and panned, with a 0.1 in grid behind it and pin names on hover.
import { sanitize } from '../partsvg'
import { icon } from '../ui/icons'
import type { Pin } from './generate'

export type PreviewView = 'breadboard' | 'schematic' | 'pcb'

const DPI = 90 // 100% = Wirebench's canvas at 100%

export class PartPreview {
  readonly el: HTMLElement
  private viewport: HTMLElement
  private holder: HTMLElement
  private tip: HTMLElement
  private zoomLabel: HTMLButtonElement
  private ppi = DPI * 2
  private ox = 0
  private oy = 0
  private w = 1
  private h = 1
  private fitted = false
  private lastSize = ''
  private grid = true
  private dark = false
  view: PreviewView = 'breadboard'
  onView: (v: PreviewView) => void = () => {}

  constructor() {
    this.el = document.createElement('div')
    this.el.className = 'pv'

    const tabs = document.createElement('div')
    tabs.className = 'seg pv-tabs'
    for (const [v, label] of [['breadboard', 'Breadboard'], ['schematic', 'Schematic'], ['pcb', 'PCB']] as const) {
      const b = document.createElement('button')
      b.type = 'button'
      b.textContent = label
      b.dataset.view = v
      b.setAttribute('aria-pressed', String(v === this.view))
      b.addEventListener('click', () => {
        this.view = v
        for (const o of tabs.children) o.setAttribute('aria-pressed', String(o === b))
        this.fitted = false
        this.onView(v)
      })
      tabs.append(b)
    }

    this.viewport = document.createElement('div')
    this.viewport.className = 'pv-viewport grid'
    this.holder = document.createElement('div')
    this.holder.className = 'pv-holder'
    this.tip = document.createElement('div')
    this.tip.className = 'pv-tip'
    this.tip.hidden = true
    this.viewport.append(this.holder, this.tip)

    // Controls: zoom out, level (click = 100%), zoom in, fit, grid, background.
    const bar = document.createElement('div')
    bar.className = 'pv-bar'
    const btn = (name: Parameters<typeof icon>[0], title: string, run: () => void) => {
      const b = document.createElement('button')
      b.type = 'button'
      b.className = 'icon-btn'
      b.title = title
      b.setAttribute('aria-label', title)
      b.append(icon(name, 15))
      b.addEventListener('click', run)
      return b
    }
    this.zoomLabel = document.createElement('button')
    this.zoomLabel.type = 'button'
    this.zoomLabel.className = 'pv-zoom'
    this.zoomLabel.title = 'Actual size (100%)'
    this.zoomLabel.addEventListener('click', () => this.zoomTo(DPI))
    const gridBtn = btn('grid', 'Show or hide the 0.1 in grid', () => {
      this.grid = !this.grid
      this.viewport.classList.toggle('grid', this.grid)
      gridBtn.setAttribute('aria-pressed', String(this.grid))
    })
    gridBtn.setAttribute('aria-pressed', 'true')
    const bgBtn = btn('dark', 'Light or dark background', () => {
      this.dark = !this.dark
      this.viewport.classList.toggle('dark', this.dark)
      bgBtn.setAttribute('aria-pressed', String(this.dark))
    })
    bar.append(
      btn('minus', 'Zoom out', () => this.zoomBy(0.8)),
      this.zoomLabel,
      btn('plus', 'Zoom in', () => this.zoomBy(1.25)),
      btn('fit', 'Fit', () => this.fit()),
      document.createElement('span'),
      gridBtn,
      bgBtn,
    )
    bar.lastElementChild!.previousElementSibling!.previousElementSibling!.className = 'pv-sep'

    this.el.append(tabs, this.viewport, bar)
    this.wire()
    new ResizeObserver(() => (this.fitted ? this.layout() : this.fit())).observe(this.viewport)
  }

  /** Show a drawing (SVG text) of w × h inches, with its pins for hover names. */
  render(svgText: string, w: number, h: number, pins: Pin[]) {
    const doc = new DOMParser().parseFromString(svgText, 'image/svg+xml')
    const svg = doc.documentElement
    sanitize(svg)
    svg.setAttribute('width', '100%')
    svg.setAttribute('height', '100%')
    svg.setAttribute('preserveAspectRatio', 'none')
    this.holder.replaceChildren(document.importNode(svg, true))
    // Pins: hover shows "3 · ECHO".
    for (const p of pins) {
      const el = this.holder.querySelector<SVGElement>(`[id="connector${p.index}pin"]`)
      if (!el) continue
      el.classList.add('pv-pin')
      el.dataset.pin = `${p.index + 1} · ${p.name}`
    }
    // Refit when the board size changes; keep the zoom while editing otherwise.
    const size = `${this.view}:${w.toFixed(3)}x${h.toFixed(3)}`
    if (size !== this.lastSize) this.fitted = false
    this.lastSize = size
    this.w = w
    this.h = h
    if (this.fitted) this.layout()
    else this.fit()
  }

  private fit() {
    const r = this.viewport.getBoundingClientRect()
    if (!r.width || !r.height) return
    this.ppi = Math.max(10, Math.min((r.width - 48) / this.w, (r.height - 48) / this.h, DPI * 8))
    this.ox = (r.width - this.w * this.ppi) / 2
    this.oy = (r.height - this.h * this.ppi) / 2
    this.fitted = true
    this.layout()
  }

  private zoomTo(ppi: number, cx?: number, cy?: number) {
    const r = this.viewport.getBoundingClientRect()
    const x = cx ?? r.width / 2
    const y = cy ?? r.height / 2
    const k = Math.max(10, Math.min(DPI * 16, ppi)) / this.ppi
    this.ox = x - (x - this.ox) * k
    this.oy = y - (y - this.oy) * k
    this.ppi *= k
    this.fitted = true
    this.layout()
  }

  private zoomBy(f: number, cx?: number, cy?: number) {
    this.zoomTo(this.ppi * f, cx, cy)
  }

  private layout() {
    Object.assign(this.holder.style, {
      left: `${this.ox}px`,
      top: `${this.oy}px`,
      width: `${this.w * this.ppi}px`,
      height: `${this.h * this.ppi}px`,
    })
    // The grid is aligned with the drawing's corner, so pins land on the dots.
    const g = this.ppi / 10
    this.viewport.style.backgroundSize = `${g}px ${g}px`
    this.viewport.style.backgroundPosition = `${this.ox - g / 2}px ${this.oy - g / 2}px`
    this.zoomLabel.textContent = `${Math.round((this.ppi / DPI) * 100)}%`
  }

  private wire() {
    const vp = this.viewport
    vp.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault()
        const r = vp.getBoundingClientRect()
        this.zoomBy(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)), e.clientX - r.left, e.clientY - r.top)
      },
      { passive: false },
    )
    vp.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.button !== 1) return
      vp.setPointerCapture(e.pointerId)
      vp.classList.add('panning')
      let last = { x: e.clientX, y: e.clientY }
      const move = (ev: PointerEvent) => {
        this.ox += ev.clientX - last.x
        this.oy += ev.clientY - last.y
        last = { x: ev.clientX, y: ev.clientY }
        this.fitted = true
        this.layout()
      }
      const up = () => {
        vp.classList.remove('panning')
        vp.removeEventListener('pointermove', move)
        vp.removeEventListener('pointerup', up)
      }
      vp.addEventListener('pointermove', move)
      vp.addEventListener('pointerup', up)
    })
    vp.addEventListener('dblclick', () => this.fit())
    vp.addEventListener('pointermove', (e) => {
      const pin = (e.target as Element).closest?.<SVGElement>('.pv-pin')
      if (!pin || vp.classList.contains('panning')) {
        this.tip.hidden = true
        return
      }
      const r = vp.getBoundingClientRect()
      this.tip.textContent = pin.dataset.pin ?? ''
      this.tip.style.left = `${e.clientX - r.left + 12}px`
      this.tip.style.top = `${e.clientY - r.top + 12}px`
      this.tip.hidden = false
    })
    vp.addEventListener('pointerleave', () => (this.tip.hidden = true))
  }
}
