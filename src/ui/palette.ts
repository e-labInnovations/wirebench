// Command palette (⌘K / Ctrl+K): search actions and the Fritzing example sketches.
import { icon, type IconName } from './icons'

export interface Command {
  id: string
  label: string
  group: string
  icon: IconName
  hint?: string
  run: () => void
}

export class Palette {
  private dialog: HTMLDialogElement
  private input: HTMLInputElement
  private list: HTMLUListElement
  private commands: Command[] = []
  private shown: Command[] = []
  private active = 0

  constructor() {
    this.dialog = document.createElement('dialog')
    this.dialog.className = 'palette'
    this.dialog.setAttribute('aria-label', 'Command palette')

    const field = document.createElement('div')
    field.className = 'palette-field'
    this.input = document.createElement('input')
    this.input.type = 'text'
    this.input.placeholder = 'Search examples and actions'
    this.input.setAttribute('role', 'combobox')
    this.input.setAttribute('aria-controls', 'palette-list')
    this.input.setAttribute('aria-expanded', 'true')
    this.input.autocomplete = 'off'
    this.input.spellcheck = false
    const esc = document.createElement('kbd')
    esc.textContent = 'esc'
    field.append(icon('search', 18), this.input, esc)

    this.list = document.createElement('ul')
    this.list.id = 'palette-list'
    this.list.setAttribute('role', 'listbox')

    this.dialog.append(field, this.list)
    document.body.append(this.dialog)

    this.input.addEventListener('input', () => this.filter())
    this.input.addEventListener('keydown', (e) => this.onKey(e))
    // Click on the backdrop closes.
    this.dialog.addEventListener('click', (e) => {
      if (e.target === this.dialog) this.close()
    })
  }

  setCommands(commands: Command[]) {
    this.commands = commands
  }

  open(query = '') {
    this.input.value = query
    this.filter()
    if (!this.dialog.open) this.dialog.showModal()
    this.input.focus()
    this.input.select()
  }

  close() {
    this.dialog.close()
  }

  private filter() {
    const terms = this.input.value.toLowerCase().split(/\s+/).filter(Boolean)
    this.shown = this.commands.filter((c) => {
      const hay = `${c.label} ${c.group}`.toLowerCase()
      return terms.every((t) => hay.includes(t))
    })
    this.active = 0
    this.draw()
  }

  private draw() {
    this.list.replaceChildren()
    if (!this.shown.length) {
      const li = document.createElement('li')
      li.className = 'palette-empty'
      li.textContent = 'Nothing matches. Try a part name like “LED” or “servo”.'
      this.list.append(li)
      return
    }
    let group = ''
    this.shown.forEach((c, i) => {
      if (c.group !== group) {
        group = c.group
        const h = document.createElement('li')
        h.className = 'palette-group'
        h.setAttribute('role', 'presentation')
        h.textContent = group
        this.list.append(h)
      }
      const li = document.createElement('li')
      li.id = `palette-${i}`
      li.setAttribute('role', 'option')
      li.setAttribute('aria-selected', String(i === this.active))
      const label = document.createElement('span')
      label.textContent = c.label
      li.append(icon(c.icon), label)
      if (c.hint) {
        const k = document.createElement('kbd')
        k.textContent = c.hint
        li.append(k)
      }
      li.addEventListener('mousemove', () => this.setActive(i))
      li.addEventListener('click', () => this.run(i))
      this.list.append(li)
    })
    this.input.setAttribute('aria-activedescendant', `palette-${this.active}`)
  }

  private setActive(i: number) {
    if (i === this.active) return
    this.list.querySelector(`#palette-${this.active}`)?.setAttribute('aria-selected', 'false')
    this.active = i
    const el = this.list.querySelector(`#palette-${i}`)
    el?.setAttribute('aria-selected', 'true')
    el?.scrollIntoView({ block: 'nearest' })
    this.input.setAttribute('aria-activedescendant', `palette-${i}`)
  }

  private run(i: number) {
    const c = this.shown[i]
    if (!c) return
    this.close()
    c.run()
  }

  private onKey(e: KeyboardEvent) {
    const n = this.shown.length
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (n) this.setActive((this.active + 1) % n)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      if (n) this.setActive((this.active - 1 + n) % n)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      this.run(this.active)
    }
  }
}
