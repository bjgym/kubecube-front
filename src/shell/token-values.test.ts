import { describe, expect, it } from 'vitest'
import { fontFamily, readToken, resolveColor, resolveColorsIn, terminalTheme } from './token-values.ts'

describe('readToken', () => {
  it('returns the fallback when the role is not declared', () => {
    // jsdom resolves no custom properties, so this is also the pre-stylesheet
    // case: the terminal must stay usable rather than paint itself black.
    expect(readToken('--color-terminal-bg', '#101828')).toBe('#101828')
  })

  it('returns a declared value when the document carries one', () => {
    document.documentElement.style.setProperty('--probe-role', '#123456')
    try {
      expect(readToken('--probe-role', '#ffffff')).toBe('#123456')
    } finally {
      document.documentElement.style.removeProperty('--probe-role')
    }
  })
})

describe('resolveColor', () => {
  it('turns a role reference into the concrete role value', () => {
    document.documentElement.style.setProperty('--chart-1', '#5b6cff')
    try {
      expect(resolveColor('var(--chart-1)')).toBe('#5b6cff')
    } finally {
      document.documentElement.style.removeProperty('--chart-1')
    }
  })

  it('passes a literal colour through untouched', () => {
    expect(resolveColor('#f04438')).toBe('#f04438')
  })

  it('falls back when the role is not declared', () => {
    expect(resolveColor('var(--not-declared)', '#abcabc')).toBe('#abcabc')
  })

  it('resolves references inside a nested option tree', () => {
    document.documentElement.style.setProperty('--chart-2', '#12b76a')
    try {
      const resolved = resolveColorsIn({
        color: ['var(--chart-2)', '#ffffff'],
        series: [{ lineStyle: { color: 'var(--chart-2)' }, width: 2 }],
        count: 3,
      })
      expect(resolved).toEqual({
        color: ['#12b76a', '#ffffff'],
        series: [{ lineStyle: { color: '#12b76a' }, width: 2 }],
        count: 3,
      })
    } finally {
      document.documentElement.style.removeProperty('--chart-2')
    }
  })
})

describe('fontFamily', () => {
  it('returns the declared role value, not the var() reference', () => {
    document.documentElement.style.setProperty('--font-num', "'Probe Mono', monospace")
    try {
      // xterm sets `ctx.font = '13px ' + fontFamily`. A `var(--…)` there is an
      // invalid canvas font and silently leaves the context at 10px sans-serif,
      // so the cell is measured for the wrong face.
      expect(fontFamily('font-num')).toBe("'Probe Mono', monospace")
      expect(fontFamily('font-num')).not.toMatch(/var\(/)
    } finally {
      document.documentElement.style.removeProperty('--font-num')
    }
  })

  it('falls back to a concrete stack before the stylesheet loads', () => {
    for (const role of ['font-num', 'font-sans'] as const) {
      expect(fontFamily(role)).not.toMatch(/var\(/)
      expect(fontFamily(role).length).toBeGreaterThan(0)
    }
  })
})

describe('terminalTheme', () => {
  it('is a concrete palette, never a CSS variable', () => {
    // xterm's colour parser accepts only `#rgb`/`#rrggbb`; handed a `var(...)`
    // it returns undefined and silently falls back to black. This is the
    // assertion that keeps a future reader from "simplifying" it back.
    for (const value of Object.values(terminalTheme())) {
      expect(value).not.toMatch(/var\(/)
      expect(value).toMatch(/^(?:#[0-9a-fA-F]{3,8}|rgb)/)
    }
  })

  it('carries the roles a terminal needs, and they are all resolvable', () => {
    const theme = terminalTheme()
    expect(Object.keys(theme).sort()).toEqual(
      ['background', 'blue', 'cursor', 'foreground', 'green', 'selectionBackground', 'yellow'].sort(),
    )
    // No key may silently be empty: an empty colour is the same failure mode as
    // an unparsed one.
    for (const value of Object.values(theme)) expect(value.length).toBeGreaterThan(0)
  })
})
