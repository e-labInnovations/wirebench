// A small context menu: opens at a point, arrow keys to move, Enter to run, Esc to close.
import { icon, type IconName } from './icons'

export type MenuEntry =
  | { label: string; run: () => void; kbd?: string; icon?: IconName; disabled?: boolean; danger?: boolean }
  /** A row of choices (e.g. image scale). Picking one keeps the menu open. */
  | { choice: string; options: string[]; value: string; pick: (v: string) => void }
  | 'sep'

let current: HTMLElement | null = null

export function closeMenu() {
  current?.remove()
  current = null
}

export function openMenu(x: number, y: number, entries: MenuEntry[]) {
  closeMenu()
  const menu = document.createElement('div')
  menu.className = 'ctx-menu'
  menu.setAttribute('role', 'menu')
  const buttons: HTMLButtonElement[] = []
  for (const e of entries) {
    if (e === 'sep') {
      const hr = document.createElement('div')
      hr.className = 'ctx-sep'
      hr.setAttribute('role', 'separator')
      menu.append(hr)
      continue
    }
    if ('choice' in e) {
      const row = document.createElement('div')
      row.className = 'ctx-choice'
      row.setAttribute('role', 'radiogroup')
      row.setAttribute('aria-label', e.choice)
      const label = document.createElement('span')
      label.textContent = e.choice
      row.append(label)
      for (const opt of e.options) {
        const b = document.createElement('button')
        b.type = 'button'
        b.textContent = opt
        b.setAttribute('role', 'radio')
        b.setAttribute('aria-checked', String(opt === e.value))
        b.addEventListener('click', () => e.pick(opt))
        row.append(b)
        buttons.push(b)
      }
      menu.append(row)
      continue
    }
    const b = document.createElement('button')
    b.type = 'button'
    b.setAttribute('role', 'menuitem')
    b.className = e.danger ? 'danger' : ''
    b.disabled = !!e.disabled
    if (e.icon) b.append(icon(e.icon, 15))
    else b.append(Object.assign(document.createElement('span'), { className: 'ctx-icon-space' }))
    const label = document.createElement('span')
    label.className = 'ctx-label'
    label.textContent = e.label
    b.append(label)
    if (e.kbd) {
      const k = document.createElement('kbd')
      k.textContent = e.kbd
      b.append(k)
    }
    b.addEventListener('click', () => {
      closeMenu()
      e.run()
    })
    menu.append(b)
    buttons.push(b)
  }
  document.body.append(menu)
  current = menu

  // Keep it on screen.
  const r = menu.getBoundingClientRect()
  menu.style.left = `${Math.min(x, innerWidth - r.width - 8)}px`
  menu.style.top = `${Math.min(y, innerHeight - r.height - 8)}px`

  const enabled = buttons.filter((b) => !b.disabled)
  enabled[0]?.focus()
  menu.addEventListener('keydown', (ev) => {
    const i = enabled.indexOf(document.activeElement as HTMLButtonElement)
    if (ev.key === 'ArrowDown') enabled[(i + 1) % enabled.length]?.focus()
    else if (ev.key === 'ArrowUp') enabled[(i - 1 + enabled.length) % enabled.length]?.focus()
    else if (ev.key === 'Escape') closeMenu()
    else return
    ev.preventDefault()
    ev.stopPropagation()
  })
}

addEventListener('pointerdown', (e) => {
  if (current && !current.contains(e.target as Node)) closeMenu()
}, true)
addEventListener('blur', closeMenu)
addEventListener('resize', closeMenu)
