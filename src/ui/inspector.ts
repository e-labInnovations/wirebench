// Right panel: details and actions for the sketch, the selected item, or a library part.
import { partImageUrl, type PartDef, type PartInfo } from '../library'
import type { Item, Sketch, WireItem } from '../sketch'
import type { Skipped } from '../scene'
import { DPI } from '../partsvg'
import { icon, type IconName } from './icons'
import { E12, formatOhms, parseOhms, type PropOption } from '../props'
import type { GenOption } from '../generated'

const inches = (px: number) => `${(px / DPI).toFixed(2)} in`

/**
 * Fritzing's breadboard wire colours (resources/ratsnestcolors.xml): name, wire colour, the
 * darker edge Fritzing draws under it, and older values of the same colour in existing files.
 */
export const WIRE_COLORS: { name: string; hex: string; shadow: string; old?: string[] }[] = [
  { name: 'Blue', hex: '#418dd9', shadow: '#1b5bb3' },
  { name: 'Red', hex: '#cc1414', shadow: '#8c0000' },
  { name: 'Black', hex: '#404040', shadow: '#000000' },
  { name: 'Yellow', hex: '#fff800', shadow: '#d6d63a', old: ['#ffe24d', '#a09c00'] },
  { name: 'Green', hex: '#25cc35', shadow: '#00a527', old: ['#47cc79'] },
  { name: 'Grey', hex: '#999999', shadow: '#666666' },
  { name: 'White', hex: '#ffffff', shadow: '#999999' },
  { name: 'Orange', hex: '#ef6100', shadow: '#ad6a38', old: ['#ff7033'] },
  { name: 'Ochre', hex: '#a37911', shadow: '#846521' },
  { name: 'Cyan', hex: '#33ffc5', shadow: '#00a0c6' },
  { name: 'Purple', hex: '#ab58a2', shadow: '#7a3a73' },
  { name: 'Brown', hex: '#8c3b00', shadow: '#6c2710' },
  { name: 'Pink', hex: '#fa50e6', shadow: '#dc00dc' },
]

/** The named Fritzing colour a hex belongs to (including older shades), if any. */
export function namedColor(hex: string) {
  const h = hex.toLowerCase()
  return WIRE_COLORS.find((c) => c.hex === h || c.old?.includes(h))
}

export interface InspectorActions {
  rotate: () => void
  remove: () => void
  flip: (axis: 'h' | 'v') => void
  lock: () => void
  /** A property picker changed: swap to the matching part in the family. */
  pickProp: (name: string, value: string) => void
  /** Set an instance property directly (resistance). */
  setProp: (name: string, value: string) => void
  /** A generated part's option changed (pins, form, size). */
  pickGenerated: (name: string, value: string) => void
  setTitle: (title: string) => void
  /** Forget an imported custom part. */
  removeUserPart: (moduleId: string) => void
  /** Open a part made with the part designer for editing (null when it wasn't made there). */
  editUserPart: ((moduleId: string) => void) | null
  canEditUserPart: (moduleId: string) => boolean
  setNoteText: (text: string) => void
  wireColor: (hex: string) => void
  addPart: (moduleId: string) => void
  setCurvy: (on: boolean) => void
}

export interface FritzingProp {
  name: string
  current: string
  /** [stored value, label] */
  values: [string, string][]
  /** Free text allowed (with the menu as suggestions). */
  editable: boolean
}

export interface PartContext {
  options: PropOption[]
  /** Options of parts Fritzing generates (pin count, form, board size). */
  generated: GenOption[]
  /** Pickers from Fritzing's properties.xml; stored on the instance. */
  fritzing: FritzingProp[]
  /** Resistors: current resistance, editable to any value. */
  resistance?: string
}

export interface WireContext {
  /** Every piece of the selected wire (joined at bendpoints). */
  chain: WireItem[]
  curvy: boolean
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text != null) e.textContent = text
  return e
}

function rows(pairs: [string, string | Node][]) {
  const dl = el('dl', 'props')
  for (const [k, v] of pairs) {
    dl.append(el('dt', undefined, k))
    const dd = el('dd')
    dd.append(v)
    dl.append(dd)
  }
  return dl
}

function preview(info: PartInfo | null | undefined) {
  const box = el('div', 'preview')
  if (info?.bb) {
    const img = el('img')
    img.alt = ''
    partImageUrl(info).then((u) => (img.src = u))
    box.append(img)
  } else {
    box.append(icon('part', 28))
  }
  return box
}

function button(label: string, iconName: IconName, onClick: () => void, opts: { kbd?: string; primary?: boolean; danger?: boolean } = {}) {
  const b = el('button', `btn${opts.primary ? ' primary' : ''}${opts.danger ? ' danger' : ''}`)
  b.type = 'button'
  b.append(icon(iconName), el('span', undefined, label))
  if (opts.kbd) b.append(el('kbd', undefined, opts.kbd))
  b.addEventListener('click', onClick)
  return b
}

const BIN_NAMES: Record<string, string> = {
  core: 'Fritzing core',
  contrib: 'Fritzing contributed',
  user: 'Fritzing user',
  generated: 'Fritzing (generated)',
  mine: 'My parts',
  adafruit: 'Adafruit library (CC BY-SA 3.0)',
  sparkfun: 'SparkFun library (CC BY-SA 4.0)',
  seeed: 'Seeed Studio library (CC BY-SA 4.0)',
}

/** A label field that saves on Enter or when it loses focus. */
function labelInput(value: string, onSave: (v: string) => void) {
  const input = el('input', 'prop-input label-input')
  input.value = value
  input.setAttribute('aria-label', 'Label')
  input.spellcheck = false
  input.addEventListener('change', () => onSave(input.value))
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') input.blur()
    if (e.key === 'Escape') {
      input.value = value
      input.blur()
    }
  })
  return input
}

export class Inspector {
  private root: HTMLElement
  private actions: InspectorActions

  constructor(root: HTMLElement, actions: InspectorActions) {
    this.root = root
    this.actions = actions
    this.showNothing()
  }

  private set(title: string, ...body: Node[]) {
    this.root.replaceChildren(el('h2', 'panel-title', title), ...body)
  }

  showNothing() {
    this.set(
      'Inspector',
      el('p', 'muted', 'Start a new sketch or open one. Select a part on the board or in the bin to see its details here.'),
    )
  }

  showSketch(sketch: Sketch, skipped: Skipped[], wireCount?: number) {
    const parts = sketch.items.filter((i) => i.kind === 'part').length - skipped.length
    const wires = wireCount ?? sketch.items.filter((i) => i.kind === 'wire').length
    const notes = sketch.items.filter((i) => i.kind === 'note').length
    const body: Node[] = [
      el('p', 'lead', sketch.name.replace(/\.fzz?$/i, '')),
      rows([
        ['Parts', String(parts)],
        ['Wires', String(wires)],
        ...(notes ? ([['Notes', String(notes)]] as [string, string][]) : []),
        ['Saved with', sketch.fritzingVersion ? `Fritzing ${sketch.fritzingVersion.split(/[.-]/).slice(0, 3).join('.')}` : 'Unknown'],
      ]),
    ]
    if (skipped.length) {
      const box = el('section', 'issues')
      const h = el('h3')
      h.append(icon('warning', 15), ` ${skipped.length} ${skipped.length === 1 ? 'part' : 'parts'} not shown`)
      box.append(h)
      const ul = el('ul')
      for (const s of skipped) {
        const li = el('li')
        li.append(el('strong', undefined, s.title || s.moduleId), el('span', undefined, s.moduleId))
        ul.append(li)
      }
      box.append(ul, el('p', 'muted', 'They stay in the file and are saved back unchanged.'))
      body.push(box)
    }
    body.push(this.howTo())
    this.set('Sketch', ...body)
  }

  private howTo() {
    const box = el('section', 'howto')
    box.append(el('h3', undefined, 'Editing'))
    const ul = el('ul')
    for (const [what, how] of [
      ['Add a part', 'Drag it from the parts bin'],
      ['Wire', 'Drag from any pin or breadboard hole'],
      ['Bend a wire', `Drag its middle (${/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'}-drag curves)`],
      ['Move', 'Drag a part; pins snap into holes'],
      ['Rotate', 'R'],
      ['Delete', 'Delete or Backspace'],
      ['Undo', /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘Z' : 'Ctrl+Z'],
      ['All shortcuts', '?'],
    ]) {
      const li = el('li')
      li.append(el('span', undefined, what), el('span', 'muted', how))
      ul.append(li)
    }
    box.append(ul)
    return box
  }

  showItem(item: Item, def: PartDef | undefined, editable: boolean, wire?: WireContext, part?: PartContext) {
    if (item.kind === 'part') {
      const t = item.transform
      const deg = t ? Math.round((Math.atan2(t[1], t[0]) * 180) / Math.PI + 360) % 360 : 0
      const linked = [...item.links.values()].filter((l) => l.length).length
      const body: Node[] = [
        preview(def?.info),
        el('p', 'lead', part?.resistance ? `${part.resistance} Resistor` : (def?.title ?? item.moduleIdRef)),
        rows([
          ['Label', editable ? labelInput(item.title, this.actions.setTitle) : item.title],
          ['Family', def?.family || '—'],
          ['Position', `${inches(item.pos.x)}, ${inches(item.pos.y)}`],
          ['Rotation', `${deg}°`],
          ['Connected', `${linked} of ${def?.connectors.length ?? '?'} pins`],
          ['Module', el('code', undefined, item.moduleIdRef)],
        ]),
      ]
      if (editable && part && (part.options.length || part.fritzing.length || part.generated.length || part.resistance != null)) body.push(this.propsForm(part))
      if (editable) {
        const actions = el('div', 'actions-row')
        if (!item.locked) actions.append(button('Rotate', 'rotate', this.actions.rotate, { kbd: 'R' }))
        if (!item.locked && def?.flip.h) actions.append(button('Flip', 'flip', () => this.actions.flip('h'), { kbd: 'H' }))
        actions.append(button(item.locked ? 'Unlock' : 'Lock', item.locked ? 'unlock' : 'lock', this.actions.lock))
        actions.append(button('Delete', 'trash', this.actions.remove, { danger: true }))
        body.push(actions)
        if (item.locked) body.push(el('p', 'muted hint', 'Locked in place. Wires can still be drawn from its pins.'))
        body.push(el('p', 'muted hint', 'Right-click for more: flip, front and back, copy, duplicate.'))
      }
      this.set('Part', ...body)
    } else if (item.kind === 'wire') {
      const chain = wire?.chain ?? [item]
      const len = chain.reduce((n, w) => n + Math.hypot(w.p2.x - w.p1.x, w.p2.y - w.p1.y), 0)
      // Ends of the whole wire: piece ends not joined to another piece.
      const inChain = new Set(chain.map((w) => w.mi))
      let ends = 0
      let connected = 0
      for (const w of chain) {
        for (const cid of ['connector0', 'connector1']) {
          const links = w.links.get(cid) ?? []
          if (links.length && links.every((l) => inChain.has(l.mi))) continue
          ends++
          if (links.length) connected++
        }
      }
      const swatches = el('div', 'swatches')
      swatches.setAttribute('role', 'radiogroup')
      swatches.setAttribute('aria-label', 'Wire colour')
      const named = namedColor(item.color)
      for (const c of WIRE_COLORS) {
        const b = el('button', 'swatch-btn')
        b.type = 'button'
        b.title = c.name
        b.setAttribute('role', 'radio')
        b.setAttribute('aria-label', c.name)
        b.setAttribute('aria-checked', String(named === c))
        b.style.setProperty('--c', c.hex)
        b.addEventListener('click', () => this.actions.wireColor(c.hex))
        swatches.append(b)
      }
      // Any other colour: Fritzing stores wire colours as hex, so custom ones round-trip.
      const custom = el('div', 'custom-color')
      const picker = el('input', 'color-input')
      picker.type = 'color'
      picker.value = /^#[0-9a-f]{6}$/i.test(item.color) ? item.color.toLowerCase() : '#418dd9'
      picker.setAttribute('aria-label', 'Custom wire colour')
      picker.title = 'Pick any colour'
      if (!named) picker.classList.add('checked')
      const hexIn = el('input', 'prop-input hex-input')
      hexIn.value = item.color.toLowerCase()
      hexIn.spellcheck = false
      hexIn.maxLength = 7
      hexIn.setAttribute('aria-label', 'Colour as hex')
      const label = el('span', 'muted', named ? named.name : 'Custom')
      const apply = (v: string) => {
        const h = v.trim().toLowerCase().replace(/^([0-9a-f]{6})$/, '#$1')
        if (/^#[0-9a-f]{6}$/.test(h) && h !== item.color.toLowerCase()) this.actions.wireColor(h)
        else hexIn.value = item.color.toLowerCase()
      }
      picker.addEventListener('change', () => apply(picker.value))
      hexIn.addEventListener('change', () => apply(hexIn.value))
      hexIn.addEventListener('keydown', (e) => e.key === 'Enter' && hexIn.blur())
      custom.append(picker, hexIn, label)
      const curvy = el('label', 'switch')
      const box = el('input')
      box.type = 'checkbox'
      box.checked = !!wire?.curvy
      box.addEventListener('change', () => this.actions.setCurvy(box.checked))
      curvy.append(box, el('span', undefined, 'Curvy wires'))
      const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'
      const tip = el(
        'p',
        'muted hint',
        wire?.curvy
          ? `Drag a wire to curve it, ${mod}-drag to add a bendpoint. Double-click a bendpoint to remove it.`
          : `Drag a wire to add a bendpoint, ${mod}-drag to curve it. Double-click a bendpoint to remove it.`,
      )
      const actions = el('div', 'actions-row')
      actions.append(button('Delete', 'trash', this.actions.remove, { danger: true }))
      this.set(
        'Wire',
        el('p', 'lead', item.title),
        el('p', 'field-label', 'Colour'),
        swatches,
        custom,
        rows([
          ['Length', inches(len)],
          ['Pieces', chain.length === 1 ? '1 (no bendpoints)' : `${chain.length} (${chain.length - 1} ${chain.length === 2 ? 'bendpoint' : 'bendpoints'})`],
          ['Ends connected', `${connected} of ${ends}`],
          ['Shape', chain.some((w) => w.cp) ? 'Curved' : 'Straight'],
        ]),
        curvy,
        tip,
        actions,
      )
    } else {
      const area = el('textarea', 'note-edit')
      area.value = item.text
      area.rows = 6
      area.setAttribute('aria-label', 'Note text')
      area.addEventListener('change', () => this.actions.setNoteText(area.value))
      const actions = el('div', 'actions-row')
      actions.append(button('Delete', 'trash', this.actions.remove, { danger: true }))
      this.set(
        'Note',
        rows([['Label', labelInput(item.title, this.actions.setTitle)]]),
        el('p', 'field-label', 'Text'),
        area,
        el('p', 'muted hint', 'Drag the note to move it, its bottom-right corner to resize it.'),
        actions,
      )
    }
  }

  private propsForm(part: PartContext) {
    const box = el('section', 'prop-form')
    box.append(el('h3', undefined, 'Properties'))
    if (part.resistance != null) {
      const id = 'prop-resistance'
      const label = el('label', 'prop-row')
      label.htmlFor = id
      label.append(el('span', undefined, 'Resistance'))
      const input = el('input', 'prop-input')
      input.id = id
      input.value = part.resistance
      input.setAttribute('list', 'e12-values')
      input.spellcheck = false
      input.addEventListener('focus', () => input.select())
      const list = el('datalist')
      list.id = 'e12-values'
      for (const v of E12) list.append(Object.assign(el('option'), { value: v }))
      const err = el('p', 'prop-error')
      err.hidden = true
      const commit = () => {
        const ohms = parseOhms(input.value)
        if (ohms == null) {
          err.textContent = 'Use a value like 220, 4.7k or 1M.'
          err.hidden = false
          return
        }
        err.hidden = true
        const v = formatOhms(ohms)
        if (v !== part.resistance) this.actions.setProp('resistance', v)
      }
      input.addEventListener('change', commit)
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') input.blur()
      })
      label.append(input)
      box.append(label, list, err)
    }
    for (const g of part.generated) {
      const label = el('label', 'prop-row')
      label.append(el('span', undefined, g.name))
      if (g.number) {
        const input = el('input', 'prop-input')
        input.type = 'number'
        input.min = String(g.number.min)
        input.max = String(g.number.max)
        input.step = String(g.number.step)
        input.value = g.current
        input.addEventListener('change', () => input.value !== g.current && this.actions.pickGenerated(g.name, input.value))
        label.append(input)
      } else {
        const select = el('select', 'prop-input')
        for (const v of g.values) select.append(new Option(v, v, false, v === g.current))
        select.addEventListener('change', () => this.actions.pickGenerated(g.name, select.value))
        label.append(select)
      }
      box.append(label)
    }
    const own = new Set(part.fritzing.map((f) => f.name.toLowerCase()))
    for (const f of part.fritzing) {
      const label = el('label', 'prop-row')
      label.append(el('span', undefined, f.name.charAt(0).toUpperCase() + f.name.slice(1)))
      if (f.editable) {
        const input = el('input', 'prop-input')
        input.value = f.current
        const listId = `list-${f.name.replace(/\W/g, '-')}`
        input.setAttribute('list', listId)
        const list = el('datalist')
        list.id = listId
        for (const [, lab] of f.values) list.append(Object.assign(el('option'), { value: lab }))
        input.addEventListener('focus', () => input.select())
        input.addEventListener('change', () => input.value.trim() && this.actions.setProp(f.name, input.value.trim()))
        input.addEventListener('keydown', (e) => e.key === 'Enter' && input.blur())
        label.append(input, list)
      } else {
        const select = el('select', 'prop-input')
        const vals = f.values.some(([v]) => v === f.current) ? f.values : [[f.current, f.current] as [string, string], ...f.values]
        for (const [v, lab] of vals) select.append(new Option(lab, v, false, v === f.current))
        select.addEventListener('change', () => this.actions.setProp(f.name, select.value))
        label.append(select)
      }
      box.append(label)
    }
    for (const opt of part.options) {
      if (own.has(opt.name.toLowerCase())) continue
      if (part.resistance != null && opt.name.toLowerCase() === 'resistance') continue
      const label = el('label', 'prop-row')
      label.append(el('span', undefined, opt.name.charAt(0).toUpperCase() + opt.name.slice(1)))
      const select = el('select', 'prop-input')
      const values = opt.values.includes(opt.current) ? opt.values : [opt.current, ...opt.values]
      for (const v of values) select.append(new Option(v, v, false, v === opt.current))
      select.addEventListener('change', () => this.actions.pickProp(opt.name, select.value))
      label.append(select)
      box.append(label)
    }
    return box
  }

  showMulti(items: Item[], count: number, can: { flipH: boolean; flipV: boolean }) {
    const parts = items.filter((i) => i.kind === 'part').length
    const notes = items.filter((i) => i.kind === 'note').length
    const wires = count - parts - notes
    const actions = el('div', 'actions-row')
    actions.append(button('Rotate', 'rotate', this.actions.rotate, { kbd: 'R' }))
    if (can.flipH) actions.append(button('Flip', 'flip', () => this.actions.flip('h'), { kbd: 'H' }))
    actions.append(button(`Delete ${count}`, 'trash', this.actions.remove, { danger: true }))
    this.set(
      'Selection',
      el('p', 'lead', `${count} items`),
      rows([
        ['Parts', String(parts)],
        ['Wires', String(wires)],
        ...(notes ? ([['Notes', String(notes)]] as [string, string][]) : []),
      ]),
      actions,
      el('p', 'muted hint', 'Drag any of them to move the group. Shift-click adds or removes an item.'),
    )
  }

  showLibraryPart(id: string, info: PartInfo, canAdd: boolean) {
    const body: Node[] = [
      preview(info),
      el('p', 'lead', info.title),
      rows([
        ['Family', info.family || '—'],
        ['Bin', BIN_NAMES[info.bin] ?? info.bin],
        ['Module', el('code', undefined, id)],
      ]),
    ]
    const actions = el('div', 'actions-row')
    actions.append(button('Add to board', 'plus', () => this.actions.addPart(id), { primary: true }))
    if (info.bin === 'mine' && this.actions.canEditUserPart(id) && this.actions.editUserPart) {
      const edit = this.actions.editUserPart
      actions.append(button('Edit in designer', 'design', () => edit(id)))
    }
    if (info.bin === 'mine') actions.append(button('Remove', 'trash', () => this.actions.removeUserPart(id), { danger: true }))
    body.push(actions)
    if (info.bin === 'mine') body.push(el('p', 'muted hint', 'Imported by you. Kept in this browser, and saved inside any sketch that uses it.'))
    if (!canAdd) body.push(el('p', 'muted hint', 'Adding a part starts a new sketch if none is open.'))
    else body.push(el('p', 'muted hint', 'Or drag the tile onto the board.'))
    this.set('Library part', ...body)
  }
}
