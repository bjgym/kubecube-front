/**
 * The browser tab title for a console page.
 *
 * It is derived from the page's own label, the one the navigation and the page
 * contribution already share, so a route cannot show a heading that disagrees
 * with the tab. The old console set the title from each route's `meta.title`;
 * the React shell assigned nothing, so every tab in every window read the same.
 */
export const PRODUCT_TITLE = 'KubeCube · 云原生管理平台'

export function documentTitleFor(label: string | undefined, path: string): string {
  const trimmed = (label || '').trim()
  if (trimmed) return `${trimmed} · KubeCube`
  if (path === '/login') return '登录 · KubeCube'
  return PRODUCT_TITLE
}
