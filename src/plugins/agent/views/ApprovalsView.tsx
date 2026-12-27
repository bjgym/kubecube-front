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
 * approvals are embedded on each session (and copied on clone/rebuild);
 * administrator guardrails stay server-side, and the 策略 sidebar entry edits
 * only the platform change-order counts rather than sitting inside this queue.
 * The server-derived row still decides every action.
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
      ? '你的 AI 会话提交修改申请后先由你同意，再由目标范围管理员完成最终审批；最后一位审批人立即执行一次绑定写入。会话的审批策略保存在会话上，按资源类型决定是否免审批，具体资源的审批权限在高级设置中配置，可在资源组的会话行点击「审批策略」修改并在新建、克隆或重建时继承。'
      : '权限申请决定会话能额外读取哪些对象；变更单是 AI 在沙箱里验证过的改动，由人审批后经外部通道落地，平台级只配置变更单审批人数；修改申请须先由所有者同意，再由目标范围管理员达到人数后由最后一位审批人立即执行一次绑定修改。会话级修改申请审批策略保存在会话上，按资源类型与具体资源在「审批策略」中配置，克隆或重建时可继承。'
  return (
    <div data-test="agent-approvals">
      <Alert className="mb-3" type="info" showIcon title={title} description={description} />
      {kinds.length > 1 ? (
        <Segmented
          className="mb-3"
          value={activeKind}
          onChange={(value) => onKindChange(value as AgentApprovalKind)}
          options={kinds.map((value) => ({ value, label: KIND_LABELS[value] }))}
        />
      ) : null}
      {activeKind === 'permission' ? <RequestsView api={api} /> : null}
      {activeKind === 'change' ? <ChangeRequestsView api={api} /> : null}
      {activeKind === 'modification' ? (
        <ModificationRequestsView api={api} search={search} onRequestChange={(request) => onSearchChange?.(request)} />
      ) : null}
    </div>
  )
}
