import { msg } from '@/shell/i18n/messages'
import type { KubeResource } from '@/types/api'

/**
 * The tenant quota the quick-start wizard edits.
 *
 * It is a `CubeResourceQuota` on the control cluster, one per member cluster and
 * tenant, so both halves of the wizard -- filling the form from the object it is
 * about to patch, and patching it -- read and write the same key names. The
 * previous form only ever wrote the five keys it displayed, and never read the
 * object back: opening the step showed zeros and saving turned a working tenant
 * quota into a quota that admits nothing.
 */
export interface TenantQuotaForm {
  requestsCpu: number
  limitsCpu: number
  requestsMemory: number
  limitsMemory: number
  requestsGpu: number
  limitsGpu: number
  requestsStorage: number
}

type Unit = 'cpu' | 'gpu' | 'memory'

interface Field {
  field: keyof TenantQuotaForm
  hardKey: string
  unit: Unit
}

// The seven limits a tenant quota carries, and the form field for each. GPU
// lands in whole cards; CPU stays in cores; memory and storage are GiB, the unit
// the form edits, so a value written as 100Gi opens as 100.
const fields: Field[] = [
  { field: 'requestsCpu', hardKey: 'requests.cpu', unit: 'cpu' },
  { field: 'limitsCpu', hardKey: 'limits.cpu', unit: 'cpu' },
  { field: 'requestsMemory', hardKey: 'requests.memory', unit: 'memory' },
  { field: 'limitsMemory', hardKey: 'limits.memory', unit: 'memory' },
  { field: 'requestsGpu', hardKey: 'requests.nvidia.com/gpu', unit: 'gpu' },
  { field: 'limitsGpu', hardKey: 'limits.nvidia.com/gpu', unit: 'gpu' },
  { field: 'requestsStorage', hardKey: 'requests.storage', unit: 'memory' },
]

export const TENANT_QUOTA_FIELDS: ReadonlyArray<{ field: keyof TenantQuotaForm; label: string; precision: 0 | 2 }> = [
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

export function emptyTenantQuota(): TenantQuotaForm {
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

export function tenantQuotaHelmName(cluster: string, tenant: string): string {
  return `${cluster}.${tenant}`
}

/**
 * Reads a Kubernetes quantity back as the unit the form edits. A quota written
 * as `500m` opens as `0.5` cores and one written as `1024Mi` opens as `1` GiB,
 * so a value the platform wrote is not truncated into a different number.
 */
export function quantity(value: unknown, kind: Unit): number {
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

export function tenantQuotaFormFromHard(hard: unknown): TenantQuotaForm {
  const source = record(hard)
  const form = emptyTenantQuota()
  for (const entry of fields) {
    form[entry.field] = quantity(source[entry.hardKey], entry.unit)
  }
  return form
}

function render(form: TenantQuotaForm, field: keyof TenantQuotaForm, unit: Unit): string {
  const value = Number(form[field]) || 0
  return unit === 'memory' ? `${value}Gi` : String(value)
}

/** The seven hard keys the form owns, and nothing else. */
export function tenantQuotaHard(form: TenantQuotaForm): Record<string, string> {
  const hard: Record<string, string> = {}
  for (const entry of fields) hard[entry.hardKey] = render(form, entry.field, entry.unit)
  return hard
}

/**
 * Patches a tenant quota with the keys the form owns while keeping the ones the
 * console does not edit. A merge patch replaces the whole `hard` map, so the
 * previous "send the five displayed keys" turned every unshown limit into
 * "missing", which a quota reads as "no limit at all".
 */
export function mergeTenantQuotaHard(existing: KubeResource | undefined, form: TenantQuotaForm): Record<string, string> {
  const current = record(record(existing?.spec).hard)
  return { ...current, ...tenantQuotaHard(form) } as Record<string, string>
}

/** The create payload, with the same seven keys and the target the controller expects. */
export function tenantQuotaResource(cluster: string, tenant: string, form: TenantQuotaForm): KubeResource {
  return {
    apiVersion: 'quota.kubecube.io/v1',
    kind: 'CubeResourceQuota',
    metadata: {
      name: tenantQuotaHelmName(cluster, tenant),
      labels: { 'kubecube.io/cluster': cluster, 'kubecube.io/tenant': tenant },
      annotations: { 'kubecube.io/sync': 'true' },
    },
    spec: { hard: tenantQuotaHard(form), target: { name: tenant, kind: 'Tenant' } },
  }
}

/** A summary of what the wizard is about to change, shown before the step saves. */
export function tenantQuotaSummary(form: TenantQuotaForm): string {
  return msg(
    'CPU {{0}}/{{1}} · 内存 {{2}}/{{3}}GiB · GPU {{4}}/{{5}} · 存储 {{6}}GiB',
    form.requestsCpu,
    form.limitsCpu,
    form.requestsMemory,
    form.limitsMemory,
    form.requestsGpu,
    form.limitsGpu,
    form.requestsStorage,
  )
}
