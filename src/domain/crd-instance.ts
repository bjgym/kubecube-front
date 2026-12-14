import type { KubeResource } from '@/types/api'
import type { ResourceContext } from '@/api/resource'

function record(value: unknown): Record<string, any> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, any>) : {}
}

/**
 * The namespace a CRD instance's YAML asks for.
 *
 * A namespaced custom resource carries its own `metadata.namespace`, and the
 * cluster bends the write to that namespace, not to the one the console happens
 * to have selected. The editor used to send the scope's namespace no matter what
 * the document said, so cross-namespace creation silently landed in the wrong
 * namespace.
 */
export function instanceNamespace(resource: KubeResource, namespaced: boolean, scope: { namespace: string }): string | undefined {
  if (!namespaced) return undefined
  const declared = String(record(resource.metadata).namespace || '').trim()
  if (declared) return declared
  return scope.namespace
}

/**
 * The scope a create or a replace acts on: the discovered cluster, the
 * namespace the document names, and no name (the caller owns that).
 */
export function instanceContext(cluster: string, namespace: string | undefined, name?: string): ResourceContext {
  return { cluster, namespace: namespace || '', name }
}
