import { msg } from '@/shell/i18n/messages'
import { brandName } from './brand'

/**
 * The browser tab title for a console page.
 *
 * It is derived from the page's own label, the one the navigation and the page
 * contribution already share, so a route cannot show a heading that disagrees
 * with the tab. The old console set the title from each route's `meta.title`;
 * the React shell assigned nothing, so every tab in every window read the same.
 */
export function productTitle(): string {
  return msg('{{0}} · 云原生管理平台', brandName())
}

export function documentTitleFor(label: string | undefined, path: string): string {
  const trimmed = (label || '').trim()
  if (trimmed) return `${msg(trimmed)} · ${brandName()}`
  if (path === '/login') return msg('登录 · {{0}}', brandName())
  return productTitle()
}
