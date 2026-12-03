import { store } from './store'

export type ThemeChoice = 'system' | 'light' | 'dark'

export function applyTheme(choice: ThemeChoice) {
  const root = document.documentElement
  if (choice === 'system') root.removeAttribute('data-theme')
  else root.dataset.theme = choice
  store.set('theme', choice)
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-theme-choice]')) {
    b.setAttribute('aria-pressed', String(b.dataset.themeChoice === choice))
  }
}

export function initTheme() {
  const saved = store.get('theme')
  applyTheme(saved === 'light' || saved === 'dark' ? saved : 'system')
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-theme-choice]')) {
    b.addEventListener('click', () => applyTheme(b.dataset.themeChoice as ThemeChoice))
  }
}

export function cycleTheme() {
  const order: ThemeChoice[] = ['system', 'light', 'dark']
  const cur = (store.get('theme') as ThemeChoice) ?? 'system'
  applyTheme(order[(order.indexOf(cur) + 1) % order.length])
}
