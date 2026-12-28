import { msg } from '@/shell/i18n/messages'
import type { ResourceDefinition } from '@/api/resource'
import type { KubeResource } from '@/types/api'
import { formatNumber } from '@/utils/format'

// A space's ResourceQuota is the one the create-space path writes: named after
// the cluster, tenant, project and space, and labelled with the same facts. The
// console reads it back by name, so both sides have to build the name from one
// place instead of repeating the separators.
export const spaceQuotaDefinition: ResourceDefinition = {
  plural: 'resourcequotas',
  kind: 'ResourceQuota',
  version: 'v1',
  namespaced: true,
}

// The labels that record the platform's tenancy are not editable here. The owner
// is the authority every reader resolves, and the tenant and level keys are
// derived from it; rewriting one by hand is exactly the drift the ownership
// package refuses at admission. `kubernetes.io/metadata.name` is written by the
// API server itself.
export const PROTECTED_SPACE_LABELS = new Set([
  'kubecube.io/namespace-owner',
  'kubecube.io/namespace-tenant',
  'kubecube.io/namespace-level',
  'kubernetes.io/metadata.name',
])

export interface SpaceQuotaForm {
  requestsCpu: number
  limitsCpu: number
  requestsMemory: number
  limitsMemory: number
  requestsGpu: number
  limitsGpu: number
  requestsStorage: number
}

type QuantityKind = 'cpu' | 'memory' | 'gpu'

interface Metric {
  key: string
  label: string
  hardKey: string
  unit: string
  kind: QuantityKind
}

const metrics: Metric[] = [
  { key: 'cpu', label: 'CPU', hardKey: 'requests.cpu', unit: 'Cores', kind: 'cpu' },
  {
    key: 'memory',
    get label() {
      return msg('内存')
    },
    hardKey: 'requests.memory',
    unit: 'GiB',
    kind: 'memory',
  },
  {
    key: 'gpu',
    label: 'GPU',
    hardKey: 'requests.nvidia.com/gpu',
    get unit() {
      return msg('卡')
    },
    kind: 'gpu',
  },
  {
    key: 'storage',
    get label() {
      return msg('存储')
    },
    hardKey: 'requests.storage',
    unit: 'GiB',
    kind: 'memory',
  },
]

// The seven entries a space's quota can carry, and the form field that edits
// each one. They are strings because that is what a ResourceQuota stores.
const fields: Array<{ field: keyof SpaceQuotaForm; hardKey: string; unit: 'cpu' | 'gpu' | 'memory' }> = [
  { field: 'requestsCpu', hardKey: 'requests.cpu', unit: 'cpu' },
  { field: 'limitsCpu', hardKey: 'limits.cpu', unit: 'cpu' },
  { field: 'requestsMemory', hardKey: 'requests.memory', unit: 'memory' },
  { field: 'limitsMemory', hardKey: 'limits.memory', unit: 'memory' },
  { field: 'requestsGpu', hardKey: 'requests.nvidia.com/gpu', unit: 'gpu' },
  { field: 'limitsGpu', hardKey: 'limits.nvidia.com/gpu', unit: 'gpu' },
  { field: 'requestsStorage', hardKey: 'requests.storage', unit: 'memory' },
]

export const SPACE_QUOTA_FIELDS: ReadonlyArray<{ field: keyof SpaceQuotaForm; label: string; precision: 0 | 2 }> = [
  { field: 'requestsCpu', label: 'CPU Request（Cores）', precision: 2 },
  { field: 'limitsCpu', label: 'CPU Limit（Cores）', precision: 2 },
  {
    field: 'requestsMemory',
    get label() {
      return msg('内存 Request（GiB）')
    },
    precision: 2,
  },
  {
    field: 'limitsMemory',
    get label() {
      return msg('内存 Limit（GiB）')
    },
    precision: 2,
  },
  {
    field: 'requestsGpu',
    get label() {
      return msg('GPU Request（卡）')
    },
    precision: 0,
  },
  {
    field: 'limitsGpu',
    get label() {
      return msg('GPU Limit（卡）')
    },
    precision: 0,
  },
  {
    field: 'requestsStorage',
    get label() {
      return msg('存储 Request（GiB）')
    },
    precision: 2,
  },
]

function record(value: unknown): Record<string, any> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, any>) : {}
}

export function emptySpaceQuota(): SpaceQuotaForm {
  return {
    requestsCpu: 0,
    limitsCpu: 0,
    requestsMemory: 0,
    limitsMemory: 0,
    requestsGpu: 0,
    limitsGpu: 0,
    requestsStorage: 0,
  }
}

export function spaceQuotaName(cluster: string, tenant: string, project: string, namespace: string): string {
  return `${cluster}.${tenant}.${project}.${namespace}`
}

// quantity reads a Kubernetes quantity back as the unit the dialog edits, so an
// existing quota opens with the numbers the platform wrote and not with a
// truncated prefix. Memory lands in GiB because that is the form's unit.
export function quantity(value: unknown, kind: QuantityKind): number {
  const match = String(value ?? '')
    .trim()
    .match(/^(\d+\.?\d*|\.\d+)([a-zA-Z]*)$/)
  if (!match) return 0
  const number = Number(match[1])
  const unit = match[2] || ''
  if (kind !== 'memory') return unit === 'm' ? number / 1000 : number
  const factors: Record<string, number> = { '': 1 / 1024 ** 3, Ki: 1 / 1024 ** 2, Mi: 1 / 1024, Gi: 1, Ti: 1024 }
  return number * (factors[unit] ?? 1)
}

export function spaceQuotaFormFromHard(hard: unknown): SpaceQuotaForm {
  const source = record(hard)
  const form = emptySpaceQuota()
  for (const entry of fields) {
    form[entry.field] = quantity(source[entry.hardKey], entry.unit)
  }
  return form
}

function render(form: SpaceQuotaForm, field: keyof SpaceQuotaForm, unit: 'cpu' | 'gpu' | 'memory'): string {
  const value = Number(form[field]) || 0
  return unit === 'memory' ? `${value}Gi` : String(value)
}

/**
 * spaceQuotaHard turns the form into the quota's hard limits.
 *
 * Creating a space sends only the limits that were set: the form's zeros mean
 * "no limit", and writing "0" would be the opposite of that — a quota that admits
 * nothing. Editing keeps every entry, and sends null for a zero, which is how a
 * merge patch removes the key rather than leaving a zero behind.
 */
export function spaceQuotaHard(form: SpaceQuotaForm, mode: 'create' | 'edit'): Record<string, string | null> {
  const hard: Record<string, string | null> = {}
  for (const entry of fields) {
    const value = Number(form[entry.field]) || 0
    if (mode === 'create' && value <= 0) continue
    hard[entry.hardKey] = mode === 'edit' && value <= 0 ? null : render(form, entry.field, entry.unit)
  }
  return hard
}

export function spaceQuotaResource(
  cluster: string,
  namespace: string,
  tenant: string,
  project: string,
  form: SpaceQuotaForm,
): KubeResource {
  return {
    apiVersion: 'v1',
    kind: 'ResourceQuota',
    metadata: {
      name: spaceQuotaName(cluster, tenant, project, namespace),
      namespace,
      labels: {
        'kubecube.io/quota': `${cluster}.${tenant}`,
        'kubecube.io/cluster': cluster,
        'kubecube.io/tenant': tenant,
        'kubecube.io/project': project,
      },
    },
    spec: { hard: spaceQuotaHard(form, 'create') },
  }
}

export interface SpaceQuotaSummary {
  key: string
  label: string
  value: string
}

// spaceQuotaSummary is the "used / hard" pairs the list shows. A limit the quota
// did not set is left out rather than shown as zero, because a missing key admits
// everything and a zero admits nothing.
export function spaceQuotaSummary(quota: KubeResource | undefined): SpaceQuotaSummary[] {
  if (!quota) return []
  const hard = record(record(quota.spec).hard)
  const used = record(record(quota.status).used)
  return metrics.flatMap((metric) => {
    const hardValue = quantity(hard[metric.hardKey], metric.kind)
    if (!hardValue) return []
    const usedValue = quantity(used[metric.hardKey], metric.kind)
    return [
      {
        key: metric.key,
        label: metric.label,
        value: `${formatNumber(usedValue, 1)} / ${formatNumber(hardValue, 1)} ${metric.unit}`,
      },
    ]
  })
}

/**
 * mapWithLimit runs `task` over every item with at most `limit` calls in flight,
 * keeping the results in item order.
 *
 * A space's quota has to be read one namespace at a time — resourcequotas is a
 * namespaced resource, so there is no cluster-wide list to ask for — and the
 * inventory therefore needs exactly this: a bounded number of requests behind
 * one page of rows. The namespace overview caps itself for the same reason, and
 * the browser's connection budget is what both are protecting.
 */
export async function mapWithLimit<T, R>(items: T[], limit: number, task: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (next < items.length) {
      const index = next++
      results[index] = await task(items[index]!, index)
    }
  })
  await Promise.all(workers)
  return results
}
