import { describe, expect, it } from 'vitest'
import { formatMetricValue, metricFailed } from '@/domain/monitor-metric'

describe('monitor metric display', () => {
  it('says there is no data instead of showing a zero', () => {
    expect(formatMetricValue(null, '个')).toBe('无数据')
    expect(formatMetricValue(undefined, '%', true)).toBe('无数据')
    expect(formatMetricValue(Number.NaN, '个')).toBe('无数据')
  })

  it('renders a real zero as a zero', () => {
    expect(formatMetricValue(0, '个')).toBe('0 个')
    expect(formatMetricValue(0, '%', true)).toBe('0.0%')
  })

  it('scales the percentage panels and keeps the count panels whole', () => {
    expect(formatMetricValue(0.6832, '%', true)).toBe('68.3%')
    expect(formatMetricValue(1234, '个')).toBe('1,234 个')
  })

  it('asks for a retry when the query failed or the value is missing', () => {
    expect(metricFailed(true, 3)).toBe(true)
    expect(metricFailed(false, null)).toBe(true)
    expect(metricFailed(false, 0)).toBe(false)
  })
})
