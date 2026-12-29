import type { Context } from '@deepseek-ai/cordis'
export const paths = {
  releases: '/control/helm/releases',
  charts: '/control/helm/charts',
  changes: '/control/helm/changes',
  repositories: '/platform/helm/repositories',
  policy: '/platform/helm/policy',
}
export type View = keyof typeof paths
export function openView(ctx: Context, view: View, options: Record<string, string> = {}) {
  const params = new URLSearchParams({ ...ctx.scope.query, ...options })
  void ctx.router.navigate(paths[view] + '?' + params.toString())
}
