/**
 * Reads declared design tokens as concrete values, for the few consumers that
 * cannot resolve a CSS variable themselves.
 *
 * Almost every surface reads `var(--color-*)` directly and never needs this.
 * Two cannot: the xterm terminal and the ECharts canvas both paint pixels from
 * a palette they parse themselves, and `@xterm/xterm`'s colour parser accepts
 * only `#rgb`/`#rrggbb` forms — handed `var(--color-terminal-bg)` it yields
 * `undefined` and silently falls back to black. The role still owns the value;
 * it is resolved here, once, instead of being written as a literal at each call
 * site where a token edit would miss it.
 */
export function readToken(name: string, fallback: string): string {
  if (typeof window === 'undefined' || typeof getComputedStyle !== 'function') return fallback
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return value || fallback
}

/**
 * The terminal palette. A terminal is a dark surface on any page, so these roles
 * are identical in both themes; the fallbacks matter only before the stylesheet
 * has loaded.
 */
export function terminalTheme(): {
  background: string
  foreground: string
  cursor: string
  selectionBackground: string
  green: string
  yellow: string
  blue: string
} {
  return {
    background: readToken('--color-terminal-bg', '#101828'),
    foreground: readToken('--color-terminal-ink', '#e4e7ec'),
    cursor: readToken('--color-terminal-cursor', '#8490ff'),
    selectionBackground: readToken('--color-terminal-selection', '#344054'),
    green: readToken('--color-online', '#6ce9a6'),
    yellow: readToken('--color-warning', '#fec84b'),
    blue: readToken('--color-info', '#84adff'),
  }
}
