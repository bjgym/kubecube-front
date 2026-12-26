/**
 * The log search's time histogram.
 *
 * The Vue log page drew a bar per time bucket and let the operator brush a
 * range: click a bar, the query re-runs for that bucket, and the narrowing can
 * be cleared. The React page dropped the chart entirely, so the one control a
 * operator reaches for first during an incident -- "when did this start" --
 * was gone, and the only way to narrow by time was the date picker.
 *
 * The chart is computed here so both the server aggregation and the local
 * fallback answer with the same buckets.
 */

export interface HistogramBucket {
  /** Start of the bucket, in epoch milliseconds. */
  from: number
  /** End of the bucket, in epoch milliseconds. */
  to: number
  count: number
}

export const HISTOGRAM_BUCKETS = 24

/**
 * The bucket boundaries for a time range.
 *
 * An empty or zero-width range returns nothing rather than one bucket spanning
 * nothing: a chart of zero-width bars is worse than no chart.
 */
export function bucketBounds(from: number, to: number, count = HISTOGRAM_BUCKETS): Array<{ from: number; to: number }> {
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from || count <= 0) return []
  const width = (to - from) / count
  return Array.from({ length: count }, (_unused, index) => ({
    from: Math.round(from + width * index),
    to: index === count - 1 ? to : Math.round(from + width * (index + 1)),
  }))
}

/**
 * Buckets a hit timestamps locally.
 *
 * This is the fallback when the service does not answer an aggregation: the
 * page still needs the shape, and a locally counted histogram says clearly
 * what it counted (the returned hits), which the chart labels.
 */
export function bucketHits(timestamps: Array<string | number>, from: number, to: number, count = HISTOGRAM_BUCKETS): HistogramBucket[] {
  const bounds = bucketBounds(from, to, count)
  if (!bounds.length) return []
  const counters = bounds.map((bucket) => ({ ...bucket, count: 0 }))
  for (const raw of timestamps) {
    const value = typeof raw === 'number' ? raw : Date.parse(String(raw))
    if (!Number.isFinite(value)) continue
    // A hit exactly on `to` belongs to the last bucket, not to none.
    const index = value === to ? counters.length - 1 : Math.floor(((value - from) / (to - from)) * counters.length)
    if (index < 0 || index >= counters.length) continue
    counters[index]!.count += 1
  }
  return counters
}

/** Reads the service's `date_histogram` aggregation into buckets. */
export function bucketsFromAggregation(response: unknown, from: number, to: number, count = HISTOGRAM_BUCKETS): HistogramBucket[] {
  const buckets = bucketBounds(from, to, count)
  const empty = () => buckets.map((bucket) => ({ ...bucket, count: 0 }))
  const data = (response as Record<string, any> | undefined)?.aggregations
  const raw = data?.logs_over_time?.buckets ?? (data ? (Object.values(data)[0] as Record<string, any> | undefined)?.buckets : undefined)
  if (!Array.isArray(raw)) return empty()
  const merged = empty()
  for (const entry of raw as Array<Record<string, any>>) {
    const key = Number(entry.key_as_epoch ?? entry.key)
    if (!Number.isFinite(key)) continue
    const index = key === to ? merged.length - 1 : Math.floor(((key - from) / (to - from)) * merged.length)
    if (index < 0 || index >= merged.length) continue
    merged[index]!.count += Number(entry.doc_count ?? 0)
  }
  return merged
}

/** The tallest bar, used to scale the chart; zero when nothing was counted. */
export function histogramPeak(buckets: HistogramBucket[]): number {
  return buckets.reduce((peak, bucket) => Math.max(peak, bucket.count), 0)
}

/** The bar a chart click selects, as the range the query narrows to. */
export function brushRange(bucket: HistogramBucket): { from: number; to: number } {
  return { from: bucket.from, to: bucket.to }
}

/** The label a selected bucket shows beside the clear button. */
export function brushLabel(bucket: HistogramBucket): string {
  const format = (value: number) => {
    const date = new Date(value)
    const pad = (part: number) => String(part).padStart(2, '0')
    return `${date.getMonth() + 1}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
  }
  return `${format(bucket.from)} → ${format(bucket.to)}`
}

/**
 * The aggregation interval for a range.
 *
 * The service buckets for us; asking for `1m` over a day would return 1440
 * buckets, so the interval follows the range the way the Vue view chose it.
 */
function intervalMinutes(durationMs: number): number {
  if (durationMs <= 60 * 60_000) return 1
  if (durationMs <= 6 * 60 * 60_000) return 5
  if (durationMs <= 24 * 60 * 60_000) return 15
  return 60
}

export function histogramInterval(durationMs: number): string {
  const minutes = intervalMinutes(durationMs)
  return minutes === 60 ? '1h' : `${minutes}m`
}

/** The `aggs` the search request carries. */
export function searchAggregations(from: number, to: number): { interval: string } {
  return { interval: histogramInterval(to - from) }
}

/**
 * Buckets from the service's answer, at the interval actually returned.
 *
 * The service decides how many buckets a range becomes, so the chart uses the
 * buckets it sent rather than redistributing them into 24 local ones -- the
 * redistribution would draw a shape the data does not have.
 */
export function bucketsFromResponse(response: unknown, range?: { from: number; to: number }): HistogramBucket[] {
  const root = response as Record<string, any> | undefined
  const sources = [root?.aggregations, root?.data?.aggregations, root?.histogram, root?.data?.histogram]
  for (const source of sources) {
    if (!source || typeof source !== 'object') continue
    const values = Object.values(source as Record<string, unknown>)
    for (const value of values) {
      const buckets = (value as Record<string, unknown> | undefined)?.buckets
      if (Array.isArray(buckets)) return bucketsOf(buckets, range)
    }
  }
  return []
}

function bucketsOf(raw: unknown[], range?: { from: number; to: number }): HistogramBucket[] {
  const sorted = raw
    .map((entry) => {
      const item = entry as Record<string, unknown>
      const key = item.key_as_epoch ?? item.key
      const from = Number(key)
      if (!Number.isFinite(from)) return null
      return { from, to: from, count: Number(item.doc_count ?? item.count ?? 0) }
    })
    .filter((bucket): bucket is HistogramBucket => bucket !== null)
    .sort((left, right) => left.from - right.from)
  // Elasticsearch omits the next boundary for the final (often only) bucket.
  // Recover the requested interval and clip to the submitted inclusive range.
  const width = intervalMinutes(range ? range.to - range.from : 0) * 60_000
  return sorted
    .map((bucket, index) => {
      const next = sorted[index + 1]
      const previous = sorted[index - 1]
      if (!range) return { ...bucket, to: next?.from ?? bucket.from + (previous ? bucket.from - previous.from : width) }
      const from = Math.max(range.from, bucket.from)
      const to = Math.min(range.to, bucket.from + width - 1, (next?.from ?? Infinity) - 1)
      return { ...bucket, from, to }
    })
    .filter((bucket) => bucket.to >= bucket.from)
}
