# The console style contract

Every surface the console build owns — the shell, the built-in plugins and any
page a built-in plugin contributes — reads style from the same four layers. The
point of the layering is that a change made once reaches every plugin; a change
made anywhere else reaches only the plugin that made it, which is the failure this
document exists to prevent.

A runtime ESM plugin is not compiled by this build: Tailwind scans `src/` only, so
a class it writes by name is not generated. Its styling contract is the role
variables (`var(--color-*)`, `var(--radius-*)` and the rest of `tokens.css`) and
the shell's DOM structure; the sample fixture shows that form. It follows the
console's theme because the variables flip with `html.dark`, not because its own
class names are compiled.

`npm run check:ui` (wired into `npm run verify` and CI) fails when any file
breaks a rule below.

## 1. Roles: `src/shell/tokens.css`

The only file that declares a colour, radius, type size, shadow or duration.
Every role is declared twice, once under `:root` (light) and once under
`html.dark`; a role declared in one theme and not the other is a bug.

Three consumers read the same declarations:

| Consumer                     | Reads through                                                               |
| ---------------------------- | --------------------------------------------------------------------------- |
| Shell and plugin stylesheets | `var(--color-*)`                                                            |
| Tailwind utilities           | `src/shell/tailwind.css`, `@theme inline` aliases                           |
| Ant Design components        | `src/shell/design-tokens.ts`, seeds parsed from the token file's two blocks |

Adding a role means adding it in all three places, in both themes. Removing one
means removing every read of it — the check reports undefined reads. The terminal
roles are mapped too (`text-terminal-danger`, `bg-terminal-bg`, …), because the
terminal strips inside an ordinary panel still read them from a component.

Ant Design seeds cannot be `var(--…)` strings: antd derives hover, active, border
and fill ramps arithmetically, and a variable string collapses the whole palette to
black. `design-tokens.ts` therefore imports `tokens.css?raw`, reads the light and
dark blocks, and maps each seed from the role it names — the token file stays the
only declaration, and each appearance re-derives from its own values.

The status seeds cover the semantic colours, but antd's arithmetic ramp is a
desaturated approximation of them (`green1` from `#17835c` is grey). The soft fill
and outline a status tag or alert paints are therefore roles of their own
(`--color-online-soft`, `--color-online-border`, and the warning, danger and info
pairs), and `design-tokens.ts` pins `colorSuccessBg`/`Border`,
`colorWarningBg`/`Border`, `colorErrorBg`/`Border` and `colorInfoBg`/`Border` to
them. `Tag`'s status variants and `Alert` read those tokens, so a status role edit
moves the tag fill, the tag text and the alert together.

Neutral page, container and lane roles carry the layout; the brand accent is
ink in the light appearance and inverse ink in the dark appearance. Status
colours remain semantic rather than becoming brand colours. Tertiary text and each status
foreground keep at least 4.5:1 contrast on the surface where small text renders,
in both appearances; `styles.test.ts` checks those pairs so a palette polish
cannot silently make a label unreadable.

## 2. Utilities: `src/shell/tailwind.css`

Utility names are aliases, never values. `bg-brand` is `var(--color-accent)`, so
a token edit moves it. Three mechanisms keep this honest:

- `--color-*: initial` clears Tailwind's stock palette. `text-gray-500` no longer
  compiles, so a plugin cannot silently opt out of the theme.
- `--text-*: initial` and `--radius-*: initial` do the same for type sizes
  (`text-2xl`) and the radius scale (bare `rounded`, `rounded-xl`,
  `rounded-[7px]`). The console has six type steps and four radii; a seventh is
  drift. `rounded-full` survives on purpose: a circle is a shape, not a step; a
  single corner keeps a step too (`rounded-t-sm`, not `rounded-t`).
- `--shadow-*: initial`, the inset/drop/text shadow namespaces and
  `--ease-*: initial` clear Tailwind's stock depth and motion. The three shadow
  roles are the whole depth scale, and the transition utilities read the duration
  and ease roles by default (`--default-transition-duration` and
  `--default-transition-timing-function`), so `transition-opacity` or
  `transition` moves when a motion token does.

The mapped vocabulary:

| Purpose     | Utilities                                                                                 |
| ----------- | ----------------------------------------------------------------------------------------- |
| Surfaces    | `bg-page` `bg-surface` `bg-surface-raised` `bg-lane` `bg-hover`                           |
| Lines       | `border-line` `border-line-soft`                                                          |
| Brand       | `bg-brand` `bg-brand-soft` `bg-brand-deep` `text-brand` `text-brand-deep` `text-brand-fg` |
| Text        | `text-ink` `text-ink-weak` `text-ink-sub`                                                 |
| Status      | `text-online` `bg-online-soft` `border-online-border` and the warning/danger/info pairs   |
| Terminal    | `bg-terminal-bg` `text-terminal-ink` `text-terminal-danger` and the other terminal roles  |
| Type        | `text-2xs` `text-xs` `text-sm` `text-base` `text-lg` `text-xl`                            |
| Radius      | `rounded-xs` `rounded-sm` `rounded-md` `rounded-lg`                                       |
| Depth       | `shadow-card` `shadow-hover` `shadow-pop`                                                 |
| Motion      | `duration-fast` `ease-out`                                                                |
| Type family | `font-sans` `font-mono`                                                                   |

Never `dark:` — the variables flip with `html.dark`, and a `dark:` prefix
duplicates the decision in a second place.

## 3. Primitives: `src/shell/components/`

The block vocabulary every page composes instead of writing class-name strings.
A primitive owns colour, radius and spacing; a caller may pass `className` for
positioning only.

| Import                                                           | Replaces                                                                                                                                                         |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Panel`, `PanelBody`, `PanelToolbar`                             | `console-panel`, `console-panel-body`, `console-toolbar`, `agentenv-section`, and the ad-hoc `rounded border border-[var(--color-line-soft)] p-3` blocks         |
| `MetricGroup`, `Metric`                                          | a KPI row in one frame, with grid-gap separators, auto-fit columns, one value scale and an optional icon/caption                                                 |
| `Card`                                                           | the smaller bordered block inside a panel (repeating editor entry, preview card, nested form section); `tone="sunken"` fills it with the lane colour             |
| `Section`, `SectionTitle`                                        | `console-section` + a hand-rolled `Typography.Title` heading, and the repeated h3 class string a toolbar wrote by hand                                           |
| `Field`, `FieldGrid`, `RowGrid`                                  | `console-form-field`, `console-form-grid`, `console-key-value-row`, `console-inline-row`                                                                         |
| `GroupTitle`                                                     | the per-panel bold caption with a rule under it (`span` covers the grid-spanning form case)                                                                      |
| `KeyValueEditor`                                                 | both key/value list editors (workloads' resource form and netmgmt's policy form)                                                                                 |
| `CodeBlock`                                                      | the repeated eleven-utility `<pre>` string; `plain` composes inside an existing bordered card, `wrap="anywhere"` for JSON dumps                                  |
| `PageHeader`                                                     | hand-rolled `<h2>`/`Typography.Title level={2}` page headers                                                                                                     |
| `ViewHeader`                                                     | a nested view's hand-rolled `Typography.Title level={4}` + description + `ml-auto` action row                                                                    |
| `LoadingState`, `ErrorState`, `EmptyState`                       | both `StateBlock` copies and every bare `Spin`/`Empty` block (`ErrorState.tone` carries the caller's severity, `alertTypeOf` maps it to Alert)                   |
| `StatusBadge`, `statusTone`, `toneTagColor`, `toneTimelineColor` | ad-hoc `Tag color={...}` status mapping and Ant Design preset names (`green`, `orange`, …); a tone maps to the token-backed status palette and to a Timeline dot |
| `EChart`                                                         | the two chart wrappers (monitoring, netmgmt); theme comes from `ThemeContext` via `useThemeDark`, not a `ctx` prop                                               |

`StatusBadge` carries a tone dot as well as colour and readable text. Shell-owned
native buttons share a neutral `:focus-visible` ring and respect reduced motion;
an interactive filter is a native `Button` with `aria-pressed`, not a clickable
status `Tag`.

Tables stay on Ant Design `Table`. It already owns sorting, selection, pagination
and the empty slot, and each plugin keeps those data contracts. The agentenv
plugin's private `AgentEnvTable` handles one dense-list overflow convention that
no other plugin needs, so the shell does not wrap `Table` in a second component.
Reconsider a shared thin wrapper when a second plugin needs the same column
overflow behavior.

## 4. What the check rejects

| Rejected                                                                | Because                                                                                                |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `var(--color-*)` not declared in `tokens.css`                           | renders as nothing at all                                                                              |
| a colour literal in a stylesheet outside `tokens.css`                   | bypasses light/dark                                                                                    |
| a `:root` or `html.dark` block outside `tokens.css`                     | a second palette                                                                                       |
| a colour literal in a component's `className` or inline `style`         | bypasses the theme                                                                                     |
| `text-gray-500`, `bg-white`, `text-white` and the stock palette         | opts out of the theme silently                                                                         |
| `text-2xl`, `text-[16px]`, bare `rounded`, `rounded-[7px]`, `rounded-t` | off-scale: the type and radius steps above are the whole scale; a corner keeps a step (`rounded-t-sm`) |
| a project-prefixed class in a component with no stylesheet rule         | a dead hook: the style was deleted and the call site silently lost it                                  |
| an Ant Design preset colour name as a string (`color="blue"`)           | picks from Ant Design's fixed ramp, which no token edit moves; name a Tone instead or read a role      |
| `shadow-md`, `ease-in`, `duration-300`                                  | stock depth or motion: Tailwind's defaults stay behind the shadow/duration/ease roles                  |

A canvas renderer cannot resolve a CSS variable, so chart option builders emit role
references (`var(--chart-1)`, `var(--color-text-weak)`, …) and the shell's `EChart`
wrapper resolves them once at the canvas boundary via `resolveColorsIn`. The chart
palette is declared only in `tokens.css`; `src/domain/chart-tokens.ts` is the role list
the builders cycle.

## Verification

```
npm run check:ui     # the contract above
npm run verify       # format, lint, contract, typecheck, unit, build
```

`npx playwright test --grep-invert "visual regression"` covers behaviour; the
visual baselines are an OS-specific local check and remain reviewed by eye.
