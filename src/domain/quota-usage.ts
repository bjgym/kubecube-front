import { msg } from '@/shell/i18n/messages'
import type { KubeResource } from '@/types/api'
import { quantityForForm, type QuantityFamily } from './kube-quantity'

/**
 * A quota's hard limit and its used amount, in the units the console shows.
 *
 * The tenant quota table reads only `spec.hard`, so a quota that is 90 % consumed
 * looks identical to one nobody has touched -- and the operator who opens this
 * page is usually there because something is about to run out. The used amounts
 * live in `status.used` in the same quantity syntax as the hard limits.
 */

export interface QuotaUsageRow {
  key: string
  label: string
  family: QuantityFamily
  /** The hard limit in the page's own unit, or null when it is not set. */
  hard: number | null
  /** The used amount, or null when the controller has not written it. */
  used: number | null
  /** `used / hard`, or null when there is no limit to compare against. */
  ratio: number | null
  /** The one-line text the table shows, e.g. `3 / 8 Cores（38%）`. */
  text: string
}

const QUOTA_METRICS: Array<{ key: string; label: string; unit: string; family: QuantityFamily }> = [
  {
    key: 'requests.cpu',
    get label() {
      return msg('CPU 请求')
    },
    unit: 'Cores',
    family: 'cpu',
  },
  {
    key: 'limits.cpu',
    get label() {
      return msg('CPU 限制')
    },
    unit: 'Cores',
    family: 'cpu',
  },
  {
    key: 'requests.memory',
    get label() {
      return msg('内存请求')
    },
    unit: 'GiB',
    family: 'memory',
  },
  {
    key: 'limits.memory',
    get label() {
      return msg('内存限制')
    },
    unit: 'GiB',
    family: 'memory',
  },
  {
    key: 'requests.nvidia.com/gpu',
    get label() {
      return msg('GPU 请求')
    },
    get unit() {
      return msg('卡')
    },
    family: 'count',
  },
  {
    key: 'requests.storage',
    get label() {
      return msg('存储请求')
    },
    unit: 'GiB',
    family: 'memory',
  },
  {
    key: 'pods',
    get label() {
      return msg('Pod 数')
    },
    get unit() {
      return msg('个')
    },
    family: 'count',
  },
]

function record(value: unknown): Record<string, any> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, any>) : {}
}

/** Rounds to one decimal, dropping a trailing `.0` so `8` does not read as `8.0`. */
function format(value: number): string {
  const rounded = Math.round(value * 10) / 10
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)
}

/**
 * The rows a quota's usage shows.
 *
 * A metric with neither a limit nor a used amount is omitted: an empty
 * `0 / 0` line for storage a tenant never asked for is noise, and the page
 * already says which keys the quota carries.
 */
export function quotaUsageRows(quota: KubeResource | undefined): QuotaUsageRow[] {
  if (!quota) return []
  const hard = record(record(quota.spec).hard)
  const used = record(record(quota.status).used)
  return QUOTA_METRICS.flatMap((metric) => {
    const hardValue = quantityForForm(hard[metric.key], metric.family)
    const usedValue = quantityForForm(used[metric.key], metric.family)
    if (hardValue === null && usedValue === null) return []
    const ratio = hardValue && hardValue > 0 ? (usedValue ?? 0) / hardValue : null
    const text =
      hardValue === null
        ? msg('已用 {{0}} {{1}}（未设上限）', format(usedValue ?? 0), metric.unit)
        : `${format(usedValue ?? 0)} / ${format(hardValue)} ${metric.unit}${ratio !== null ? `（${Math.round(ratio * 100)}%）` : ''}`
    return [{ key: metric.key, label: metric.label, family: metric.family, hard: hardValue, used: usedValue, ratio, text }]
  })
}

/**
 * Whether a quota is close to its limit.
 *
 * The page flags at 80 %: an operator who reaches 100 % has already had Pods
 * refused, and the number that matters is the one just before it.
 */
export function quotaTight(row: QuotaUsageRow, threshold = 0.8): boolean {
  return row.ratio !== null && row.ratio >= threshold
}

/** The most-constrained row of a quota, which the table row summarises. */
export function tightestRow(rows: QuotaUsageRow[]): QuotaUsageRow | null {
  const withRatio = rows.filter((row) => row.ratio !== null)
  if (!withRatio.length) return null
  return withRatio.reduce((worst, row) => ((row.ratio ?? 0) > (worst.ratio ?? 0) ? row : worst))
}
