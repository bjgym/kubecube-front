import { isSafeInternalPath } from './last-location'

const LAST_LOCATION_KEY = 'lastlocation'

/**
 * The page a session was interrupted on.
 *
 * `api/http.ts` writes this when a 401 interrupts a request, and the login page
 * is the only place that can honour it. The previous console read it back,
 * navigated there and removed the key; the current one wrote it and never read
 * it, so a session that expired on a Pod page came back on the landing page.
 *
 * Resolution is ordered: an explicit `?next=` wins, then the stored location,
 * then the caller's fallback. Every candidate is checked with
 * `isSafeInternalPath` so a stored external URL cannot become a redirect.
 */
export function resolveLoginDestination({
  next,
  stored,
  fallback,
}: {
  next?: string | null
  stored?: string | null
  fallback: string
}): string {
  const candidates = [next, stored]
  for (const candidate of candidates) {
    const value = (candidate || '').trim()
    if (!value) continue
    if (!isSafeInternalPath(value)) continue
    if (value.split('?', 1)[0]!.startsWith('/login')) continue
    return value
  }
  return fallback
}

/**
 * The stored location as a router path, or null.
 *
 * The value is stored as `{"path":"/control/pods/list","query":{"cluster":"prod"}}`
 * JSON by `http.ts`, so it is read through `JSON.parse` and re-serialized into a
 * URL the router understands rather than being concatenated.
 */
export function storedLocationPath(storage: { get(key: string): string | null }): string | null {
  const raw = storage.get(LAST_LOCATION_KEY)
  if (!raw) return null
  let parsed: { path?: string; query?: Record<string, string> }
  try {
    parsed = JSON.parse(raw) as { path?: string; query?: Record<string, string> }
  } catch {
    return null
  }
  const path = String(parsed?.path || '')
  if (!isSafeInternalPath(path)) return null
  const query = new URLSearchParams(parsed?.query || {}).toString()
  return query ? `${path}?${query}` : path
}

export { LAST_LOCATION_KEY }
