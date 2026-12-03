// localStorage that never throws (private windows, blocked storage).
export const store = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(`wirebench:${key}`)
    } catch {
      return null
    }
  },
  set(key: string, value: string) {
    try {
      localStorage.setItem(`wirebench:${key}`, value)
    } catch {
      /* ignore */
    }
  },
}
