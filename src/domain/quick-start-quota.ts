import { msg } from '@/shell/i18n/messages'
import { quantityFromForm } from './kube-quantity'

/**
 * The ResourceQuota the quick-start wizard writes for a new space.
 *
 * Two rules the Vue wizard learned the hard way, and which the React rewrite
 * had to keep: a space gets *both* a request and a limit for every resource
 * (a request-only quota lets a Pod hold a limit nobody budgeted), and a
 * resource the operator did not set is left out of the quota entirely rather
 * than written as zero (a zero limit admits nothing, which is the opposite of
 * "no limit").
 */
export interface QuickStartQuotaForm {
  cpu: number
  memory: number
  storage: number
  gpu?: number
}

export const QUICK_START_QUOTA_DEFAULTS: Required<QuickStartQuotaForm> = { cpu: 1, memory: 2, storage: 10, gpu: 0 }

/**
 * The `hard` map for a space's quota.
 *
 * CPU is written in cores, memory and storage in Gi, and a GPU count as a
 * count -- the same units the rest of the console reads back.
 */
export function quickStartQuotaHard(form: QuickStartQuotaForm): Record<string, string> {
  const hard: Record<string, string> = {}
  const cpu = quantityFromForm(form.cpu, 'cpu')
  const memory = quantityFromForm(form.memory, 'memory')
  const storage = quantityFromForm(form.storage, 'memory')
  const gpu = quantityFromForm(form.gpu ?? 0, 'count')
  // Both sides get the same number: a request without a limit is unbudgeted
  // capacity, and a limit without a request lets the scheduler over-pack.
  if (cpu) hard['requests.cpu'] = cpu
  if (cpu) hard['limits.cpu'] = cpu
  if (memory && form.memory > 0) hard['requests.memory'] = memory
  if (memory && form.memory > 0) hard['limits.memory'] = memory
  if (storage && form.storage > 0) hard['requests.storage'] = storage
  if (gpu && Number(form.gpu) > 0) {
    hard['requests.nvidia.com/gpu'] = gpu
    hard['limits.nvidia.com/gpu'] = gpu
  }
  return hard
}

/** The quota object the wizard creates, given the space it is for. */
export function quickStartQuotaResource(input: {
  name: string
  namespace: string
  cluster: string
  tenant: string
  project: string
  form: QuickStartQuotaForm
}): Record<string, unknown> {
  return {
    apiVersion: 'v1',
    kind: 'ResourceQuota',
    metadata: {
      name: input.name,
      namespace: input.namespace,
      labels: {
        'kubecube.io/quota': `${input.cluster}.${input.tenant}`,
        'kubecube.io/cluster': input.cluster,
        'kubecube.io/tenant': input.tenant,
        'kubecube.io/project': input.project,
      },
    },
    spec: { hard: quickStartQuotaHard(input.form) },
  }
}

/**
 * Why the quota step cannot be submitted, or null.
 *
 * A space with no CPU at all would be admitted by a quota carrying no `cpu`
 * keys, which reads as "unlimited" to the scheduler and to every reader of the
 * quota. The wizard asks for a number instead of silently admitting an
 * unbudgeted space.
 */
export function quickStartQuotaProblem(form: QuickStartQuotaForm): string | null {
  if (!Number.isFinite(form.cpu) || form.cpu <= 0) return msg('CPU 必须大于 0，否则这个空间没有可用的计算配额')
  if (!Number.isFinite(form.memory) || form.memory <= 0) return msg('内存必须大于 0')
  if (!Number.isFinite(form.storage) || form.storage <= 0) return msg('存储必须大于 0')
  if (form.gpu !== undefined && (!Number.isFinite(form.gpu) || form.gpu < 0)) return msg('GPU 数量不能为负数')
  return null
}
