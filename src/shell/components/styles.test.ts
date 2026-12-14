import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { antdThemeConfig, componentTokens, seedTokens } from '../design-tokens.ts'

const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')

const tokensCss = read('../tokens.css')
const tailwindCss = read('../tailwind.css')

/** Roles the token file declares, light and dark, as bare names. */
const declaredRoles = new Set(
  [...tokensCss.matchAll(/^\s+--([a-z0-9-]+)\s*:/gm)].map((match) => match[1]).filter((name): name is string => Boolean(name)),
)

describe('the token vocabulary', () => {
  it('declares every colour role in both themes', () => {
    const blockOf = (start: string) => {
      const startIndex = tokensCss.indexOf(start)
      expect(startIndex).toBeGreaterThanOrEqual(0)
      const open = tokensCss.indexOf('{', startIndex)
      const close = tokensCss.indexOf('\n}', open)
      return tokensCss.slice(open, close)
    }
    const light = new Set([...blockOf(':root {').matchAll(/--(color-[a-z0-9-]+)\s*:/g)].map((match) => match[1]))
    const dark = new Set([...blockOf('html.dark {').matchAll(/--(color-[a-z0-9-]+)\s*:/g)].map((match) => match[1]))
    // A colour declared only in one theme renders as nothing in the other, which
    // is how a dark-mode-only workaround hides a light-mode defect.
    expect([...light].filter((role) => !dark.has(role!))).toEqual([])
    expect([...dark].filter((role) => !light.has(role!))).toEqual([])
    expect(light.size).toBeGreaterThan(10)
  })

  it('declares the type scale and radius steps the utilities map', () => {
    for (const role of ['font-size-2xs', 'font-size-xs', 'font-size-sm', 'font-size-base', 'font-size-lg', 'font-size-xl']) {
      expect(declaredRoles.has(role)).toBe(true)
    }
    for (const role of ['radius-xs', 'radius-sm', 'radius-md', 'radius-lg']) {
      expect(declaredRoles.has(role)).toBe(true)
    }
  })
})

describe('the utility mapping', () => {
  /** Utility colour names Tailwind may generate, as bare token names. */
  const mappedColours = new Set([...tailwindCss.matchAll(/--color-([a-z0-9-]+)\s*:\s*var\(--([a-z0-9-]+)\)/g)].map((match) => match[1]))

  it('maps every utility colour name to a declared role', () => {
    // The failure this catches: a utility alias pointing at a role nobody
    // declares. The class still compiles, renders nothing, and looks like a bug
    // in the plugin that used it.
    const dangling = [...tailwindCss.matchAll(/--(?:color|text|radius|shadow|font)-[a-z0-9-]+\s*:\s*var\((--[a-z0-9-]+)\)/g)]
      .map((match) => match[1])
      .filter((role): role is string => Boolean(role))
      .filter((role) => !declaredRoles.has(role.slice(2)))
    expect(dangling).toEqual([])
  })

  it('clears the stock palette and off-scale namespaces', () => {
    // Without these three, `text-gray-500`, `text-2xl` and bare `rounded` compile
    // and a plugin silently leaves the theme.
    expect(tailwindCss).toMatch(/--color-\*:\s*initial/)
    expect(tailwindCss).toMatch(/--text-\*:\s*initial/)
    expect(tailwindCss).toMatch(/--radius-\*:\s*initial/)
  })

  it('exposes the roles the primitives actually use', () => {
    for (const name of ['page', 'surface', 'lane', 'line', 'line-soft', 'brand', 'brand-soft', 'brand-fg', 'ink', 'ink-weak', 'ink-sub']) {
      expect(mappedColours.has(name)).toBe(true)
    }
  })
})

describe('the Ant Design bridge', () => {
  it('reads roles instead of literals, so a token edit reaches antd too', () => {
    // A literal here would be a second palette: the stylesheets would move and
    // the antd components would not.
    const literals = Object.entries(seedTokens).filter(([, value]) => typeof value === 'string' && /^(?:#|rgb|hsl)/.test(value))
    expect(literals).toEqual([])
  })

  it('points every seed at a declared role', () => {
    const dangling = Object.values(seedTokens)
      .filter((value): value is string => typeof value === 'string' && value.startsWith('var(--'))
      .map((value) => value.slice('var(--'.length, -1))
      .filter((role) => !declaredRoles.has(role))
    expect(dangling).toEqual([])
  })

  it('selects a theme algorithm for each appearance', () => {
    expect(antdThemeConfig(false).algorithm).toBeDefined()
    expect(antdThemeConfig(true).algorithm).toBeDefined()
    // Same seeds in both appearances: the roles flip through `html.dark`, the
    // theme object does not carry per-appearance values.
    expect(antdThemeConfig(true).token).toEqual(antdThemeConfig(false).token)
  })

  it('keeps the component corrections by role', () => {
    expect(componentTokens?.Table?.headerColor).toBe('var(--color-text-sub)')
    expect(componentTokens?.Table?.headerBg).toBe('transparent')
  })
})
