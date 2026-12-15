/**
 * Reads declared design tokens as concrete values, for the few consumers that
 * cannot resolve a CSS variable themselves.
 *
 * Almost every surface reads `var(--color-*)` directly and never needs this.
 * Three cannot: the xterm terminal, the ECharts canvas and Monaco's font
 * measurer each paint or measure from a value they parse themselves, and their
 * parsers do not resolve CSS variables. The role still owns the value; it is
 * resolved here, once, instead of being written as a literal at each call site
 * where a token edit would miss it.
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

/**
 * The concrete font stack for a role, for the two parsers that cannot read a
 * CSS variable: xterm measures its character cell with
 * `ctx.font = '13px ' + fontFamily`, and a `var(--…)` there is invalid and
 * silently leaves the canvas at `10px sans-serif` — the cell is then sized for
 * the wrong font. Resolving through the role keeps token edits working.
 */
export function fontFamily(role: 'font-num' | 'font-sans'): string {
  return readToken(`--${role}`, role === 'font-num' ? "'IBM Plex Mono', monospace" : 'sans-serif')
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
