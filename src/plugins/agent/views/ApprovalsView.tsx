import { msg, useMessage } from '@/shell/i18n/messages'
import { Alert, Segmented } from 'antd'
import type { AgentApi } from '@/api/agent'
import { isAgentManager, type AgentApprovalKind } from '@/domain/agent-navigation'
import type { RoleIdentities } from '@/types/api'
import { ChangeRequestsView } from './ChangeRequestsView'
import { ModificationRequestsView } from './ModificationRequestsView'
import { RequestsView } from './RequestsView'

const KIND_LABELS: Record<AgentApprovalKind, string> = {
  get permission() {
    return msg('权限申请')
  },
  get change() {
    return msg('变更单')
  },
  get modification() {
    return msg('修改申请')
  },
}

/**
 * One approval centre for the requests a person decides.
 *
 * Private requests belong to the session owner. The server decides which
 * explicitly escalated requests the caller may review.
 */
export function ApprovalsView({
  api,
  kind,
  kinds,
  onKindChange,
  search = '',
  onSearchChange,
  identities,
}: {
  api: AgentApi
  kind: AgentApprovalKind
  kinds: AgentApprovalKind[]
  onKindChange: (kind: AgentApprovalKind) => void
  search?: string
  onSearchChange?: (request: { namespace: string; name: string } | null) => void
  identities?: RoleIdentities
}) {
  const msg = useMessage()

  const activeKind: AgentApprovalKind = kinds.includes(kind) ? kind : (kinds[0] ?? 'permission')
  const manager = isAgentManager(identities)
  const title = manager
    ? msg('这里处理 AI 的权限、变更与修改申请')
    : identities?.reviewer
      ? msg('处理我的申请和转交给我的权限申请')
      : msg('处理我的 AI 权限申请与修改申请')
  const description =
    msg('权限申请和修改申请默认仅会话所有者可见。只有所有者确认转交后，有权处理的审批人才能查看。') +
    (manager ? msg('变更单按独立流程审批。') : '')
  return (
    <div className="grid grid-cols-1 gap-3" data-test="agent-approvals">
      <Alert type="info" showIcon title={title} description={description} />
      {kinds.length > 1 ? (
        <Segmented
          className="justify-self-start"
          value={activeKind}
          onChange={(value) => onKindChange(value as AgentApprovalKind)}
          options={kinds.map((value) => ({ value, label: KIND_LABELS[value] }))}
        />
      ) : null}
      {activeKind === 'permission' ? <RequestsView key={search} api={api} search={search} /> : null}
      {activeKind === 'change' ? <ChangeRequestsView key={search} api={api} search={search} /> : null}
      {activeKind === 'modification' ? (
        <ModificationRequestsView api={api} search={search} onRequestChange={(request) => onSearchChange?.(request)} />
      ) : null}
    </div>
  )
}
