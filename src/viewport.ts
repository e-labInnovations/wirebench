// Pan (drag) and zoom (wheel / pinch) for an <svg> by editing its viewBox.

export class Viewport {
  private vb = { x: 0, y: 0, w: 1000, h: 1000 }

  private svg: SVGSVGElement

  constructor(svg: SVGSVGElement) {
    this.svg = svg
    svg.addEventListener('wheel', (e) => this.onWheel(e), { passive: false })
    svg.addEventListener('pointerdown', (e) => this.onDown(e))
    new ResizeObserver(() => this.apply()).observe(svg)
  }

  /** Fit the given content box with some margin. */
  fit(box: DOMRect | SVGRect) {
    if (!box.width || !box.height) return
    const m = Math.max(box.width, box.height) * 0.05
    this.vb = { x: box.x - m, y: box.y - m, w: box.width + 2 * m, h: box.height + 2 * m }
    this.apply()
  }

  private apply() {
    // Keep the aspect ratio of the element so zoom is uniform.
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
  }

  private toUser(clientX: number, clientY: number) {
    const r = this.svg.getBoundingClientRect()
    return {
      x: this.vb.x + ((clientX - r.left) / r.width) * this.vb.w,
      y: this.vb.y + ((clientY - r.top) / r.height) * this.vb.h,
    }
  }

  private onWheel(e: WheelEvent) {
    e.preventDefault()
    // Trackpad pinch arrives as ctrl+wheel with small deltas, so scale it up.
    const k = Math.exp(e.deltaY * (e.ctrlKey ? 0.01 : 0.0015))
    const p = this.toUser(e.clientX, e.clientY)
    this.vb = {
      x: p.x - (p.x - this.vb.x) * k,
      y: p.y - (p.y - this.vb.y) * k,
      w: this.vb.w * k,
      h: this.vb.h * k,
    }
    this.apply()
  }

  private pan(dxPx: number, dyPx: number) {
    const r = this.svg.getBoundingClientRect()
    this.vb.x += (dxPx / r.width) * this.vb.w
    this.vb.y += (dyPx / r.height) * this.vb.h
    this.apply()
  }

  private onDown(e: PointerEvent) {
    if (e.button !== 0 && e.button !== 1) return
    this.svg.setPointerCapture(e.pointerId)
    this.svg.classList.add('panning')
    let last = { x: e.clientX, y: e.clientY }
    const move = (ev: PointerEvent) => {
      this.pan(last.x - ev.clientX, last.y - ev.clientY)
      last = { x: ev.clientX, y: ev.clientY }
    }
    const up = () => {
      this.svg.classList.remove('panning')
      this.svg.removeEventListener('pointermove', move)
      this.svg.removeEventListener('pointerup', up)
      this.svg.removeEventListener('pointercancel', up)
    }
    this.svg.addEventListener('pointermove', move)
    this.svg.addEventListener('pointerup', up)
    this.svg.addEventListener('pointercancel', up)
  }
}
