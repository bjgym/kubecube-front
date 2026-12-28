import { msg } from '@/shell/i18n/messages'
import type { ToolSourceJob, ToolSourceUpstream } from './types'
export function canPrune(job: ToolSourceJob | undefined, revision: string | undefined) {
  return Boolean(
    revision &&
    job?.preview &&
    job.operation === 'prune' &&
    job.status === 'succeeded' &&
    job.revision === revision &&
    job.prune_candidates?.length &&
    job.reclaimable_bytes !== undefined,
  )
}
export function upstreamTestReason(offline: boolean, draft?: ToolSourceUpstream, saved?: ToolSourceUpstream) {
  if (offline) return msg('离线模式不允许测试')
  if (
    !saved?.id ||
    !draft ||
    draft.id !== saved.id ||
    draft.base_url !== saved.base_url ||
    (draft.credentials_secret || '') !== (saved.credentials_secret || '')
  )
    return msg('先保存此来源的修改，再测试已保存地址')
  return ''
}
