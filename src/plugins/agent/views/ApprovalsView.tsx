import { Alert, Segmented } from 'antd'
import type { AgentApi } from '@/api/agent'
import type { AgentApprovalKind } from '@/domain/agent-navigation'
import { ChangeRequestsView } from './ChangeRequestsView'
import { RequestsView } from './RequestsView'

/**
 * One approval queue for the two things a person has to decide.
 *
 * Permission requests and change requests are different objects, but the
 * operator's question is the same — "what needs a decision from me, and what
 * happens when I approve it?" Keeping them in one place means the request type
 * is a switch inside the queue rather than two top-level tabs that look alike.
 */
export function ApprovalsView({
  api,
  kind,
  onKindChange,
  showChangeRequests = true,
}: {
  api: AgentApi
  kind: AgentApprovalKind
  onKindChange: (kind: AgentApprovalKind) => void
  showChangeRequests?: boolean
}) {
  const activeKind: AgentApprovalKind = showChangeRequests ? kind : 'permission'
  return (
    <div data-test="agent-approvals">
      <Alert
        className="mb-3"
        type="info"
        showIcon
        title={showChangeRequests ? '这里处理 AI 的两类请求' : '这里处理 AI 的权限申请'}
        description={
          showChangeRequests
            ? '权限申请决定会话能额外读取哪些对象；变更单是 AI 在沙箱里验证过的改动，由人审批、再由人通过 Helm 或流水线等外部通道落地，平台不会自动修改生产。'
            : 'AI 想读取资源组默认范围之外的对象时会提交权限申请；核对范围后同意或驳回。'
        }
      />
      {showChangeRequests ? (
        <Segmented
          className="mb-3"
          value={activeKind}
          onChange={(value) => onKindChange(value as AgentApprovalKind)}
          options={[
            { value: 'permission', label: '权限申请' },
            { value: 'change', label: '变更单' },
          ]}
        />
      ) : null}
      {activeKind === 'change' ? <ChangeRequestsView api={api} /> : <RequestsView api={api} />}
    </div>
  )
}
