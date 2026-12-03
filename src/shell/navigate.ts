export interface NavigationOptions {
  force?: boolean
  preserveQuery?: boolean
}

export interface NavigationAdapter {
  navigate(path: string, options?: NavigationOptions): Promise<boolean>
  replace(path: string, options?: NavigationOptions): Promise<boolean>
}

let adapter: NavigationAdapter | null = null

export function bindNavigationAdapter(next: NavigationAdapter): () => void {
  adapter = next
  return () => {
    if (adapter === next) adapter = null
  }
}

export function navigateTo(path: string, options?: NavigationOptions): Promise<boolean> {
  if (adapter) return adapter.navigate(path, options)
  const normalized = path.startsWith('/') ? path : `/${path}`
  if (normalized === `${window.location.pathname}${window.location.search}`) return Promise.resolve(true)
  window.history.pushState({}, '', normalized)
  window.dispatchEvent(new PopStateEvent('popstate'))
  return Promise.resolve(true)
}

export function replaceUrl(path: string, options?: NavigationOptions): Promise<boolean> {
  if (adapter) return adapter.replace(path, options)
  const normalized = path.startsWith('/') ? path : `/${path}`
  if (normalized === `${window.location.pathname}${window.location.search}`) return Promise.resolve(true)
  window.history.replaceState({}, '', normalized)
  window.dispatchEvent(new PopStateEvent('popstate'))
  return Promise.resolve(true)
}
