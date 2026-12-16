#!/usr/bin/env node
/**
 * Keeps the console on one style contract.
 *
 * The failure this prevents: a plugin writes its own colour, radius, type size
 * or ad-hoc class name, a later token change reaches the shell and the plugins
 * that happened to comply, and every other surface keeps the old look. Detecting
 * that by eye has not worked, so it is checked here and wired into `verify`.
 *
 * Rules:
 *   1. Every `var(--*)` a stylesheet or component reads must be declared in
 *      `src/shell/tokens.css`. An undefined role renders as nothing at all.
 *   2. No colour literal belongs in a stylesheet outside the token file.
 *   3. Only the token file declares colour; a second `:root` palette is drift.
 *   4. No banned or stock-palette utility class.
 *   5. No off-scale type size or radius.
 *   6. No colour literal in a component's `className` or inline `style`.
 *   7. A project-prefixed class in a component must exist in a stylesheet.
 *   8. No Ant Design preset colour name as a string: `color="blue"` picks from a
 *      fixed ramp that no token edit moves. Name a Tone instead.
 *   9. No stock shadow or motion utility: Tailwind's default shadows, easings and
 *      numeric durations stay behind a token edit. Use the mapped roles.
 *
 * Run: node scripts/check-ui-contract.mjs
 */

import { readdirSync, readFileSync } from 'node:fs'
import { extname, join, relative, resolve } from 'node:path'

// An explicit root lets the checker's own regression tests exercise it against a
// fixture without touching the application tree. `npm run check:ui` passes none.
const repoRoot = resolve(process.argv[2] || join(import.meta.dirname, '..'))
const srcRoot = join(repoRoot, 'src')
const tokenFile = join(srcRoot, 'shell', 'tokens.css')

const cssExtensions = new Set(['.css'])
const sourceExtensions = new Set(['.ts', '.tsx'])

/** Class names that must never appear again; each names its replacement. */
const bannedClassNames = [
  ['text-gray-400', 'text-ink-sub'],
  ['text-gray-500', 'text-ink-weak'],
  ['bg-white', 'bg-surface'],
  ['text-white', 'text-brand-fg'],
  ['bg-black', 'bg-page'],
]

/** Stock Tailwind palette families the theme deliberately drops. */
const stockPalette =
  /(?:bg|text|border|ring|fill|stroke|divide|outline|from|via|to|placeholder|decoration|shadow|accent|caret)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)(?:-\d{2,3})?(?![\w-])/g

function walk(directory, extensions, files = []) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
    const path = join(directory, entry.name)
    if (entry.isDirectory()) walk(path, extensions, files)
    else if (extensions.has(extname(entry.name))) files.push(path)
  }
  return files
}

/**
 * Blanks out comments while keeping offsets, so a documented example such as
 * `var(--color-*)` is not read as a real token reference and the line numbers
 * reported still point at the original source.
 */
function stripComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, (line) => ' '.repeat(line.length))
}

/** Line number of `index` inside `text`, 1-based. */
function lineOf(text, index) {
  let line = 1
  for (let cursor = 0; cursor < index; cursor += 1) if (text[cursor] === '\n') line += 1
  return line
}

/**
 * Keeps only a component's class-bearing lines and remembers where each came
 * from. Scanning the filtered text catches a token split across the line by
 * `prettier`, and `sourceIndex` maps the match back to its real offset so a
 * report names the call site rather than the top of the file.
 */
function classLinesOf(text) {
  const kept = []
  const sourceStarts = []
  let offset = 0
  for (const line of text.split('\n')) {
    if (/\b(?:className|classNames|label|title)\s*[:=]|(?:^|[^\w])cn\(/.test(line)) {
      kept.push(line)
      sourceStarts.push(offset)
    }
    offset += line.length + 1
  }
  const filteredStarts = []
  let filteredOffset = 0
  for (const line of kept) {
    filteredStarts.push(filteredOffset)
    filteredOffset += line.length + 1
  }
  return {
    text: kept.join('\n'),
    sourceIndex(index) {
      let line = filteredStarts.length - 1
      while (line > 0 && filteredStarts[line] > index) line -= 1
      return sourceStarts[line] + (index - filteredStarts[line])
    },
  }
}

const declaredRoles = new Set()
const tokenText = readFileSync(tokenFile, 'utf8')
for (const match of tokenText.matchAll(/^\s+--([a-z0-9-]+)\s*:/gm)) declaredRoles.add(`--${match[1]}`)

const problems = []

function report(file, text, index, message) {
  problems.push(`${relative(repoRoot, file)}:${lineOf(text, index)} ${message}`)
}

// Rule 1 — undefined roles. Both stylesheets and components read tokens.
//
// Tests are exempt: they deliberately probe a role that is not declared (the
// resolver's fallback path), and that probe is the point of the test.
for (const file of walk(srcRoot, new Set([...cssExtensions, ...sourceExtensions]))) {
  if (/\.test\.(?:ts|tsx)$/.test(file)) continue
  const text = stripComments(readFileSync(file, 'utf8'))
  for (const match of text.matchAll(/var\((--[a-z0-9-]+)/g)) {
    if (!declaredRoles.has(match[1])) {
      report(file, text, match.index, `reads ${match[1]} which src/shell/tokens.css does not declare`)
    }
  }
}

// Rule 2 — colour literals. The token file owns every literal in the console.
for (const file of walk(srcRoot, cssExtensions)) {
  if (file === tokenFile) continue
  const text = stripComments(readFileSync(file, 'utf8'))
  // Comments and waypoints are not values.
  for (const match of text.matchAll(
    /^[^/*]*?(?:^|:|\s|;)(?:background(?:-color)?|color|border(?:-color)?|box-shadow|fill|stroke|outline(?:-color)?)[^;]*?(#[0-9a-fA-F]{3,8}|rgba?\(|hsla?\()/gm,
  )) {
    report(file, text, text.indexOf(match[1], match.index), `declares the literal ${match[1]}; use a token role`)
  }
}

// Rule 3 — a second palette.
for (const file of walk(srcRoot, cssExtensions)) {
  if (file === tokenFile) continue
  const text = stripComments(readFileSync(file, 'utf8'))
  for (const match of text.matchAll(/(?:^|\n)(:root|html\.dark)\s*\{/g)) {
    report(file, text, match.index, `declares a theme block; palettes live only in src/shell/tokens.css`)
  }
}

// Rule 4 — banned and stock-palette classes in components.
for (const file of walk(srcRoot, sourceExtensions)) {
  const text = stripComments(readFileSync(file, 'utf8'))
  for (const [banned, replacement] of bannedClassNames) {
    const escaped = banned.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
    for (const match of text.matchAll(new RegExp(`\\b${escaped}(?![\\w-])`, 'g'))) {
      report(file, text, match.index, `uses ${banned}; use ${replacement}`)
    }
  }
  for (const match of text.matchAll(stockPalette)) {
    report(file, text, match.index, `uses the stock palette class ${match[0]}; use a token-mapped name`)
  }
}

// Rule 5 — off-scale type sizes and radii, and arbitrary pixel values for them.
// The scale exists so a page reads as the same hierarchy everywhere; a size
// outside it is a local decision that never reaches the other plugins.
// A colour written as an arbitrary value (`text-[var(--color-…)]`) is not a
// size; it is caught by the colour-literal rules instead.
const offScaleSize = /\btext-(?:sm|base|lg|xl|2xl|3xl|4xl|5xl|6xl|7xl|8xl|9xl)(?![\w-])|\btext-\[(?!var\(--color)[^\]]*\]/g
// Any `rounded` token: bare, a size, a single corner (`rounded-t`, `rounded-t-sm`) or an
// arbitrary value. Clearing `--radius-*` removed the default `rounded-t`, so a corner
// without one of the mapped steps compiles to nothing at all.
const radiusToken = /\brounded(?:-(?:[a-z0-9]+|\[[^\]]*\]))*(?![\w-])/g
const mappedRadius = /^rounded(?:-(?:t|r|b|l|s|e|tl|tr|bl|br|ss|se|ee|es))?-(?:xs|sm|md|lg|full)$/
for (const file of walk(srcRoot, new Set(['.tsx']))) {
  const text = stripComments(readFileSync(file, 'utf8'))
  // Only class-bearing lines are scanned. A domain module may legitimately
  // name a local `rounded` or write `text` in prose; a class token lives on a
  // line that also names where it is applied.
  const classLines = classLinesOf(text)
  for (const match of classLines.text.matchAll(offScaleSize)) {
    // The mapped steps are exactly 2xs/xs/sm/base/lg/xl; anything else, and any
    // arbitrary pixel value, is reported.
    const name = match[0]
    if (!/^text-(?:2xs|xs|sm|base|lg|xl)$/.test(name)) {
      report(
        file,
        text,
        classLines.sourceIndex(match.index),
        `uses the off-scale type size ${name}; the steps are text-2xs/xs/sm/base/lg/xl`,
      )
    }
  }
  for (const match of classLines.text.matchAll(radiusToken)) {
    if (mappedRadius.test(match[0])) continue
    report(
      file,
      text,
      classLines.sourceIndex(match.index),
      `uses the off-scale radius ${match[0].trim()}; the steps are rounded-xs/sm/md/lg, a single corner uses rounded-t-xs/sm/md/lg, and rounded-full is a shape`,
    )
  }
}

// Rule 6 — a colour literal inside a className or an inline style object.
//
// Scoped to components: a chart palette assembled in a domain module is a
// deliberate, named constant (canvas renderers cannot resolve a CSS variable),
// and it is declared as one list rather than scattered at call sites.
for (const file of walk(srcRoot, new Set(['.tsx']))) {
  const text = readFileSync(file, 'utf8')
  for (const match of text.matchAll(/className=["'`][^"'`]*(#[0-9a-fA-F]{3,8}|rgba?\(|hsla?\()/g)) {
    report(file, text, match.index, `puts the literal ${match[1]} in a className; map it to a token role`)
  }
  for (const match of text.matchAll(/(?:style=\{\{|color:|background:)[^{}\n]*?(#[0-9a-fA-F]{3,8})\s*['"]?/g)) {
    // Dynamic values and chart/terminal palettes are declared in the token file or
    // the domain layer, not inline; report only the literal-in-inline case.
    if (match[1]) report(file, text, match.index, `puts the literal ${match[1]} in an inline style; use a token role`)
  }
}

// Rule 7 — a project class name in a component must exist in a stylesheet.
//
// The failure this catches had already happened: a refactor deleted the CSS
// rules for twelve agentenv editor grids while their `className` references
// stayed, so the grids silently lost their columns and nothing failed. The
// console utility vocabulary is Tailwind and the primitives, not custom class
// names; a custom prefix that has no rule is a dead hook.
//
// Only the known project prefixes are checked, because a Tailwind utility is
// legitimate without a rule in any file, and `plugin-console-*`, `shell-*` and
// similar names live in the shell stylesheets that this scan reads.
const projectPrefixes = ['agentenv-', 'console-', 'plugin-console-', 'header-', 'scope-', 'login-', 'space-', 'terminal-', 'shell-']
const definedClasses = new Set()
for (const file of walk(srcRoot, cssExtensions)) {
  const text = stripComments(readFileSync(file, 'utf8'))
  for (const match of text.matchAll(/\.([a-zA-Z][a-zA-Z0-9_-]*)/g)) definedClasses.add(match[1])
}
for (const file of walk(srcRoot, new Set(['.tsx']))) {
  const text = stripComments(readFileSync(file, 'utf8'))
  for (const match of text.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\})/g)) {
    const value = match[1] ?? match[2] ?? ''
    for (const token of value.split(/\s+/)) {
      // Interpolations, Tailwind utilities and variants are not project hooks.
      if (!token || token.includes('$') || token.includes(':')) continue
      if (!projectPrefixes.some((prefix) => token.startsWith(prefix))) continue
      if (!definedClasses.has(token)) {
        report(file, text, match.index, `uses the class ${token}, which no stylesheet defines`)
      }
    }
  }
}

// Rule 8 — Ant Design preset palette names are not a semantic tone.
//
// `color="blue"` on a Tag picks from Ant Design's fixed preset ramp, which the
// token file cannot move: editing a status role reached the shell and the
// plugins that used the bridged status palette, and missed every `blue`/`gold`/
// `purple` tag. A Tone (`StatusBadge` or `toneTagColor`) resolves through the
// bridged status roles; a category colour is a role, not a preset name. The
// semantic status names (`success`, `warning`, `error`, `processing`, `default`)
// stay legal because they now read the token-backed status palette.
const presetPaletteName = /(['"`])(blue|purple|cyan|green|magenta|pink|red|orange|yellow|volcano|geekblue|gold|lime)\1/g
for (const file of walk(srcRoot, sourceExtensions)) {
  if (/\.test\.(?:ts|tsx)$/.test(file)) continue
  const text = stripComments(readFileSync(file, 'utf8'))
  for (const match of text.matchAll(presetPaletteName)) {
    report(
      file,
      text,
      match.index,
      `names the Ant Design preset colour ${match[0]} as a string; use a Tone through StatusBadge/toneTagColor, or read a token role`,
    )
  }
}

// Rule 9 — stock shadow and motion utilities.
//
// `tokens.css` declares the three shadows, the one duration and the ease.
// Tailwind's shadow and easing namespaces are cleared, so `shadow-sm` and
// `ease-in` compile to nothing; numeric `duration-*` is still a bare Tailwind
// value. The check names the role to use so a regression fails in review rather
// than silently losing a shadow or transition.
const stockShadowOrMotion = [
  {
    pattern: /(?<![\w-])shadow(?:-(?:2xs|xs|sm|md|lg|xl|2xl|inner|none|\[[^\]]*\]))?(?![\w-])/g,
    replacement: 'shadow-card, shadow-hover or shadow-pop',
  },
  {
    pattern: /(?<![\w-])(?:ease-(?:in|in-out|linear|\[[^\]]*\])|duration-(?:[0-9]+(?:\.[0-9]+)?|\[[^\]]*\]))(?![\w-])/g,
    replacement: 'ease-out or duration-fast',
  },
]
for (const file of walk(srcRoot, new Set(['.tsx']))) {
  const text = stripComments(readFileSync(file, 'utf8'))
  const classLines = classLinesOf(text)
  for (const { pattern, replacement } of stockShadowOrMotion) {
    for (const match of classLines.text.matchAll(pattern)) {
      report(
        file,
        text,
        classLines.sourceIndex(match.index),
        `uses the stock shadow/motion utility ${match[0]}; the mapped roles are ${replacement}`,
      )
    }
  }
}

if (problems.length) {
  console.error(`check-ui-contract: ${problems.length} problem(s)\n`)
  for (const problem of problems) console.error(`  ${problem}`)
  console.error('\nRules and the replacement for each name: src/shell/components/README.md')
  process.exitCode = 1
} else {
  console.log(`check-ui-contract: ok (${declaredRoles.size} roles, ${walk(srcRoot, cssExtensions).length} stylesheets)`)
}
