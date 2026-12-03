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
