import { theme as antdTheme, type ThemeConfig } from 'antd'
import tokenCss from './tokens.css?raw'

/**
 * Ant Design reads the same roles the stylesheets read — through concrete
 * values parsed from `src/shell/tokens.css`.
 *
 * A `var(--…)` seed does not work for Ant Design: the theme derives hover,
 * active, border and fill ramps arithmetically (`@ant-design/colors`), and a
 * variable string is not a colour it can compute. Handing it `var(--color-accent)`
 * yielded `colorPrimary: #000000` and `colorText: rgba(0,0,0,0.88)` — black
 * buttons and black text in both themes.
 *
 * So the tokens file stays the only declaration and this module reads its two
 * theme blocks (light `:root`, dark `html.dark`) as text and maps each Ant
 * Design seed from the role it names. There is no second palette to keep in
 * sync: a colour edit in `tokens.css` changes the parsed value at module load,
 * and both appearances are computed in memory, so switching themes needs no
 * build step.
 */
const lightRoles = parseRoleBlock(':root')
const darkRoles = { ...lightRoles, ...parseRoleBlock('html.dark') }

/**
 * The seed-to-role map: every Ant Design seed names one token role, and the
 * value comes from `tokens.css`. Numeric seeds (radius, type size) read their
 * role's pixel value.
 */
export const seedRoles = {
  colorPrimary: 'color-accent',
  colorInfo: 'color-info',
  colorLink: 'color-accent',
  colorSuccess: 'color-online',
  colorWarning: 'color-warning',
  colorError: 'color-danger',
  colorTextBase: 'color-text',
  colorText: 'color-text',
  colorTextSecondary: 'color-text-weak',
  colorTextTertiary: 'color-text-sub',
  colorTextLightSolid: 'color-accent-fg',
  colorBgBase: 'color-surface',
  colorBgLayout: 'color-bg',
  colorBgContainer: 'color-surface',
  colorBgElevated: 'color-surface-raised',
  colorBorder: 'color-line',
  colorBorderSecondary: 'color-line-soft',
  colorSplit: 'color-line-soft',
  colorFillQuaternary: 'color-hover',
  colorPrimaryHover: 'color-accent-deep',
  colorPrimaryBg: 'color-accent-soft',
  colorPrimaryBgHover: 'color-line-soft',
  colorPrimaryBorder: 'color-line',
  colorPrimaryBorderHover: 'color-text-sub',
  controlItemBgActive: 'color-hover',
  controlItemBgActiveHover: 'color-line-soft',
  controlOutline: 'color-focus-ring',
  hoverBorderColor: 'color-line',
  activeBorderColor: 'color-line',
  colorBgMask: 'color-mask',
  fontFamily: 'font-sans',
  fontFamilyCode: 'font-num',
} as const

/** Seeds that are numeric tokens rather than colours. */
export const seedNumberRoles = {
  borderRadius: 'radius-md',
  borderRadiusSM: 'radius-sm',
  borderRadiusXS: 'radius-xs',
  borderRadiusLG: 'radius-lg',
  fontSize: 'font-size-sm',
} as const

/**
 * Ant Design derives a status tag's or alert's tinted surface and border from
 * the status seed through its arithmetic ramp. The ramp is a desaturated
 * approximation — `green1` from `#17835c` is grey — so those aliases are pinned
 * to the soft and border roles instead of being derived. `Tag`'s status
 * variants and `Alert` read exactly these tokens.
 */
export const statusSurfaceRoles = {
  colorSuccessBg: 'color-online-soft',
  colorSuccessBorder: 'color-online-border',
  colorWarningBg: 'color-warning-soft',
  colorWarningBorder: 'color-warning-border',
  colorErrorBg: 'color-danger-soft',
  colorErrorBorder: 'color-danger-border',
  colorInfoBg: 'color-info-soft',
  colorInfoBorder: 'color-info-border',
} as const

export type SeedTokens = {
  [Key in keyof typeof seedRoles]: string
} & {
  [Key in keyof typeof seedNumberRoles]: number
} & {
  [Key in keyof typeof statusSurfaceRoles]: string
}

export function seedTokensFor(isDark: boolean): SeedTokens {
  const roles = isDark ? darkRoles : lightRoles
  const color = (name: string): string => {
    const value = roles[`--${name}`]
    if (!value) throw new Error(`tokens.css does not declare --${name}`)
    return value
  }
  const size = (name: string): number => Number.parseFloat(color(name))
  const tokens = {} as Record<string, string | number>
  for (const [seed, role] of Object.entries(seedRoles)) tokens[seed] = color(role)
  for (const [seed, role] of Object.entries(seedNumberRoles)) tokens[seed] = size(role)
  for (const [alias, role] of Object.entries(statusSurfaceRoles)) tokens[alias] = color(role)
  return tokens as SeedTokens
}

/**
 * Per-component corrections. Each entry exists because Ant Design's own
 * derivation produces a value that does not match the console's layer model —
 * a table header painted with an opaque fill, a drawer that floats above the
 * shell header.
 */
export const componentTokens: ThemeConfig['components'] = {
  Table: {
    headerBg: 'transparent',
    headerColor: 'var(--color-text-weak)',
    headerSplitColor: 'transparent',
    borderColor: 'var(--color-line-soft)',
    rowHoverBg: 'var(--color-hover)',
    cellPaddingBlock: 12,
    cellPaddingInline: 16,
    cellPaddingBlockMD: 10,
    cellPaddingBlockSM: 8,
  },
  Button: {
    fontWeight: 500,
  },
  Segmented: {
    trackBg: 'var(--color-lane)',
    trackPadding: 2,
    itemColor: 'var(--color-text-weak)',
    itemHoverColor: 'var(--color-text)',
    itemHoverBg: 'var(--color-hover)',
    itemSelectedBg: 'var(--color-surface-raised)',
    itemSelectedColor: 'var(--color-text)',
  },
  Statistic: {
    contentFontSize: 'var(--font-size-xl)',
  },
  Drawer: { zIndexPopup: 1000 },
}

export function antdThemeConfig(isDark: boolean): ThemeConfig {
  return {
    token: seedTokensFor(isDark),
    algorithm: isDark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
    components: componentTokens,
  }
}

/** Reads the declarations of one block (`:root` or `html.dark`) as `--role -> value`. */
function parseRoleBlock(selector: string): Record<string, string> {
  const css = tokenCss.replace(/\/\*[\s\S]*?\*\//g, '')
  const start = css.indexOf(`${selector} {`)
  if (start === -1) throw new Error(`tokens.css has no ${selector} block`)
  const open = css.indexOf('{', start)
  const close = css.indexOf('\n}', open)
  if (close === -1) throw new Error(`tokens.css block ${selector} is not closed`)
  const body = css.slice(open + 1, close)
  const roles: Record<string, string> = {}
  for (const match of body.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    const name = match[1]
    const value = match[2]
    if (name && value) roles[name] = value.trim()
  }
  return roles
}
