import { msg, useMessage } from '@/shell/i18n/messages'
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
    'client',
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

const platformPages: Record<string, string> = {
  get '/platform/role/platform'() {
    return msg('平台角色')
  },
  get '/platform/bootstrap'() {
    return msg('初始化设置')
  },
  get '/platform/tenant/tenant'() {
    return msg('租户设置')
  },
  get '/platform/tenant/project'() {
    return msg('项目设置')
  },
  get '/platform/user/list'() {
    return msg('用户管理')
  },
  get '/platform/member'() {
    return msg('成员管理')
  },
  get '/platform/quota'() {
    return msg('配额管理')
  },
  get '/platform/nsquota'() {
    return msg('空间配额')
  },
  get '/platform/audit'() {
    return msg('操作审计')
  },
}

export function platformDraftTask(draft: Draft) {
  const { fields, action, path } = draft
  if (!platformPages[path]) return null
  if (action === 'platform_user' && fields.area === 'member')
    return [msg('成员管理'), fields.username || msg('待选成员'), msg('选择归属和角色')]
  if (action === 'platform_quota') {
    if (fields.scope === 'namespace')
      return [msg('空间配额'), fields.cluster || msg('待选集群'), fields.namespace || msg('待选空间'), msg('填写资源上限并检查单位')]
    const project = fields.scope === 'project'
    return [
      project ? msg('项目配额') : msg('租户配额'),
      fields.tenant || msg('待选租户'),
      project ? fields.project || msg('待选项目') : '',
      msg('填写资源上限并检查单位'),
    ].filter(Boolean)
  }
  if (action === 'platform_config') return [platformPages[path], msg('核对目标与配置项')]
  return null
}

export function PlatformDraftNotice() {
  const msg = useMessage()

  const member = useConsoleDraft('platform_user', { area: 'member' })
  const quota = useConsoleDraft('platform_quota')
  const config = useConsoleDraft('platform_config')
  const draft = member || quota || config
  if (!draft) return null
  const task = platformDraftTask(draft)
  if (!task) return null
  return (
    <section role="status" className="mb-3 rounded-md border border-line bg-surface p-3 break-all">
      <strong>
        {msg('助手已打开')}
        {task[0]}
      </strong>
      {' · '}
      {task.slice(1).join(' / ')}
      {msg('。请在下方选择目标，补全后手动提交。')}
      <button type="button" className="ml-2 underline" onClick={() => dismissDraft(draft)}>
        {msg('关闭任务提示')}
      </button>
    </section>
  )
}
