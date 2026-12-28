import { msg } from '@/shell/i18n/messages'
/**
 * How a monitor panel renders one Prometheus value.
 *
 * The cluster monitor used `Number(... || 0)`, so a failed query and an empty
 * result both rendered as `0 个节点` / `0.0%` -- indistinguishable from a real
 * reading, and worse on the percentage panels where a failed query looked
 * exactly like a fully loaded cluster.
 */
export function formatMetricValue(value: number | null | undefined, unit: string, percent = false): string {
  // `null` is "the backend has no answer", which must not become a number.
  if (value === null || value === undefined || !Number.isFinite(value)) return msg('无数据')
  if (percent) return `${(value * 100).toFixed(1)}%`
  return `${value.toLocaleString()} ${unit}`
}

/** Whether a monitor panel should show its retry affordance instead of a value. */
export function metricFailed(isError: boolean, value: number | null | undefined): boolean {
  return isError || value === null || value === undefined
}
