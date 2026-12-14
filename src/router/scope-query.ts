export const scopeQueryKeys = ['tenant', 'project', 'cluster', 'namespace'] as const

export type QueryValue = string | string[] | null | undefined
export type QueryRecord = Record<string, QueryValue>
export type LocationQueryRaw = Record<string, QueryValue>
export interface RouteLocationLike {
  path: string
  query?: LocationQueryRaw
}
export interface NavigationRouter {
  push(to: string | RouteLocationLike): unknown | Promise<unknown>
}

export function pickScopeQuery(query: QueryRecord): LocationQueryRaw {
  return Object.fromEntries(
    scopeQueryKeys.flatMap((key) => {
      const value = query[key]
      return typeof value === 'string' && value ? [[key, value]] : []
    }),
  )
}

/**
 * Rewrites the four context keys inside an existing query string.
 *
 * A scope change must not clear a page's own query -- a list's keyword, a
 * detail page's selected container, a link's `?group=`. Only the keys the scope
 * owns are replaced, and one the new scope leaves empty is removed.
 */
export function mergeScopeQuery(search: string, scope: Record<string, string | undefined>): string {
  const params = new URLSearchParams(search.replace(/^\?/, ''))
  for (const key of scopeQueryKeys) {
    const value = scope[key]
    if (value) params.set(key, value)
    else params.delete(key)
  }
  const next = params.toString()
  return next ? `?${next}` : ''
}

export function withScopeQuery(to: string | RouteLocationLike, current: QueryRecord): string | RouteLocationLike {
  const scope = pickScopeQuery(current)
  if (typeof to === 'string') return { path: to, query: scope }
  return { ...to, query: { ...scope, ...('query' in to ? to.query : {}) } }
}

export async function navigateToScope(
  router: NavigationRouter,
  path: string,
  scope: LocationQueryRaw | Record<string, string | undefined>,
  extra: Record<string, string | undefined> = {},
): Promise<void> {
  const query = Object.fromEntries(
    scopeQueryKeys.flatMap((key) => {
      const value = extra[key] ?? scope[key]
      return typeof value === 'string' && value ? [[key, value]] : []
    }),
  ) as LocationQueryRaw
  await router.push({ path, query })
}
