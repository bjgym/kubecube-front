import { useSyncExternalStore, useContext } from 'react'
import { AuthContext } from '@/shell/auth-service'
type Draft = { account: string; path: string; action: string; fields: Record<string, string> }
let pending: Draft | null = null
const subscribers = new Set<() => void>()
function subscribe(listener: () => void) {
  subscribers.add(listener)
  return () => {
    subscribers.delete(listener)
  }
}
function notify() {
  for (const listener of subscribers) listener()
}

// Keep only nonsecret form fields in memory. A link cannot submit a draft or
// grant access, and navigating back after accepting it cannot replay the action.
export function stageDraft(account: string, path: string, action: string, values: Record<string, unknown>) {
  if (!account || !path.startsWith('/') || path.startsWith('//')) return
  const fields: Record<string, string> = {}
  for (const key of [
    'area',
    'username',
    'name',
    'displayName',
    'description',
    'cluster',
    'namespace',
    'group',
    'kind',
    'apiVersion',
    'mode',
    'session',
    'ttl',
    'tenant',
    'project',
    'scope',
  ]) {
    const value = values[key]
    if (typeof value === 'string' && value) fields[key] = value
  }
  pending = { account, path: path.split('?')[0], action, fields }
  notify()
}
export function matchingDraft(account: string, path: string, action: string, scope: Record<string, string> = {}) {
  if (!pending || pending.account !== account || pending.path !== path || pending.action !== action) return null
  for (const [key, value] of Object.entries(scope)) if (pending.fields[key] && value !== pending.fields[key]) return null
  return pending
}
export function dismissDraft(draft: Draft) {
  if (pending === draft) {
    pending = null
    notify()
  }
}
export function useConsoleDraft(action: string, scope: Record<string, string> = {}) {
  const auth = useContext(AuthContext)
  useSyncExternalStore(subscribe, () => pending)
  return matchingDraft(auth?.user?.AccountId || '', window.location.pathname, action, scope)
}
