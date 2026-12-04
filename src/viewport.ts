// Pan (drag), zoom (wheel / pinch / buttons) and click-to-select for an <svg>,
// done by editing its viewBox.

export interface ViewportEvents {
  /** Fired after every pan/zoom. `scale` is screen px per scene px. */
  change?: (scale: number, vb: { x: number; y: number; w: number; h: number }) => void
  /** A press and release without dragging. */
  click?: (target: Element, e: PointerEvent) => void
  /** False in embeds: plain scrolling scrolls the host page instead of panning. */
  scrollPans?: boolean
}

const MIN_SCALE = 0.05
const MAX_SCALE = 20

export class Viewport {
  private vb = { x: 0, y: 0, w: 1000, h: 1000 }
  private svg: SVGSVGElement
  private on: ViewportEvents

  constructor(svg: SVGSVGElement, on: ViewportEvents = {}) {
    this.svg = svg
    this.on = on
    svg.addEventListener('wheel', (e) => this.onWheel(e), { passive: false })
    svg.addEventListener('pointerdown', (e) => this.onDown(e))
    new ResizeObserver(() => this.apply()).observe(svg)
  }

  get scale() {
    const r = this.svg.getBoundingClientRect()
    return r.width ? r.width / this.vb.w : 1
  }

  /** Fit the given content box with some margin. */
  fit(box: { x: number; y: number; width: number; height: number }) {
    if (!box.width || !box.height) return
    // Keep ~60 screen px clear on every side, so nothing hides under the zoom controls.
    const r = this.svg.getBoundingClientRect()
    const scale = r.width && r.height ? Math.min((r.width - 120) / box.width, (r.height - 120) / box.height) : 1
    const m = Math.max(Math.max(box.width, box.height) * 0.04, 60 / Math.max(scale, 0.01))
    this.vb = { x: box.x - m, y: box.y - m, w: box.width + 2 * m, h: box.height + 2 * m }
    this.apply()
  }

  /** Zoom around the centre of the view (or a client point). */
  zoomBy(factor: number, clientX?: number, clientY?: number) {
    const r = this.svg.getBoundingClientRect()
    const target = Math.min(MAX_SCALE, Math.max(MIN_SCALE, this.scale * factor))
    const k = this.scale / target
    const p = this.toUser(clientX ?? r.left + r.width / 2, clientY ?? r.top + r.height / 2)
    this.vb = {
      x: p.x - (p.x - this.vb.x) * k,
      y: p.y - (p.y - this.vb.y) * k,
      w: this.vb.w * k,
      h: this.vb.h * k,
    }
    this.apply()
  }

  /** Set an absolute zoom, e.g. 1 for 100%. */
  zoomTo(scale: number) {
    this.zoomBy(scale / this.scale)
  }

  private apply() {
    // Keep the element's aspect ratio so zoom is uniform.
    const r = this.svg.getBoundingClientRect()
    if (!r.width || !r.height) return
    const aspect = r.width / r.height
    const { x, y, w, h } = this.vb
    let vw = w
    let vh = h
    if (w / h > aspect) vh = w / aspect
    else vw = h * aspect
    this.vb = { x: x - (vw - w) / 2, y: y - (vh - h) / 2, w: vw, h: vh }
    this.svg.setAttribute('viewBox', `${this.vb.x} ${this.vb.y} ${this.vb.w} ${this.vb.h}`)
    this.on.change?.(r.width / this.vb.w, this.vb)
  }

  private toUser(clientX: number, clientY: number) {
    const r = this.svg.getBoundingClientRect()
    return {
      x: this.vb.x + ((clientX - r.left) / r.width) * this.vb.w,
      y: this.vb.y + ((clientY - r.top) / r.height) * this.vb.h,
    }
  }

  private onWheel(e: WheelEvent) {
    const zoom = e.ctrlKey || e.metaKey
    if (!zoom && this.on.scrollPans === false) return // let the page scroll
    e.preventDefault()
    if (zoom) {
      // Pinch arrives as ctrl+wheel with small deltas; a mouse wheel with ⌘/Ctrl has big ones.
      this.zoomBy(Math.exp(-e.deltaY * (Math.abs(e.deltaY) < 30 ? 0.01 : 0.002)), e.clientX, e.clientY)
      return
    }
    // Scroll pans (Shift turns a vertical wheel into horizontal).
    const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1
    const dx = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX
    const dy = e.shiftKey && !e.deltaX ? 0 : e.deltaY
    this.pan(dx * k, dy * k)
  }

  pan(dxPx: number, dyPx: number) {
    const r = this.svg.getBoundingClientRect()
    this.vb.x += (dxPx / r.width) * this.vb.w
    this.vb.y += (dyPx / r.height) * this.vb.h
    this.apply()
  }

  private onDown(e: PointerEvent) {
    if (e.button !== 0 && e.button !== 1) return
    const target = e.target as Element
    const start = { x: e.clientX, y: e.clientY }
    let last = start
    let dragging = false
    this.svg.setPointerCapture(e.pointerId)

    const move = (ev: PointerEvent) => {
      if (!dragging && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) > 4) {
        dragging = true
        this.svg.classList.add('panning')
      }
      if (!dragging) return
      this.pan(last.x - ev.clientX, last.y - ev.clientY)
      last = { x: ev.clientX, y: ev.clientY }
    }
    const up = (ev: PointerEvent) => {
      this.svg.classList.remove('panning')
      this.svg.removeEventListener('pointermove', move)
      this.svg.removeEventListener('pointerup', up)
      this.svg.removeEventListener('pointercancel', up)
      if (!dragging && ev.type === 'pointerup') this.on.click?.(target, ev)
    }
    this.svg.addEventListener('pointermove', move)
    this.svg.addEventListener('pointerup', up)
    this.svg.addEventListener('pointercancel', up)
  }
}
