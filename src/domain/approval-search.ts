export type RequestTarget = { name: string; namespace?: string; uid?: string }
export function matchRequest(meta: RequestTarget, text: string) {
  return [meta.namespace, meta.name, meta.uid, [meta.namespace, meta.name].join('/')].some((part) =>
    part?.toLowerCase().includes(text.trim().toLowerCase()),
  )
}
export function sameRequest(meta: RequestTarget, target: RequestTarget) {
  return meta.name === target.name && meta.namespace === target.namespace && (!target.uid || meta.uid === target.uid)
}
export function queueDelay(loadingFailed: boolean, hasActive: boolean, attempts: number, empty: boolean) {
  if (loadingFailed || hasActive) return attempts < 12 ? 5000 : false
  return empty ? 30000 : false
}
