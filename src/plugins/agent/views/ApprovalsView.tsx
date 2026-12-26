import { Alert, Segmented } from 'antd'
import type { AgentApi } from '@/api/agent'
import { isAgentManager, type AgentApprovalKind } from '@/domain/agent-navigation'
import type { RoleIdentities } from '@/types/api'
import { ChangeRequestsView } from './ChangeRequestsView'
import { ModificationRequestsView } from './ModificationRequestsView'
import { RequestsView } from './RequestsView'

const KIND_LABELS: Record<AgentApprovalKind, string> = {
  permission: '权限申请',
  change: '变更单',
  modification: '修改申请',
}

/**
 * One approval centre for the requests a person decides.
 *
 * Managers keep the permission and change queues; every session owner reaches
 * the modification queue here. Reviewer-only accounts see only their permission
 * queue because they hold no modification decision role. Session default
 * approvals are embedded on each session (and copied on clone/rebuild), while
 * administrator guardrails live in the 策略 sidebar entry rather than inside
 * this queue. The server-derived row still decides every action.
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
  const activeKind: AgentApprovalKind = kinds.includes(kind) ? kind : (kinds[0] ?? 'permission')
  const manager = isAgentManager(identities)
  const singlePermission = !manager && kinds.length === 1 && kinds[0] === 'permission'
  const ownerOnly = !manager && kinds.includes('modification') && !kinds.includes('permission')
  const title = singlePermission ? '这里处理 AI 的权限申请' : ownerOnly ? '这里处理 AI 的修改申请' : '这里处理 AI 的权限、变更与修改申请'
  const description = singlePermission
    ? 'AI 想读取资源组默认范围之外的对象时会提交权限申请；核对范围后同意或驳回。'
    : ownerOnly
      ? '你同意后，由目标范围管理员审批。最后一位审批人通过时，系统立即执行一次绑定修改。可在会话行的「审批策略」中设置默认处理方式。'
      : '权限申请决定额外读取范围。变更单获批后经外部通道执行。修改申请需先由会话所有者同意，再由目标范围管理员审批，最后一位审批人通过时立即执行一次绑定修改。'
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
