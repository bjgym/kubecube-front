import { useSyncExternalStore, useContext, useEffect } from 'react'
import { AuthContext } from '@/shell/auth-service'
type Draft = { draftId: string; account: string; path: string; action: string; fields: Record<string, string> }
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
export function stageDraft(account: string, path: string, action: string, values: Record<string, unknown>, draftId: string) {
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
    'uid',
    'session',
    'client',
    'ttl',
  ]) {
    const value = values[key]
    if (typeof value === 'string' && value) fields[key] = value
  }
  pending = { draftId, account, path: path.split('?')[0], action, fields }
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

// Consume exactly once after the selected target and its permissions load.
export function useOpenDraft(draft: Draft | null, open: (draft: Draft) => void) {
  useEffect(() => {
    if (!draft || pending !== draft) return
    dismissDraft(draft)
    open(draft)
  }, [draft, open])
}

// Mounted object views can narrow the current scope. Never retain a
// selection after its view closes or the active account changes.
type Selection = Record<string, string | undefined>
const selections = new Map<Selection, string>()
export function useAssistantSelection(fields: Selection) {
  const auth = useContext(AuthContext)
  const account = auth?.user?.AccountId
  useEffect(() => {
    if (!account) return
    selections.set(fields, account)
    return () => {
      selections.delete(fields)
    }
  }, [account, fields])
}
export function assistantSelection(account: string) {
  const result: Selection = {}
  for (const [selection, owner] of selections) {
    if (account === owner) for (const [k, v] of Object.entries(selection)) if (v) result[k] = v
  }
  return result
}

export function useApprovalDraft(kind: string, meta?: { namespace?: string; name: string; uid?: string }) {
  const name = meta?.name || ''
  const namespace = meta?.namespace || ''
  useAssistantSelection({ approvalKind: kind, approvalName: name, namespace })
  const draft = useConsoleDraft('permission_decision', { kind, name, namespace, uid: meta?.uid || '' })
  useEffect(
    () => () => {
      if (draft) dismissDraft(draft)
    },
    [draft],
  )
  return draft?.draftId
}
