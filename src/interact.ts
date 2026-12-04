// Pointer handling on the canvas: what a press-and-drag does depends on what's under it.
//
//   part body        -> move the part (pins snap into holes)
//   part connector   -> draw a new wire from it (breadboard holes too)
//   wire end         -> move that end (snaps onto connectors)
//   bendpoint        -> move the joint; double-click removes it
//   wire body        -> add a bendpoint and drag it (Fritzing's default)
//   ⌘/Ctrl + wire    -> bend the wire into a curve (swapped when "curvy wires" is on)
//   Alt + wire       -> move the wire segment; wires joined to it stretch
//   double-click wire-> add a bendpoint
//   empty canvas     -> pan (handled by Viewport)
import type { Editor } from './editor'
import { setWireEnd } from './editor'
import type { Item, NoteItem, PartItem, Point, WireItem } from './sketch'
import type { Scene } from './scene'
import { dist, wireEnds } from './geometry'

const DRAG_START_PX = 3
const isMac = /Mac|iPhone|iPad/.test(navigator.platform)
const modKey = (e: MouseEvent) => (isMac ? e.metaKey : e.ctrlKey)
type Joint = { w: WireItem; end: 0 | 1 }[]

export interface InteractionHooks {
  /** Right-click: show a menu for the selection (or the canvas, when nothing is under the cursor). */
  contextMenu: (x: number, y: number, at: Point, onItem: boolean) => void
}

export function attachInteractions(
  stage: SVGSVGElement,
  getEditor: () => Editor | null,
  scene: Scene,
  getScale: () => number,
  hooks: InteractionHooks,
) {
  // Space held: drag pans, like Fritzing and most design tools.
  let spaceDown = false
  addEventListener('keydown', (e) => {
    if (e.code !== 'Space' || (e.target as Element).closest?.('input, textarea, button, select, dialog, [contenteditable]')) return
    e.preventDefault()
    if (!spaceDown) {
      spaceDown = true
      stage.classList.add('space-pan')
    }
  })
  addEventListener('keyup', (e) => {
    if (e.code !== 'Space') return
    spaceDown = false
    stage.classList.remove('space-pan')
  })
  addEventListener('blur', () => {
    spaceDown = false
    stage.classList.remove('space-pan')
  })

  const itemAt = (target: EventTarget | null): Item | undefined => {
    const ed = getEditor()
    const g = (target as Element | null)?.closest?.<SVGGElement>('#layer > .item')
    if (!ed || !g) return undefined
    const it = ed.item(Number(g.dataset.mi))
    return it && scene.editable(it) ? it : undefined
  }

  const nearCorner = (n: NoteItem, p: Point) => {
    const tol = 10 / Math.max(getScale(), 0.5)
    return Math.abs(p.x - (n.pos.x + n.width)) < tol && Math.abs(p.y - (n.pos.y + n.height)) < tol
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
      if (!ed || e.button !== 0 || spaceDown) return // Viewport pans
      const startClient = { x: e.clientX, y: e.clientY }
      const startScene = ed.toScene(e)
      let item = itemAt(e.target)
      // A locked part acts like the canvas, except that wires still start from its pins.
      if (item?.kind === 'part' && item.locked && !ed.connectorAt(item, startScene)) item = undefined
      if (!item) {
        if (e.pointerType === 'touch') return // one-finger drag pans on touch screens
        e.stopPropagation()
        stage.setPointerCapture(e.pointerId)
        boxSelect(ed, e, startScene)
        return
      }
      e.stopPropagation()
      stage.setPointerCapture(e.pointerId)
      const shift = e.shiftKey
      type Mode =
        | { kind: 'move' }
        | { kind: 'wireEnd'; w: WireItem; end: 0 | 1 }
        | { kind: 'newWire'; from: Point; fromMi: number }
        | { kind: 'joint'; joint: Joint }
        | { kind: 'bend'; w: WireItem }
        | { kind: 'curve'; w: WireItem }
        | { kind: 'leg'; part: PartItem; leg: number; point: number }
        | { kind: 'noteResize'; note: NoteItem }
        | { kind: 'legBend'; part: PartItem; leg: number; segment: number; at: Point }
      let mode: Mode
      if (item.kind === 'wire') {
        const end = wireEndAt(item, startScene)
        if (end != null) {
          const others = ed.jointOf(item, end)
          mode = others ? { kind: 'joint', joint: [{ w: item, end }, ...others] } : { kind: 'wireEnd', w: item, end }
        } else if (e.altKey) mode = { kind: 'move' }
        else mode = ed.curvy !== modKey(e) ? { kind: 'curve', w: item } : { kind: 'bend', w: item }
      } else if (item.kind === 'part') {
        // Bendable legs first: drag an end to stretch it, the middle to bend it.
        const legHit = item.locked ? null : ed.legAt(item, startScene)
        const c = legHit ? undefined : ed.connectorAt(item, startScene)
        if (legHit && 'point' in legHit) mode = { kind: 'leg', part: item, leg: legHit.leg, point: legHit.point }
        else if (legHit) mode = { kind: 'legBend', part: item, ...legHit }
        else mode = c ? { kind: 'newWire', from: c.center, fromMi: item.mi } : { kind: 'move' }
      } else if (item.kind === 'note' && nearCorner(item, startScene)) mode = { kind: 'noteResize', note: item }
      else mode = { kind: 'move' }

      let started = false
      let mover: ReturnType<Editor['beginMove']> | null = null
      let curver: ReturnType<Editor['beginCurve']> | null = null
      let legger: ReturnType<Editor['beginLegDrag']> | null = null
      let resizer: ReturnType<Editor['beginNoteResize']> | null = null
      let wire: WireItem | null = null
      stage.classList.add('dragging')

      const move = (ev: PointerEvent) => {
        if (!started) {
          if (Math.hypot(ev.clientX - startClient.x, ev.clientY - startClient.y) < DRAG_START_PX) return
          started = true
          ed.checkpoint()
          if (mode.kind === 'move') {
            // Dragging a selected item moves the whole selection.
            if (!ed.selection.has(item.mi)) ed.select(item.mi, shift ? 'add' : 'set')
            mover = ed.beginMove(ed.selectedItems())
          }
          if (mode.kind === 'wireEnd') wire = mode.w
          if (mode.kind === 'bend') mode = { kind: 'joint', joint: ed.splitWire(mode.w, startScene) }
          if (mode.kind === 'curve') curver = ed.beginCurve(mode.w, startScene)
          if (mode.kind === 'legBend') {
            const point = ed.insertLegPoint(mode.part, mode.leg, mode.segment, mode.at)
            mode = { kind: 'leg', part: mode.part, leg: mode.leg, point }
          }
          if (mode.kind === 'leg') legger = ed.beginLegDrag(mode.part, mode.leg, mode.point)
          if (mode.kind === 'noteResize') resizer = ed.beginNoteResize(mode.note)
          if (mode.kind === 'newWire') {
            wire = ed.newWire(mode.from, mode.from)
            ed.sketch.items.push(wire)
            scene.draw(wire)
            mode = { kind: 'wireEnd', w: wire, end: 1 }
          }
          if (mode.kind !== 'move') ed.select(mode.kind === 'wireEnd' ? mode.w.mi : item.mi)
        }
        if (mode.kind === 'joint') return ed.moveJoint(mode.joint, ed.toScene(ev))
        if (mode.kind === 'curve') return curver!.move(ed.toScene(ev))
        if (mode.kind === 'leg') return legger!.move(ed.toScene(ev), !ev.altKey)
        if (mode.kind === 'noteResize') return resizer!.move(ed.toScene(ev))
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
        curver?.end()
        if (!started) {
          ed.select(item.mi, shift ? 'toggle' : 'set')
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

  /** Drag on empty canvas: draw a selection box; select what's fully inside on release. */
  function boxSelect(ed: Editor, e: PointerEvent, start: Point) {
    const overlay = stage.querySelector<SVGGElement>('#hover')!
    const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
    rect.setAttribute('class', 'box-select')
    let dragged = false
    const startClient = { x: e.clientX, y: e.clientY }
    const area = (p: Point) => ({
      x: Math.min(start.x, p.x),
      y: Math.min(start.y, p.y),
      w: Math.abs(p.x - start.x),
      h: Math.abs(p.y - start.y),
    })
    const move = (ev: PointerEvent) => {
      if (!dragged && Math.hypot(ev.clientX - startClient.x, ev.clientY - startClient.y) < DRAG_START_PX) return
      if (!dragged) overlay.append(rect)
      dragged = true
      const r = area(ed.toScene(ev))
      rect.setAttribute('x', String(r.x))
      rect.setAttribute('y', String(r.y))
      rect.setAttribute('width', String(r.w))
      rect.setAttribute('height', String(r.h))
    }
    const up = (ev: PointerEvent) => {
      stage.removeEventListener('pointermove', move)
      stage.removeEventListener('pointerup', up)
      stage.removeEventListener('pointercancel', up)
      rect.remove()
      if (dragged) ed.selectMany(ed.itemsInRect(area(ed.toScene(ev))), e.shiftKey)
      else if (!e.shiftKey) ed.select(null)
    }
    stage.addEventListener('pointermove', move)
    stage.addEventListener('pointerup', up)
    stage.addEventListener('pointercancel', up)
  }

  stage.addEventListener('contextmenu', (e) => {
    const ed = getEditor()
    if (!ed) return
    e.preventDefault()
    const item = itemAt(document.elementFromPoint(e.clientX, e.clientY))
    if (item && !ed.selection.has(item.mi)) ed.select(item.mi)
    if (!item && ed.selection.size) ed.select(null)
    hooks.contextMenu(e.clientX, e.clientY, ed.toScene(e), !!item)
  })

  // Double-click a bendpoint to remove it, or a wire to add one.
  stage.addEventListener('dblclick', (e) => {
    const ed = getEditor()
    // Pointer capture retargets clicks to the stage; look up what's actually under the cursor.
    const item = itemAt(document.elementFromPoint(e.clientX, e.clientY))
    if (ed && item?.kind === 'part') {
      // Double-click a leg bend to straighten it.
      const hit = ed.legAt(item, ed.toScene(e))
      if (hit && 'point' in hit) ed.removeLegPoint(item, hit.leg, hit.point)
      return
    }
    if (!ed || item?.kind !== 'wire') return
    const p = ed.toScene(e)
    const end = wireEndAt(item, p)
    if (end != null) {
      ed.mergeAt(item, end)
      return
    }
    ed.checkpoint()
    ed.splitWire(item, p)
    ed.select(item.mi)
    ed.committed()
  })

  // Hover: show which connector a drag would start from.
  stage.addEventListener('pointermove', (e) => {
    const ed = getEditor()
    if (!ed || e.buttons || stage.classList.contains('dragging')) return
    const item = itemAt(e.target)
    const p = ed.toScene(e)
    let over = false
    stage.classList.remove('over-leg')
    if (item?.kind === 'part') {
      const leg = item.locked ? null : ed.legAt(item, p)
      const c = leg ? undefined : ed.connectorAt(item, p)
      ed.showHover(c)
      over = !!c || (!!leg && 'point' in leg)
      stage.classList.toggle('over-leg', !!leg && !('point' in leg))
    } else if (item?.kind === 'wire') {
      const end = wireEndAt(item, p)
      over = end != null
      ed.showHover(over ? ed.connectorAt(item, p) ?? scene.connectors(item)[end!] : undefined)
    } else ed.showHover()
    stage.classList.toggle('over-connector', over)
    stage.classList.toggle('over-wire', item?.kind === 'wire' && !over)
    stage.classList.toggle('over-corner', item?.kind === 'note' && nearCorner(item, p))
  })
  stage.addEventListener('pointerleave', () => getEditor()?.showHover())
}
