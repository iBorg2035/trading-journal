// The color themes offered in Settings. Their colors are in app/globals.css; the choice is
// kept in a cookie on each device, so the page arrives in the right colors.
export const THEMES = [
  { id: 'emerald', name: 'Emerald', about: 'Soft black with green buttons, like Supabase' },
  { id: 'onyx', name: 'Onyx', about: 'Pure black with white buttons, like Vercel' },
  { id: 'cobalt', name: 'Cobalt', about: 'Onyx with blue buttons' },
  { id: 'amethyst', name: 'Amethyst', about: 'Onyx with purple buttons' },
  { id: 'original', name: 'Original', about: 'The colors the journal started with' },
] as const

export type ThemeId = (typeof THEMES)[number]['id']

export const THEME_COOKIE = 'tj_theme'

export const themeOf = (value: unknown): ThemeId => THEMES.find(t => t.id === value)?.id ?? 'emerald'
