import type { Theme } from './routes'

const themeKey = 'runops.product.theme'

export function readProductTheme(): Theme {
  try { return localStorage.getItem(themeKey) === 'dark' ? 'dark' : 'light' }
  catch { return 'light' }
}

export function saveProductTheme(theme: Theme) {
  try { localStorage.setItem(themeKey, theme) }
  catch { /* The current page can still use the preference. */ }
}
