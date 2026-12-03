// Pointer handling on the canvas: what a press-and-drag does depends on what's under it.
//
//   part body        -> move the part (pins snap into holes)
//   part connector   -> draw a new wire from it (breadboard holes too)
//   wire end         -> move that end (snaps onto connectors)
//   wire body        -> move the whole wire
//   empty canvas     -> pan (handled by Viewport)
import type { Editor } from './editor'
import { setWireEnd } from './editor'
import type { Item, Point, WireItem } from './sketch'
import type { Scene } from './scene'
import { dist, wireEnds } from './geometry'

const DRAG_START_PX = 3

export function attachInteractions(stage: SVGSVGElement, getEditor: () => Editor | null, scene: Scene, getScale: () => number) {
  const itemAt = (target: EventTarget | null): Item | undefined => {
    const ed = getEditor()
    const g = (target as Element | null)?.closest?.<SVGGElement>('#layer > .item')
    if (!ed || !g) return undefined
    const it = ed.item(Number(g.dataset.mi))
    return it && scene.editable(it) ? it : undefined
  }

  const wireEndAt = (w: WireItem, p: Point): 0 | 1 | null => {
    const tol = Math.max(w.width, 7 / Math.max(getScale(), 0.5))
    const [a, b] = wireEnds(w)
    if (dist(a, p) <= tol) return 0
    if (dist(b, p) <= tol) return 1
    return null
  }

  stage.addEventListener(
    'pointerdown',
    (e) => {
      const ed = getEditor()
      if (!ed || e.button !== 0) return
      const item = itemAt(e.target)
      if (!item) return
      e.stopPropagation()
      stage.setPointerCapture(e.pointerId)

      const startClient = { x: e.clientX, y: e.clientY }
      const startScene = ed.toScene(e)
      type Mode =
        | { kind: 'move' }
        | { kind: 'wireEnd'; w: WireItem; end: 0 | 1 }
        | { kind: 'newWire'; from: Point; fromMi: number }
      let mode: Mode
      if (item.kind === 'wire') {
        const end = wireEndAt(item, startScene)
        mode = end == null ? { kind: 'move' } : { kind: 'wireEnd', w: item, end }
      } else if (item.kind === 'part') {
        const c = ed.connectorAt(item, startScene)
        mode = c ? { kind: 'newWire', from: c.center, fromMi: item.mi } : { kind: 'move' }
      } else mode = { kind: 'move' }

      let started = false
      let mover: ReturnType<Editor['beginMove']> | null = null
      let wire: WireItem | null = null
      stage.classList.add('dragging')

      const move = (ev: PointerEvent) => {
        if (!started) {
          if (Math.hypot(ev.clientX - startClient.x, ev.clientY - startClient.y) < DRAG_START_PX) return
          started = true
          ed.checkpoint()
          if (mode.kind === 'move') mover = ed.beginMove(item)
          if (mode.kind === 'wireEnd') wire = mode.w
          if (mode.kind === 'newWire') {
            wire = ed.newWire(mode.from, mode.from)
            ed.sketch.items.push(wire)
            scene.draw(wire)
            mode = { kind: 'wireEnd', w: wire, end: 1 }
          }
          ed.select(mode.kind === 'wireEnd' ? mode.w.mi : item.mi)
        }
        const p = ed.toScene(ev)
        if (mode.kind === 'move') {
          mover!.move({ x: p.x - startScene.x, y: p.y - startScene.y }, item.kind === 'part' && !ev.altKey)
        } else if (mode.kind === 'wireEnd' && wire) {
          // Snap onto a nearby connector (not the wire's own other end).
          const target = ev.altKey ? undefined : ed.nearestConnector(p, new Set([wire.mi]))
          ed.showHover(target)
          setWireEnd(wire, mode.end, target ? target.center : p)
          scene.updatePosition(wire)
        }
      }

      const up = () => {
        stage.removeEventListener('pointermove', move)
        stage.removeEventListener('pointerup', up)
        stage.removeEventListener('pointercancel', up)
        stage.classList.remove('dragging')
        ed.showHover()
        if (!started) {
          ed.select(item.mi)
          return
        }
        // A wire that ended where it started is a mis-click.
        if (wire) {
          const [a, b] = wireEnds(wire)
          if (dist(a, b) < 1) {
            ed.sketch.items = ed.sketch.items.filter((i) => i !== wire)
            scene.remove(wire.mi)
            ed.select(null)
          }
        }
        ed.committed()
        if (wire && ed.item(wire.mi)) ed.select(wire.mi)
      }

      stage.addEventListener('pointermove', move)
      stage.addEventListener('pointerup', up)
      stage.addEventListener('pointercancel', up)
    },
    { capture: true },
  )

  // Hover: show which connector a drag would start from.
  stage.addEventListener('pointermove', (e) => {
    const ed = getEditor()
    if (!ed || e.buttons || stage.classList.contains('dragging')) return
    const item = itemAt(e.target)
    const p = ed.toScene(e)
    let over = false
    if (item?.kind === 'part') {
      const c = ed.connectorAt(item, p)
      ed.showHover(c)
      over = !!c
    } else if (item?.kind === 'wire') {
      const end = wireEndAt(item, p)
      over = end != null
      ed.showHover(over ? ed.connectorAt(item, p) ?? scene.connectors(item)[end!] : undefined)
    } else ed.showHover()
    stage.classList.toggle('over-connector', over)
  })
  stage.addEventListener('pointerleave', () => getEditor()?.showHover())
}
