/**
 * Token references the chart option builders emit.
 *
 * A canvas cannot resolve a CSS variable: ECharts parses colours itself, so a
 * builder that wrote `var(--chart-1)` straight into an option would paint
 * nothing. The option builders therefore emit the reference, and the shell's
 * `EChart` wrapper resolves it to the concrete role value at the canvas
 * boundary (see `src/shell/token-values.ts`). The palette itself stays in
 * `src/shell/tokens.css`, so a token edit still reaches every chart.
 */
export const CHART_COLORS: string[] = [
  'var(--chart-1)',
  'var(--chart-2)',
  'var(--chart-3)',
  'var(--chart-4)',
  'var(--chart-5)',
  'var(--chart-6)',
]

/** The chart-series colour for the nth series, cycling through the role list. */
export function chartColor(index: number): string {
  return CHART_COLORS[index % CHART_COLORS.length]!
}
