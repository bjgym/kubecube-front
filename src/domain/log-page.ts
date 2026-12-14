/**
 * Server-side paging for a log search.
 *
 * The search asked for a fixed `size: 200, from: 0` and paged the result on the
 * client. A hit older than the newest 200 -- exactly what an operator looks for
 * after an incident -- was unreachable from the console, while the header still
 * said how many hits there were. The Vue view paged on the server.
 */

export interface LogPageRequest {
  /** How many hits one page holds. */
  size: number
  /** The Elasticsearch offset, i.e. `size * (page - 1)`. */
  from: number
  page: number
}

export const LOG_PAGE_SIZES = [20, 50, 100] as const

/**
 * The offset for a page.
 *
 * `from` is capped: Elasticsearch refuses a window deeper than
 * `index.max_result_window` (10000 by default) and answers with an error rather
 * than a page, so the console has to stop before it asks. The Vue view had the
 * same practical limit and let the service say so; here the limit is stated
 * before the request.
 */
export const LOG_MAX_WINDOW = 10_000

export function logPageRequest(page: number, size: number): LogPageRequest {
  const safeSize = LOG_PAGE_SIZES.includes(size as (typeof LOG_PAGE_SIZES)[number]) ? size : LOG_PAGE_SIZES[0]
  const safePage = Number.isFinite(page) && page > 0 ? Math.floor(page) : 1
  return { page: safePage, size: safeSize, from: (safePage - 1) * safeSize }
}

/** Whether a page still lies inside the window Elasticsearch will answer. */
export function pageWithinWindow(page: number, size: number): boolean {
  const request = logPageRequest(page, size)
  return request.from + request.size <= LOG_MAX_WINDOW
}

/** The deepest page the console can ask for at a given size. */
export function lastReachablePage(size: number): number {
  const safeSize = LOG_PAGE_SIZES.includes(size as (typeof LOG_PAGE_SIZES)[number]) ? size : LOG_PAGE_SIZES[0]
  return Math.floor(LOG_MAX_WINDOW / safeSize)
}

/** What the pager says when the total is deeper than the reachable window. */
export function reachableTotal(total: number, size: number): number {
  const reachable = lastReachablePage(size) * (LOG_PAGE_SIZES.includes(size as (typeof LOG_PAGE_SIZES)[number]) ? size : LOG_PAGE_SIZES[0])
  return Math.min(total, reachable)
}
