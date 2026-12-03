// Right panel: details of the sketch, the selected item, or a library part.
import { VENDOR, type PartInfo } from '../library'
import type { Item, Sketch } from '../sketch'
import type { RenderResult } from '../render'
import { DPI } from '../partsvg'
import { icon } from './icons'

const inches = (px: number) => `${(px / DPI).toFixed(2)} in`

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

function preview(src: string | null) {
  const box = el('div', 'preview')
  if (src) {
    const img = el('img')
    img.alt = ''
    img.src = VENDOR + src
    box.append(img)
  } else {
    box.append(icon('part', 28))
  }
  return box
}

export class Inspector {
  private root: HTMLElement

  constructor(root: HTMLElement) {
    this.root = root
    this.showNothing()
  }

  private set(title: string, ...body: Node[]) {
    const h = el('h2', 'panel-title', title)
    this.root.replaceChildren(h, ...body)
  }

  showNothing() {
    const p = el('p', 'muted', 'Open a sketch to see its parts here. Select a part on the board or in the bin for its details.')
    this.set('Inspector', p)
  }

  showSketch(sketch: Sketch, r: RenderResult) {
    const body: Node[] = [
      el('p', 'lead', sketch.name.replace(/\.fzz?$/i, '')),
      rows([
        ['Parts', String(r.parts)],
        ['Wires', String(r.wires)],
        ['Notes', String(r.notes)],
        ['Saved with', sketch.fritzingVersion ? `Fritzing ${sketch.fritzingVersion.split(/[.-]/).slice(0, 3).join('.')}` : 'Unknown'],
      ]),
    ]
    if (r.skipped.length) {
      const box = el('section', 'issues')
      const h = el('h3')
      h.append(icon('warning', 15), ` ${r.skipped.length} ${r.skipped.length === 1 ? 'part' : 'parts'} not shown`)
      box.append(h)
      const ul = el('ul')
      for (const s of r.skipped) {
        const li = el('li')
        li.append(el('strong', undefined, s.title || s.moduleId), el('span', undefined, s.moduleId))
        ul.append(li)
      }
      box.append(ul, el('p', 'muted', r.skipped[0].reason))
      body.push(box)
    }
    body.push(el('p', 'muted hint', 'Select anything on the board to inspect it.'))
    this.set('Sketch', ...body)
  }

  showItem(item: Item, info: PartInfo | undefined) {
    if (item.kind === 'part') {
      const t = item.transform
      const deg = t ? Math.round((Math.atan2(t[1], t[0]) * 180) / Math.PI + 360) % 360 : 0
      this.set(
        'Part',
        preview(info?.bb ?? null),
        el('p', 'lead', info?.title ?? item.moduleIdRef),
        rows([
          ['Label', item.title],
          ['Family', info?.family || '—'],
          ['Position', `${inches(item.pos.x)}, ${inches(item.pos.y)}`],
          ['Rotation', `${deg}°`],
          ...(item.legs.length ? ([['Bent legs', String(item.legs.length)]] as [string, string][]) : []),
          ['Module', el('code', undefined, item.moduleIdRef)],
          ['Source', info ? `${info.bin === 'sketch' ? 'Bundled in sketch' : `${info.bin} library`}` : '—'],
        ]),
      )
    } else if (item.kind === 'wire') {
      const len = Math.hypot(item.p2.x - item.p1.x, item.p2.y - item.p1.y)
      const sw = el('span', 'swatch')
      sw.style.background = item.color
      const color = el('span', 'with-swatch')
      color.append(sw, item.color)
      this.set(
        'Wire',
        el('p', 'lead', item.title),
        rows([
          ['Colour', color],
          ['Length', inches(len)],
          ['Shape', item.cp ? 'Curved' : 'Straight'],
          ['From', `${inches(item.pos.x + item.p1.x)}, ${inches(item.pos.y + item.p1.y)}`],
          ['To', `${inches(item.pos.x + item.p2.x)}, ${inches(item.pos.y + item.p2.y)}`],
        ]),
      )
    } else {
      const text = el('p', 'note-body', item.text || 'Empty note')
      this.set('Note', el('p', 'lead', item.title), text)
    }
  }

  showLibraryPart(id: string, info: PartInfo) {
    this.set(
      'Library part',
      preview(info.bb),
      el('p', 'lead', info.title),
      rows([
        ['Family', info.family || '—'],
        ['Bin', info.bin],
        ['Module', el('code', undefined, id)],
        ...(info.legIds?.length ? ([['Bendable legs', String(info.legIds.length)]] as [string, string][]) : []),
      ]),
      el('p', 'muted hint', 'Placing parts on the board comes with the editor.'),
    )
  }
}
