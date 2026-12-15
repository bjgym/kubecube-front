/**
 * Reads declared design tokens as concrete values, for the few consumers that
 * cannot resolve a CSS variable themselves.
 *
 * Almost every surface reads `var(--color-*)` directly and never needs this.
 * Two cannot: the xterm terminal and the ECharts canvas both paint pixels from
 * a palette they parse themselves, and their colour parsers do not resolve CSS
 * variables. The role still owns the value; it is resolved here, once, instead
 * of being written as a literal at each call site where a token edit would miss
 * it.
 */
export function readToken(name: string, fallback: string): string {
  if (typeof window === 'undefined' || typeof getComputedStyle !== 'function') return fallback
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return value || fallback
}

const ROLE_REFERENCE = /^var\((--[a-z0-9-]+)\)$/

/**
 * Turns a role reference (`var(--chart-1)`) into the concrete value the canvas
 * or terminal parser accepts. A literal colour passes through untouched, so an
 * option may mix token roles with a user-supplied colour.
 */
export function resolveColor(value: string, fallback = '#000000'): string {
  const match = ROLE_REFERENCE.exec(value.trim())
  if (!match) return value
  return readToken(match[1]!, fallback)
}

/** Resolves every role reference in an arbitrary nested option tree. */
export function resolveColorsIn<T>(value: T): T {
  if (typeof value === 'string') return resolveColor(value) as unknown as T
  if (Array.isArray(value)) return value.map((item) => resolveColorsIn(item)) as unknown as T
  if (value && typeof value === 'object') {
    const output: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) output[key] = resolveColorsIn(item)
    return output as unknown as T
  }
  return value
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
