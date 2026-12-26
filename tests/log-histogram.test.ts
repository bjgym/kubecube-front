import { describe, expect, it } from 'vitest'
import {
  brushLabel,
  brushRange,
  bucketBounds,
  bucketHits,
  bucketsFromAggregation,
  HISTOGRAM_BUCKETS,
  histogramInterval,
  histogramPeak,
  searchAggregations,
  bucketsFromResponse,
} from '@/domain/log-histogram'

const from = Date.UTC(2026, 0, 1, 0, 0, 0)
const to = from + 24 * 60 * 60_000

describe('histogram buckets', () => {
  it('divides the range into equal buckets that meet without gaps', () => {
    const bounds = bucketBounds(from, to)
    expect(bounds).toHaveLength(HISTOGRAM_BUCKETS)
    expect(bounds[0]!.from).toBe(from)
    expect(bounds.at(-1)!.to).toBe(to)
    for (let index = 1; index < bounds.length; index += 1) expect(bounds[index]!.from).toBe(bounds[index - 1]!.to)
  })

  it('returns nothing for a range that cannot be drawn', () => {
    expect(bucketBounds(to, from)).toEqual([])
    expect(bucketBounds(from, from)).toEqual([])
    expect(bucketBounds(Number.NaN, to)).toEqual([])
  })
})

describe('counting hits', () => {
  it('places a hit in the bucket that contains it', () => {
    const buckets = bucketHits([from, from + 12 * 60 * 60_000], from, to)
    expect(buckets[0]!.count).toBe(1)
    expect(buckets[12]!.count).toBe(1)
    expect(histogramPeak(buckets)).toBe(1)
  })

  it('counts a hit exactly at the end in the last bucket', () => {
    const buckets = bucketHits([to], from, to)
    expect(buckets.at(-1)!.count).toBe(1)
    expect(histogramPeak(buckets)).toBe(1)
  })

  it('ignores a timestamp outside the range or unparsable', () => {
    const buckets = bucketHits([from - 1, to + 1, 'not-a-date'], from, to)
    expect(histogramPeak(buckets)).toBe(0)
  })
})

describe('aggregation reading', () => {
  it('reads a date_histogram into the same buckets', () => {
    const buckets = bucketsFromAggregation(
      {
        aggregations: {
          logs_over_time: {
            buckets: [
              { key_as_epoch: from, doc_count: 3 },
              { key_as_epoch: from + 60 * 60_000, doc_count: 2 },
            ],
          },
        },
      },
      from,
      to,
    )
    expect(buckets[0]!.count).toBe(3)
    expect(buckets[1]!.count).toBe(2)
    expect(buckets).toHaveLength(HISTOGRAM_BUCKETS)
  })

  it('falls back to the first aggregation when the service names it differently', () => {
    const buckets = bucketsFromAggregation({ aggregations: { by_time: { buckets: [{ key_as_epoch: from, doc_count: 5 }] } } }, from, to)
    expect(buckets[0]!.count).toBe(5)
  })

  it('returns zeroed buckets when the response has no aggregation', () => {
    expect(histogramPeak(bucketsFromAggregation(undefined, from, to))).toBe(0)
    expect(histogramPeak(bucketsFromAggregation({}, from, to))).toBe(0)
  })
})

describe('brushing a bucket', () => {
  it('narrows to the clicked bucket and can be labelled', () => {
    const bucket = { ...bucketBounds(from, to)[12]!, count: 4 }
    expect(brushRange(bucket)).toEqual({ from: bucket.from, to: bucket.to })
    expect(brushLabel(bucket)).toMatch(/→/)
  })
})

describe('service-driven buckets', () => {
  it('chooses the interval the range warrants', () => {
    expect(histogramInterval(30 * 60_000)).toBe('1m')
    expect(histogramInterval(3 * 60 * 60_000)).toBe('5m')
    expect(histogramInterval(12 * 60 * 60_000)).toBe('15m')
    expect(histogramInterval(3 * 24 * 60 * 60_000)).toBe('1h')
    expect(searchAggregations(from, to)).toEqual({ interval: '15m' })
  })

  it('uses the buckets the service returned, not a redistribution', () => {
    const buckets = bucketsFromResponse({
      aggregations: {
        logs_over_time: {
          buckets: [
            { key_as_epoch: from, doc_count: 4 },
            { key_as_epoch: from + 60_000, doc_count: 9 },
          ],
        },
      },
    })
    expect(buckets).toHaveLength(2)
    expect(buckets[0]!.count).toBe(4)
    // The next bucket's start is this bucket's end, so the bar has a width.
    expect(buckets[0]!.to).toBe(from + 60_000)
  })

  it('keeps hits inside a single bucket and clips the selection to the submitted range', () => {
    const range = { from: from - 3_500_000, to: from + 43_000 }
    const response = { aggregations: { histogram: { buckets: [{ key: from, doc_count: 1 }] } } }
    expect(bucketsFromResponse(response, range)).toEqual([{ from, to: range.to, count: 1 }])
    expect(bucketsFromResponse(response, { from: from + 1_000, to: from + 90_000 })).toEqual([
      { from: from + 1_000, to: from + 59_999, count: 1 },
    ])
  })

  it('ends each selected bucket before its neighbour and gives the last bucket the full five-minute interval', () => {
    const buckets = [
      { key: from, doc_count: 1 },
      { key: from + 300_000, doc_count: 2 },
    ]
    const response = { aggregations: { histogram: { buckets } } }
    expect(bucketsFromResponse(response, { from, to: from + 7_200_000 })).toEqual([
      { from, to: from + 299_999, count: 1 },
      { from: from + 300_000, to: from + 599_999, count: 2 },
    ])
  })

  it('reads the nested envelope the service sometimes wraps it in', () => {
    expect(bucketsFromResponse({ data: { aggregations: { by_time: { buckets: [{ key: from, doc_count: 2 }] } } } })[0]!.count).toBe(2)
  })

  it('returns no buckets when the answer has none', () => {
    expect(bucketsFromResponse(undefined)).toEqual([])
    expect(bucketsFromResponse({})).toEqual([])
    expect(bucketsFromResponse({ aggregations: {} })).toEqual([])
  })
})
