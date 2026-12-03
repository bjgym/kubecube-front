import type { Subnamespace } from '@/api/cluster'
import { namespaceProject, namespaceTenant } from '@/domain/tenancy'

export interface SpaceRow {
  key: string
  cluster: string
  namespace: string
  tenant: string
  project: string
  status: string
  unmanaged: boolean
  creationTimestamp?: string
}

function record(value: unknown): Record<string, any> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, any>) : {}
}

export function spaceRow(space: Subnamespace): SpaceRow {
  const metadata = record(space.namespaceBody?.metadata)
  const labels = record(metadata.labels)
  const cluster = String(space.cluster || '')
  const namespace = String(space.namespace || metadata.name || '')
  return {
    key: `${cluster}/${namespace}`,
    cluster,
    namespace,
    tenant: String(space.tenant || namespaceTenant(labels)),
    project: String(space.project || namespaceProject(labels)),
    status: String(record(space.namespaceBody?.status).phase || 'Active'),
    unmanaged: Boolean(space.unmanaged),
    creationTimestamp: metadata.creationTimestamp,
  }
}
