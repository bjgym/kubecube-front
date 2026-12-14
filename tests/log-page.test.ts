import { describe, expect, it } from 'vitest'
import { lastReachablePage, LOG_MAX_WINDOW, logPageRequest, pageWithinWindow, reachableTotal } from '@/domain/log-page'

describe('log page request', () => {
  it('turns a page into the offset the service takes', () => {
    expect(logPageRequest(1, 20)).toEqual({ page: 1, size: 20, from: 0 })
    expect(logPageRequest(3, 50)).toEqual({ page: 3, size: 50, from: 100 })
  })

  it('repairs an out-of-range size and page instead of asking for nonsense', () => {
    expect(logPageRequest(1, 37).size).toBe(20)
    expect(logPageRequest(0, 20).page).toBe(1)
    expect(logPageRequest(-4, 20).from).toBe(0)
  })
})

describe('search window', () => {
  it('stops before the offset Elasticsearch refuses', () => {
    expect(pageWithinWindow(1, 100)).toBe(true)
    expect(pageWithinWindow(lastReachablePage(100), 100)).toBe(true)
    expect(pageWithinWindow(lastReachablePage(100) + 1, 100)).toBe(false)
    expect(lastReachablePage(20)).toBe(500)
    expect(lastReachablePage(100)).toBe(100)
  })

  it('reports the hits that are actually reachable', () => {
    expect(reachableTotal(120, 20)).toBe(120)
    expect(reachableTotal(50_000, 20)).toBe(LOG_MAX_WINDOW)
    expect(reachableTotal(50_000, 100)).toBe(LOG_MAX_WINDOW)
  })
})
