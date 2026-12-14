import { theme as antdTheme, type ThemeConfig } from 'antd'

/**
 * Ant Design reads the same roles the stylesheets read.
 *
 * Every value below is a `var(--*)` from `src/shell/tokens.css`, resolved
 * against the active theme at render time. There is no second palette here,
 * which is what lets one token edit move the shell CSS, every Tailwind
 * utility, every plugin stylesheet and every Ant Design component together.
 *
 * Ant Design derives its ramps (hover, active, borders, fills) from these seeds
 * arithmetically, and a derived colour cannot be computed from a `var()`. The
 * seeds below are the roles that matter most; where a component needs a derived
 * value that reads wrong, it is corrected in `componentTokens` — still by role,
 * never by literal.
 */
const role = (name: string) => `var(--${name})`

export const seedTokens = {
  colorPrimary: role('color-accent'),
  colorInfo: role('color-info'),
  colorLink: role('color-accent'),
  colorSuccess: role('color-online'),
  colorWarning: role('color-warning'),
  colorError: role('color-danger'),
  colorTextBase: role('color-text'),
  colorBgBase: role('color-surface'),
  colorBgLayout: role('color-bg'),
  colorBorder: role('color-line'),
  colorBorderSecondary: role('color-line-soft'),
  colorBgContainer: role('color-surface'),
  colorBgElevated: role('color-surface-raised'),
  colorFillQuaternary: role('color-hover'),
  colorSplit: role('color-line-soft'),
  colorBgMask: role('color-mask'),
  borderRadius: 8,
  borderRadiusLG: 12,
  fontFamily: role('font-sans'),
  fontFamilyCode: role('font-num'),
  fontSize: 13,
}

/**
 * Per-component corrections. Each entry exists because Ant Design's own
 * derivation produces a value that does not match the console's layer model —
 * a table header painted with an opaque fill, a drawer that floats above the
 * shell header. Add a correction only with the token role that should win.
 */
export const componentTokens: ThemeConfig['components'] = {
  Table: {
    headerBg: 'transparent',
    headerColor: role('color-text-sub'),
  },
  Drawer: { zIndexPopup: 1000 },
}

export function antdThemeConfig(isDark: boolean): ThemeConfig {
  return {
    token: seedTokens,
    algorithm: isDark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
    components: componentTokens,
  }
}
