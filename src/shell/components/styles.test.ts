import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { theme as antdTheme } from 'antd'
import { antdThemeConfig, componentTokens, seedNumberRoles, seedRoles, seedTokensFor, statusSurfaceRoles } from '../design-tokens.ts'

const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')

const tokensCss = read('../tokens.css')
const tailwindCss = read('../tailwind.css')
const shellCss = read('../app.css')

function contrast(foreground: string, background: string): number {
  const luminance = (hex: string) => {
    const channels = hex.match(/[0-9a-f]{2}/gi)?.map((channel) => Number.parseInt(channel, 16) / 255) ?? []
    const [r = 0, g = 0, b = 0] = channels.map((channel) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4))
    return r * 0.2126 + g * 0.7152 + b * 0.0722
  }
  const [high, low] = [luminance(foreground), luminance(background)].sort((a, b) => b - a)
  return (high + 0.05) / (low + 0.05)
}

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

  it('keeps every chart series on the release reference palette in both themes', () => {
    const palette = {
      'chart-1': '#166534',
      'chart-2': '#16a34a',
      'chart-3': '#0ea5e9',
      'chart-4': '#f59e0b',
      'chart-5': '#8b5cf6',
      'chart-6': '#ef4444',
    }
    for (const [role, value] of Object.entries(palette)) {
      expect([...tokensCss.matchAll(new RegExp(`--${role}:\\s*${value}`, 'gi'))], role).toHaveLength(2)
    }
  })

  it('keeps the release cool blue-purple backdrop on the main workspace', () => {
    const gradients = [...tokensCss.matchAll(/--gradient-shell:\s*([^;]+);/g)].map((match) => match[1].replace(/\s+/g, ' '))
    expect(gradients[0]).toContain('radial-gradient(ellipse 75% 70% at 50% 20%, #fbfcfe 0%, transparent 75%)')
    expect(gradients[0]).toContain('radial-gradient(ellipse 70% 65% at 0% 100%, #eaf1fd 0%, transparent 72%)')
    expect(gradients[0]).toContain('radial-gradient(ellipse 70% 65% at 100% 100%, #e9ebfa 0%, transparent 74%)')
    expect(gradients[0]).toContain('linear-gradient(180deg, #f8faff 0%, #f0f2fc 100%)')
    expect(gradients[1]).toBe('linear-gradient(180deg, #1f2329 0%, #1c2028 52%, #1c1b28 100%)')
    expect(shellCss).toMatch(/\.shell-main\s*\{[^}]*background:\s*var\(--gradient-shell\)/s)
  })

  it('coordinates the rail and sidebar with the workspace and keeps navigation readable', () => {
    const valueOf = (role: string, appearance = 0) => {
      const matches = [...tokensCss.matchAll(new RegExp(`--${role}:\\s*([^;]+);`, 'g'))]
      return matches[appearance]?.[1].replace(/\s+/g, ' ')
    }
    expect(valueOf('gradient-rail')).toBe('linear-gradient(180deg, #f4f6fa 0%, #edf0f8 45%, #dce4f8 100%)')
    expect(valueOf('gradient-sidebar')).toBe('linear-gradient(180deg, #f3f5f9 0%, #f1f2f8 32%, #e4e9f7 58%, #d4ddf7 100%)')
    expect(shellCss).toMatch(/\.shell-rail-stack\s*\{[^}]*background:\s*var\(--gradient-rail\)/s)
    expect(shellCss).toMatch(/\.shell-sidebar\s*\{[^}]*background:\s*var\(--gradient-sidebar\)/s)
    expect(shellCss).toMatch(/\.shell-nav-item\s*\{[^}]*color:\s*var\(--color-sidebar-text\)/s)
    const bottom = valueOf('gradient-sidebar')?.match(/(#[0-9a-f]+) 100%\)/)?.[1]
    expect(bottom).toBeDefined()
    expect(contrast(valueOf('color-sidebar-text') ?? '', bottom ?? '')).toBeGreaterThanOrEqual(4.5)
  })
})

describe('the utility mapping', () => {
  /** Utility colour names Tailwind may generate, as bare token names. */
  const mappedColours = new Set([...tailwindCss.matchAll(/--color-([a-z0-9-]+)\s*:\s*var\(--([a-z0-9-]+)\)/g)].map((match) => match[1]))

  it('maps every utility alias to a declared role', () => {
    // The failure this catches: a utility alias pointing at a role nobody
    // declares. The class still compiles, renders nothing, and looks like a bug
    // in the plugin that used it. Comments are stripped so prose examples do
    // not count as reads.
    const declarations = tailwindCss.replace(/\/\*[\s\S]*?\*\//g, '')
    const dangling = [...declarations.matchAll(/var\((--[a-z0-9-]+)\)/g)]
      .map((match) => match[1])
      .filter((role): role is string => Boolean(role))
      .filter((role) => !declaredRoles.has(role.slice(2)))
    expect(dangling).toEqual([])
  })

  it('clears the stock palette, type, radius, shadow and motion namespaces', () => {
    // Without these, `text-gray-500`, `text-2xl`, bare `rounded`, `shadow-sm` and
    // `ease-in` compile and a plugin silently leaves the theme.
    for (const namespace of ['color', 'text', 'radius', 'shadow', 'inset-shadow', 'drop-shadow', 'text-shadow', 'ease']) {
      expect(tailwindCss, namespace).toMatch(new RegExp(`--${namespace}-\\*:\\s*initial`))
    }
  })

  it('maps the depth and motion roles and makes transitions read them by default', () => {
    // The three shadow roles are the depth scale; the default transition uses
    // the duration and ease roles so a token edit reaches every `transition-*`.
    for (const role of ['shadow-card', 'shadow-hover', 'shadow-pop']) {
      expect(tailwindCss).toMatch(new RegExp(`--${role}:\\s*var\\(--${role}\\)`))
    }
    expect(tailwindCss).toMatch(/--ease-out:\s*var\(--ease-out\)/)
    expect(tailwindCss).toMatch(/--transition-duration-fast:\s*var\(--duration-fast\)/)
    expect(tailwindCss).toMatch(/--default-transition-duration:\s*var\(--duration-fast\)/)
    expect(tailwindCss).toMatch(/--default-transition-timing-function:\s*var\(--ease-out\)/)
  })

  it('exposes the roles the primitives actually use', () => {
    for (const name of ['page', 'surface', 'lane', 'line', 'line-soft', 'brand', 'brand-soft', 'brand-fg', 'ink', 'ink-weak', 'ink-sub']) {
      expect(mappedColours.has(name)).toBe(true)
    }
  })

  it('maps the status surface roles to utilities', () => {
    // A status tint is read from a component as a role too; mapping it keeps a
    // custom badge on the same palette as an Ant Design tag or alert.
    for (const name of [
      'online-soft',
      'online-border',
      'warning-soft',
      'warning-border',
      'danger-soft',
      'danger-border',
      'info-soft',
      'info-border',
    ]) {
      expect(mappedColours.has(name)).toBe(true)
    }
  })
})

describe('the Ant Design bridge', () => {
  const designTokensSource = read('../design-tokens.ts')

  it('declares no colour literal of its own', () => {
    // A literal in this file would be a second palette: the stylesheets would
    // move and the antd components would not. The values are parsed from
    // tokens.css at module load.
    const withoutComments = designTokensSource.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')
    expect(withoutComments).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/)
  })

  it('points every seed at a declared role', () => {
    const dangling = [...Object.values(seedRoles), ...Object.values(seedNumberRoles)].filter((role) => !declaredRoles.has(role))
    expect(dangling).toEqual([])
  })

  it('reads each seed value from the theme block of that appearance', () => {
    // The failure this pins: handing antd `var(--…)` seeds made its arithmetic
    // derivation produce black, so primary buttons and text were black in both
    // themes. Each seed must therefore equal the role value declared for the
    // appearance being rendered.
    const blocks = {
      light: tokensCss.slice(tokensCss.indexOf(':root {'), tokensCss.indexOf('\n}')),
      dark: tokensCss.slice(tokensCss.indexOf('html.dark {'), tokensCss.lastIndexOf('\n}')),
    }
    const declared = (block: string, role: string) => block.match(new RegExp(`--${role}\\s*:\\s*([^;]+);`))?.[1]?.trim()
    for (const [appearance, block] of Object.entries(blocks)) {
      const tokens = seedTokensFor(appearance === 'dark')
      for (const [seed, role] of Object.entries(seedRoles)) {
        // `html.dark` overrides only the roles that flip with the theme; the
        // rest (the fonts, for one) are inherited from `:root`.
        const expected = declared(block, role) ?? (appearance === 'dark' ? declared(blocks.light, role) : undefined)
        expect(expected, `${appearance} ${role}`).toBeDefined()
        expect(tokens[seed as keyof typeof seedRoles], `${appearance} ${seed}`).toBe(expected)
      }
    }
  })

  it('derives a usable antd palette from the seeds, not black', () => {
    // `var(--…)` seeds pass this file's structure but fail in antd's colour
    // arithmetic: colorPrimary and colorText collapse to black. Pinning the
    // derived values catches that at unit-test time instead of in a screenshot.
    const light = antdTheme.getDesignToken(antdThemeConfig(false))
    const dark = antdTheme.getDesignToken(antdThemeConfig(true))
    expect(light.colorPrimary).toBe('#1f2329')
    expect(light.colorText).not.toBe('rgba(0,0,0,0.88)')
    expect(light.colorBgContainer).toBe('#ffffff')
    expect(light.colorBorder).toBe('#e5e7eb')
    expect(dark.colorPrimary).toBe('#c7c8cb')
    expect(dark.colorBgContainer).toBe('#1f2329')
    expect(dark.colorText).not.toBe('rgba(0,0,0,0.88)')
    expect(dark.colorText).not.toBe('rgba(0,0,0,0.85)')
  })

  it('selects a theme algorithm for each appearance', () => {
    expect(antdThemeConfig(false).algorithm).toBeDefined()
    expect(antdThemeConfig(true).algorithm).toBeDefined()
    // Each appearance carries its own seeds: the roles have concrete values per
    // theme block, and antd derives its ramps from them.
    expect(antdThemeConfig(true).token).not.toEqual(antdThemeConfig(false).token)
  })

  it('pins each status surface to a declared soft or border role', () => {
    // The failure this pins: tag and alert tints falling out of antd's arithmetic
    // ramp, which is a desaturated approximation (`green1` from `#17835c` is
    // grey) and never moves when a status role is edited.
    const dangling = Object.values(statusSurfaceRoles).filter((role) => !declaredRoles.has(role))
    expect(dangling).toEqual([])
    for (const isDark of [false, true]) {
      const block = isDark
        ? tokensCss.slice(tokensCss.indexOf('html.dark {'), tokensCss.lastIndexOf('\n}'))
        : tokensCss.slice(tokensCss.indexOf(':root {'), tokensCss.indexOf('\n}'))
      const tokens = seedTokensFor(isDark)
      for (const [alias, role] of Object.entries(statusSurfaceRoles)) {
        const appearance = isDark ? 'dark' : 'light'
        const declared = block.match(new RegExp(`--${role}\\s*:\\s*([^;]+);`))?.[1]?.trim()
        expect(declared, `${appearance} ${role}`).toBeDefined()
        expect(tokens[alias as keyof typeof statusSurfaceRoles], `${appearance} ${alias}`).toBe(declared)
      }
    }
  })

  it('resolves status tags to the token roles instead of the derived ramp', () => {
    // What a `color="success"` tag, a `StatusBadge` and an Alert actually paint:
    // the status role is their text, the soft role their fill and the border role
    // their outline.
    const light = antdTheme.getDesignToken(antdThemeConfig(false))
    const dark = antdTheme.getDesignToken(antdThemeConfig(true))
    expect(light.colorSuccess).toBe('#15803d')
    expect(light.colorSuccessBg).toBe('#dcfce7')
    expect(light.colorSuccessBorder).toBe('#86efac')
    expect(light.colorWarningBg).toBe('#fff7ed')
    expect(light.colorErrorBg).toBe('#fee2e2')
    expect(light.colorInfoBg).toBe('#eff6ff')
    expect(light.colorErrorBorder).toBe('#fecaca')
    expect(light.colorWarningBorder).toBe('#fde68a')
    expect(light.colorInfoBorder).toBe('#bfdbfe')
    expect(dark.colorSuccessBg).toBe('#1f3b31')
    expect(dark.colorSuccessBorder).toBe('#2f5b43')
    expect(dark.colorWarningBg).toBe('#3b3024')
    expect(dark.colorErrorBg).toBe('#3b2329')
    expect(dark.colorInfoBg).toBe('#233148')
    expect(dark.colorErrorBorder).toBe('#66363b')
    expect(dark.colorWarningBorder).toBe('#6b532a')
    expect(dark.colorInfoBorder).toBe('#38547a')
  })

  it('keeps the component corrections by role', () => {
    expect(componentTokens?.Table?.headerColor).toBe('var(--color-text-weak)')
    expect(componentTokens?.Table?.headerBg).toBe('transparent')
    expect(componentTokens?.Table?.headerSplitColor).toBe('transparent')
    expect(componentTokens?.Table?.rowHoverBg).toBe('var(--color-hover)')
    expect(componentTokens?.Segmented?.trackBg).toBe('var(--color-lane)')
    expect(componentTokens?.Segmented?.itemSelectedBg).toBe('var(--color-surface-raised)')
    expect(componentTokens?.Statistic?.contentFontSize).toBe('var(--font-size-xl)')
  })

  it('keeps small text and status foregrounds readable in both appearances', () => {
    for (const isDark of [false, true]) {
      const tokens = antdTheme.getDesignToken(antdThemeConfig(isDark))
      const appearance = isDark ? 'dark' : 'light'
      expect(tokens.colorTextPlaceholder).toBe(tokens.colorTextTertiary)
      expect(contrast(tokens.colorTextTertiary, tokens.colorBgContainer), `${appearance} tertiary text`).toBeGreaterThanOrEqual(4.5)
      expect(contrast(tokens.colorTextTertiary, tokens.colorBgLayout), `${appearance} page tertiary text`).toBeGreaterThanOrEqual(4.5)
      for (const [foreground, background] of [
        [tokens.colorSuccess, tokens.colorSuccessBg],
        [tokens.colorWarning, tokens.colorWarningBg],
        [tokens.colorError, tokens.colorErrorBg],
        [tokens.colorInfo, tokens.colorInfoBg],
      ]) {
        expect(contrast(foreground, background), `${appearance} ${foreground} on ${background}`).toBeGreaterThanOrEqual(4.5)
      }
    }
  })
})
