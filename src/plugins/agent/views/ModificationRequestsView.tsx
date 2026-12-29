import { msg, useMessage } from '@/shell/i18n/messages'
import { matchRequest } from '@/domain/approval-search'
import { modificationReviewLinks } from '@/domain/agent-permission-impact'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Collapse, Descriptions, Input, Modal, Select, Space, Spin, Tag, Tooltip, Typography, message } from 'antd'
import { CheckCircle2, Eye, FileCode2, RefreshCw, ShieldCheck, XCircle } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { AgentApi } from '@/api/agent'
import { ApiError } from '@/api/http'
import { agentRequestFromSearch } from '@/domain/agent-navigation'
import {
  MODIFICATION_PHASE_LABELS,
  MODIFICATION_PHASE_TONES,
  modificationEnvironmentLabel,
  modificationPhaseLabel,
  modificationReasonLabel,
  modificationToolLabel,
  modificationViewActions,
  type ModificationViewAction,
} from '@/domain/agent-modification'
import { StatusBadge, toneTagColor } from '@/shell/components/feedback.tsx'
import { Panel, PanelToolbar } from '@/shell/components/primitives.tsx'
import type { AgentList, AgentModificationRequestView, AgentModificationTechnical, AgentObjectRef } from '@/types/agent'
import { formatDate } from '@/utils/format'
import { userFacingError } from '../../shared'
import { ApprovalTable } from './ApprovalTable'

const POLL_INTERVAL_MS = 5_000
const ACTIVE_PHASES = new Set(['PendingUser', 'PendingAuthority', 'Executing'])
const PHASE_FILTERS = [
  '',
  'PendingUser',
  'PendingAuthority',
  'Executing',
  'Applied',
  'Rejected',
  'TimedOut',
  'Cancelled',
  'Failed',
  'Unknown',
]

function isActive(view: AgentModificationRequestView): boolean {
  return ACTIVE_PHASES.has(view.request.status?.phase || '')
}

function requesterOf(view: AgentModificationRequestView): string {
  return view.request.status?.owner || view.request.spec.sessionRef.name || '—'
}

function targetLine(view: AgentModificationRequestView): string {
  const target = view.request.spec.target
  return `${target.namespace}/${target.kind} ${target.name}`
}

function policyRefLabel(ref: AgentObjectRef | undefined): string {
  return ref ? `${ref.namespace}/${ref.name}` : '—'
}

function isSessionPolicyRef(ref: AgentObjectRef | undefined, sessionRef: AgentObjectRef | undefined): boolean {
  if (!ref || !sessionRef) return false
  if (ref.uid && sessionRef.uid) return ref.uid === sessionRef.uid
  return ref.namespace === sessionRef.namespace && ref.name === sessionRef.name
}

function actionButtonLabel(action: ModificationViewAction, willExecute: boolean): string {
  if (action === 'escalate') return msg('向管理员申请')
  if (action === 'consent') return willExecute ? msg('同意并执行') : msg('同意')
  if (action === 'approve') return willExecute ? msg('批准并执行') : msg('批准')
  if (action === 'reject') return msg('拒绝')
  return msg('取消申请')
}

function confirmButtonLabel(action: ModificationViewAction, willExecute: boolean): string {
  if (action === 'escalate') return msg('确认向管理员申请')
  if (action === 'consent') return willExecute ? msg('确认同意并执行') : msg('确认同意')
  if (action === 'approve') return willExecute ? msg('确认批准并执行') : msg('确认批准')
  if (action === 'reject') return msg('确认拒绝')
  return msg('确认取消')
}

function confirmTitle(action: ModificationViewAction, willExecute: boolean): string {
  if (action === 'escalate') return msg('确认转交这次修改申请')
  if (action === 'consent') return willExecute ? msg('确认所有者同意并立即执行') : msg('确认所有者同意')
  if (action === 'approve') return willExecute ? msg('确认最终审批并立即执行') : msg('确认记录审批')
  if (action === 'reject') return msg('确认拒绝修改申请')
  return msg('确认取消修改申请')
}

function confirmDescription(action: ModificationViewAction, view: AgentModificationRequestView): string {
  if (action === 'escalate') {
    return msg(
      '你没有本次修改所需的权限。确认后，有权处理的目标范围管理员将看到申请原因、目标和修改内容。转交时不会修改资源，管理员批准后才会执行一次。',
    )
  }
  if (action === 'consent' || action === 'approve') {
    if (!view.request.spec.operation.tool.startsWith('request_')) return msg('同意后，原请求将继续执行一次。拒绝或超时不会执行。')
    if (view.willExecute) {
      return msg(
        '确认后会记录你的决定，并立即以你的身份对目标执行一次已绑定的 Kubernetes 写入。平台不会自动重试。写入成功后，工作负载可能仍在滚动更新。',
      )
    }
    return msg('本次只记录你的决定，不会执行 Kubernetes 写入。请留意申请状态。')
  }
  if (action === 'reject') {
    return view.request.status?.phase === 'PendingUser'
      ? msg('确认后记录所有者拒绝并使申请进入 Rejected；目标不会被修改。')
      : msg('确认后记录审批拒绝并使申请进入 Rejected；目标不会被修改。')
  }
  return msg('确认后申请进入 Cancelled，不能重新打开，也不会执行任何 Kubernetes 写入。')
}

function AccessTag({ view }: { view: AgentModificationRequestView }) {
  const msg = useMessage()

  if (view.request.status?.defaultApproval) {
    return (
      <Tag color={toneTagColor('info')} icon={<ShieldCheck size={12} />} data-test={`default-approval-tag-${view.request.metadata.name}`}>
        {msg('默认审批通过')}
      </Tag>
    )
  }
  if (view.decidable) {
    return (
      <Tag color={toneTagColor('success')} icon={<CheckCircle2 size={12} />}>
        {msg('可操作')}
      </Tag>
    )
  }
  if (view.access === 'readonly') {
    return (
      <Tag color={toneTagColor('info')} icon={<Eye size={12} />}>
        {msg('只读可见')}
      </Tag>
    )
  }
  return <Tag>{msg('不可见')}</Tag>
}

/** The exact record and bound write a confirmation names, so an action cannot hit a near neighbour. */
function ModificationIdentity({ view }: { view: AgentModificationRequestView }) {
  const msg = useMessage()

  const target = view.request.spec.target
  return (
    <div className="mt-3 rounded-md border border-line-soft bg-surface-soft p-3 text-xs">
      <div>
        {msg('申请：')}
        <Typography.Text code>{view.request.metadata.name}</Typography.Text>
      </div>
      <div className="mt-1">
        {msg('目标：')}
        <Typography.Text code>{`${target.cluster}/${target.namespace}/${target.kind}/${target.name}`}</Typography.Text>
      </div>
      <div className="mt-1">
        {msg('操作：')}
        {modificationToolLabel(view.request.spec.operation.tool)}
        {msg('；')}
        {view.request.spec.preview.summary}
      </div>
      <div className="mt-1 break-all">
        {msg('申请摘要：')}
        <Typography.Text code>{view.request.spec.requestDigest}</Typography.Text>
      </div>
    </div>
  )
}

function FieldChanges({ view }: { view: AgentModificationRequestView }) {
  const msg = useMessage()

  const changes = view.request.spec.preview.changes || []
  if (!changes.length) return null
  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {changes.map((change) => (
        <Tag key={`${change.field}-${change.from}-${change.to}`}>
          <span className="font-mono">{change.field}</span>
          {msg('：')}
          {change.from || '∅'} → {change.to || '∅'}
        </Tag>
      ))}
    </div>
  )
}

function PrimaryChange({ view }: { view: AgentModificationRequestView }) {
  const preview = view.request.spec.preview
  return (
    <div className="min-w-0">
      <Typography.Text strong>{preview.summary || modificationToolLabel(view.request.spec.operation.tool)}</Typography.Text>
      {preview.impact ? <div className="mt-1 text-xs text-ink-weak">{preview.impact}</div> : null}
      <FieldChanges view={view} />
    </div>
  )
}

function executionTone(outcome: string | undefined): 'success' | 'error' | 'warning' | 'info' {
  if (outcome === 'Applied') return 'success'
  if (outcome === 'Failed') return 'error'
  if (outcome === 'Unknown') return 'warning'
  return 'info'
}

function executionTitle(outcome: string | undefined): string {
  if (outcome === 'Applied') return msg('已执行一次')
  if (outcome === 'Failed') return msg('执行失败')
  if (outcome === 'Unknown') return msg('执行结果未知')
  return msg('正在执行')
}

function ApprovalsLedger({ view }: { view: AgentModificationRequestView }) {
  const msg = useMessage()

  const approvals = view.request.status?.approvals || []
  if (!approvals.length) return <Typography.Text type="secondary">{msg('尚无审批记录')}</Typography.Text>
  return (
    <div className="flex flex-col gap-1">
      {approvals.map((approval, index) => (
        <div key={`${approval.user}-${approval.at}-${index}`} className="text-xs">
          #{index + 1} <Typography.Text strong>{approval.user}</Typography.Text>
          <span className="text-ink-weak"> · {formatDate(approval.at)}</span>
          {approval.digest ? (
            <span className="ml-1 break-all text-ink-weak">
              digest <Typography.Text code>{approval.digest}</Typography.Text>
            </span>
          ) : null}
        </div>
      ))}
    </div>
  )
}

function TechnicalDetails({ api, view }: { api: AgentApi; view: AgentModificationRequestView }) {
  const msg = useMessage()

  const [open, setOpen] = useState(false)
  const namespace = view.request.metadata.namespace || ''
  const name = view.request.metadata.name
  const technical = useQuery({
    queryKey: ['agent', 'modification-technical', namespace, name],
    queryFn: () => api.getModificationRequestTechnical(namespace, name),
    enabled: open,
    retry: false,
  })
  return (
    <Collapse
      size="small"
      className="mt-4"
      activeKey={open ? ['technical'] : []}
      onChange={(keys) => setOpen(keys.includes('technical'))}
      items={[
        {
          key: 'technical',
          label: (
            <span className="inline-flex items-center gap-1.5">
              <FileCode2 size={13} />
              {msg('技术详情：提交时对象 YAML 与差异（只读）')}
            </span>
          ),
          children: technical.isPending ? (
            <Space>
              <Spin size="small" />
              <Typography.Text type="secondary">{msg('正在读取提交时保存的只读技术快照…')}</Typography.Text>
            </Space>
          ) : technical.isError ? (
            <Alert
              type={technical.error instanceof ApiError && technical.error.status === 403 ? 'warning' : 'info'}
              showIcon
              title={
                technical.error instanceof ApiError && technical.error.status === 403
                  ? msg('当前身份无权查看技术详情')
                  : msg('技术快照不可用')
              }
              description={
                technical.error instanceof ApiError && technical.error.status === 403
                  ? msg('技术快照按目标对象的实时读取权限控制；请确认你对目标工作负载有读取权限，或联系目标范围管理员。')
                  : msg('{{0}}。申请摘要与字段变化仍是本页的审批依据。', userFacingError(technical.error))
              }
            />
          ) : technical.data ? (
            <TechnicalSnapshot technical={technical.data} />
          ) : (
            <Typography.Text type="secondary">{msg('没有可显示的技术内容。')}</Typography.Text>
          ),
        },
      ]}
    />
  )
}

function TechnicalSnapshot({ technical }: { technical: AgentModificationTechnical }) {
  const msg = useMessage()

  const snapshot = technical.snapshot
  return (
    <div data-test="modification-technical">
      {technical.note ? <Typography.Paragraph type="secondary">{modificationReasonLabel(technical.note)}</Typography.Paragraph> : null}
      {snapshot.truncated ? (
        <Alert
          className="mb-3"
          type="warning"
          showIcon
          title={msg('快照已截断')}
          description={msg('对象过大，技术快照只保留了部分内容；摘要和字段变化仍来自提交时的服务端预览。')}
        />
      ) : null}
      <div className="text-xs font-semibold text-ink">{msg('提交时 YAML（规范化，不含 Secret 内容）')}</div>
      <pre className="mt-1 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-md bg-surface-soft p-3 text-xs">
        {snapshot.before || msg('（无 YAML 内容）')}
      </pre>
      <div className="mt-3 text-xs font-semibold text-ink">{msg('拟执行差异')}</div>
      <pre
        className="mt-1 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-md bg-surface-soft p-3 text-xs"
        data-test="modification-technical-diff"
      >
        {snapshot.diff || msg('（无差异内容）')}
      </pre>
    </div>
  )
}

function PhaseBadge({ view }: { view: AgentModificationRequestView }) {
  const phase = view.request.status?.phase || 'PendingUser'
  return <StatusBadge tone={MODIFICATION_PHASE_TONES[phase] || 'neutral'}>{modificationPhaseLabel(phase)}</StatusBadge>
}

function RequestDetail({ api, view }: { api: AgentApi; view: AgentModificationRequestView }) {
  const msg = useMessage()

  const target = view.request.spec.target
  const links = modificationReviewLinks(target, view.request.metadata.name)
  const status = view.request.status || {}
  const execution = status.execution
  const approvals = status.approvals || []
  const required = status.requiredAuthorityApprovers ?? 1
  const defaultApproval = status.defaultApproval
  const descriptionItems = [
    {
      key: 'target',
      label: msg('绑定目标'),
      children: (
        <>
          <Typography.Text code>{`${target.cluster}/${target.namespace}/${target.kind}/${target.name}`}</Typography.Text>
          <span className="ml-2 text-xs text-ink-weak">
            UID {target.uid} · resourceVersion {target.resourceVersion}
          </span>
        </>
      ),
    },
    { key: 'requester', label: msg('发起会话与所有者'), children: `${view.request.spec.sessionRef.name} · ${requesterOf(view)}` },
    {
      key: 'scope',
      label: msg('租户 / 项目'),
      children: `${view.tenant || '—'} / ${view.project || '—'}`,
    },
    ...(defaultApproval
      ? [
          {
            key: 'defaultApproval',
            label: msg('默认审批'),
            children: (
              <div>
                {msg('会话策略')} <Typography.Text code>{policyRefLabel(defaultApproval.policy)}</Typography.Text>
                {msg('（会话 UID')} <Typography.Text code>{defaultApproval.policy.uid || '—'}</Typography.Text>
                {msg('）· 工具「')}
                {modificationToolLabel(defaultApproval.tool)}
                {msg('」· 所有者/执行人')} <Typography.Text code>{defaultApproval.owner || '—'}</Typography.Text> ·{' '}
                {formatDate(defaultApproval.at)}
                {defaultApproval.digest ? (
                  <div className="mt-1 break-all text-xs text-ink-weak">
                    {msg('摘要')} <Typography.Text code>{defaultApproval.digest}</Typography.Text>
                  </div>
                ) : null}
              </div>
            ),
          },
        ]
      : [
          {
            key: 'quorum',
            label: msg('审批进度'),
            children: (
              <>
                {status.consent
                  ? `${status.consent.user}（${status.consent.decision === 'reject' ? msg('已拒绝') : status.escalation?.reason === 'OwnerRequested' ? msg('已转交') : msg('已同意')}，${formatDate(status.consent.at)}）`
                  : msg('会话所有者尚未确认')}
                <div>
                  {msg('审批')} {approvals.length} / {required}
                </div>
              </>
            ),
          },
        ]),
    {
      key: 'deadline',
      label: defaultApproval ? msg('决策期限') : msg('绝对决策期限'),
      children: status.decisionDeadline ? formatDate(status.decisionDeadline) : '—',
    },
    ...(defaultApproval
      ? [
          {
            key: 'approvals',
            label: msg('管理员审批台账'),
            children: msg('无需人工审批：默认审批通过，无所有者同意与管理员审批记录。'),
          },
        ]
      : [{ key: 'approvals', label: msg('审批记录'), children: <ApprovalsLedger view={view} /> }]),
    {
      key: 'escalation',
      label: msg('转交记录'),
      children: status.escalation ? `${modificationReasonLabel(status.escalation.reason)} · ${formatDate(status.escalation.at)}` : '—',
    },
    {
      key: 'policies',
      label: msg('适用策略'),
      children: status.policies?.length
        ? status.policies
            .map((ref) =>
              isSessionPolicyRef(ref, view.request.spec.sessionRef)
                ? msg('会话策略 {{0}}（UID {{1}}）', policyRefLabel(ref), ref.uid || '—')
                : msg('管理员策略 {{0}}', policyRefLabel(ref)),
            )
            .join(msg('、'))
        : msg('无匹配的管理员策略'),
    },
    { key: 'rejectedBy', label: msg('策略拒绝来源'), children: status.rejectedByPolicy ? policyRefLabel(status.rejectedByPolicy) : '—' },
    {
      key: 'digest',
      label: msg('内容摘要与请求标识'),
      children: (
        <span className="break-all">
          <Typography.Text code>{view.request.spec.requestDigest}</Typography.Text>
          <span className="ml-2 text-xs text-ink-weak">
            {msg('幂等键')} {view.request.spec.idempotencyKey} {msg('· 版本')} {view.request.spec.operation.version}
          </span>
        </span>
      ),
    },
  ]
  return (
    <div data-test="modification-request-detail">
      <div className="rounded-md border border-line-soft bg-surface-soft p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <PhaseBadge view={view} />
          <Tag>{modificationToolLabel(view.request.spec.operation.tool)}</Tag>
          <Tag>{modificationEnvironmentLabel(status.environment)}</Tag>
          <AccessTag view={view} />
          {!defaultApproval && view.willExecute ? <Tag color={toneTagColor('warning')}>{msg('最终审批即执行')}</Tag> : null}
        </div>
        <Typography.Title level={5} className="mt-3 mb-1">
          {view.request.spec.preview.summary || modificationToolLabel(view.request.spec.operation.tool)}
        </Typography.Title>
        {view.request.spec.preview.impact ? (
          <Typography.Paragraph type="secondary" className="mb-1">
            {view.request.spec.preview.impact}
          </Typography.Paragraph>
        ) : null}
        <FieldChanges view={view} />
        <Typography.Paragraph className="mt-2 mb-0">{view.request.spec.reason || msg('（未填写申请原因）')}</Typography.Paragraph>
      </div>
      {defaultApproval ? (
        <Alert
          className="mt-3"
          type="info"
          showIcon
          icon={<ShieldCheck size={14} />}
          data-test="modification-default-approval"
          title={msg('默认审批通过，无需人工审批')}
          description={
            <>
              {msg('会话策略')} <Typography.Text code>{policyRefLabel(defaultApproval.policy)}</Typography.Text>
              {msg('（会话 UID')} <Typography.Text code>{defaultApproval.policy.uid || '—'}</Typography.Text>
              {msg('）已为会话所有者')} <Typography.Text code>{defaultApproval.owner || '—'}</Typography.Text> {msg('预授权工具「')}
              {modificationToolLabel(defaultApproval.tool)}
              {msg('」；命中后跳过所有者同意与管理员审批，由所有者身份执行一次绑定写入， 仍校验组成员资格、目标 UID 与实时 RBAC。')}
              {defaultApproval.message ? ` ${modificationReasonLabel(defaultApproval.message)}` : ''}
            </>
          }
        />
      ) : null}
      {view.actions?.includes('escalate') ? (
        <Alert
          className="mt-3"
          type="warning"
          showIcon
          title={msg('你没有本次修改所需的权限')}
          description={msg('当前只有你能查看申请。你可以拒绝，也可以确认转交给有权处理的管理员。')}
        />
      ) : null}
      {!defaultApproval && !view.decidable && view.why ? (
        <Alert
          className="mt-3"
          type="info"
          showIcon
          title={msg('当前身份在该申请上的权限')}
          description={modificationReasonLabel(view.why)}
        />
      ) : null}
      {status.message ? (
        <Alert
          className="mt-3"
          type={status.phase === 'Failed' || status.phase === 'Rejected' ? 'error' : status.phase === 'Unknown' ? 'warning' : 'info'}
          showIcon
          title={status.phase === 'Rejected' ? msg('申请已被拒绝') : status.phase === 'TimedOut' ? msg('申请已超时') : msg('处理说明')}
          description={modificationReasonLabel(status.message)}
        />
      ) : null}
      {status?.phase === 'Unknown' && (
        <Alert
          type="warning"
          message={msg('只核对结果，请勿重复提交')}
          description={
            <>
              <Typography.Text copyable>{'request=' + view.request.metadata.namespace + '/' + view.request.metadata.name}</Typography.Text>
              <div>
                <Typography.Text copyable>{[target.cluster, target.namespace, target.kind, target.name].join('/')}</Typography.Text>
              </div>
              {links.workload && (
                <Typography.Link target="_blank" rel="noopener noreferrer" href={links.workload}>
                  {msg('查看目标工作负载')}
                </Typography.Link>
              )}{' '}
              <Typography.Link target="_blank" rel="noopener noreferrer" href={links.audit}>
                {msg('按请求核查审计（平台管理员）')}
              </Typography.Link>
            </>
          }
        />
      )}
      {execution ? (
        <Alert
          className="mt-3"
          type={executionTone(execution.outcome)}
          showIcon
          title={executionTitle(execution.outcome)}
          description={
            <>
              {msg('执行人')} <Typography.Text code>{execution.executor || '—'}</Typography.Text>
              {msg('；尝试')} <Typography.Text code>{execution.attemptUID || '—'}</Typography.Text>
              {execution.memberRequestUID ? (
                <>
                  {msg('；成员请求')} <Typography.Text code>{execution.memberRequestUID}</Typography.Text>
                </>
              ) : null}
              {execution.message ? `。${modificationReasonLabel(execution.message)}` : msg('。')}
            </>
          }
        />
      ) : null}
      <Descriptions className="mt-4" size="small" column={1} bordered items={descriptionItems} />
      <TechnicalDetails key={`${view.request.metadata.namespace || ''}/${view.request.metadata.name}`} api={api} view={view} />
    </div>
  )
}

/**
 * The modification request queue.
 *
 * The owner controls disclosure to target-scope authorities. Every button,
 * counter and reason comes from the
 * server-derived row; the console does not re-derive authority. A detail URL
 * (`?request=namespace/name`) is stable across reloads and refreshes.
 */
export function ModificationRequestsView({
  api,
  search,
  onRequestChange,
}: {
  api: AgentApi
  search: string
  onRequestChange: (request: { namespace: string; name: string } | null) => void
}) {
  const msg = useMessage()

  const queryClient = useQueryClient()
  const [phase, setPhase] = useState('')
  const [keyword, setKeyword] = useState('')
  const [mine, setMine] = useState(false)
  const [action, setAction] = useState<ModificationViewAction | null>(null)
  const [reason, setReason] = useState('')
  const [actionError, setActionError] = useState('')
  const deepLink = agentRequestFromSearch(search)
  const detailKey = deepLink

  const requests = useQuery({
    queryKey: ['agent', 'modification-requests', phase],
    queryFn: () => api.listModificationRequests(phase ? { phase } : {}),
    retry: false,
    refetchInterval: (query) =>
      query.state.data?.items.some(isActive)
        ? POLL_INTERVAL_MS
        : query.state.status === 'error' || query.state.data?.items.length
          ? false
          : 30000,
  })

  const rows = useMemo(() => {
    const items = [...(requests.data?.items ?? [])]
    return items.sort((left, right) => {
      const leftAt = left.request.metadata.creationTimestamp || ''
      const rightAt = right.request.metadata.creationTimestamp || ''
      return rightAt.localeCompare(leftAt)
    })
  }, [requests.data?.items])

  const row = detailKey
    ? rows.find(
        (entry) => (entry.request.metadata.namespace || '') === detailKey.namespace && entry.request.metadata.name === detailKey.name,
      ) || null
    : null

  // A filtered list may not carry the deep-linked row (or it arrived by a
  // bookmark). Read that one record directly only while the list lacks it.
  const direct = useQuery({
    queryKey: ['agent', 'modification-request', detailKey?.namespace, detailKey?.name],
    queryFn: () => api.getModificationRequest(detailKey!.namespace, detailKey!.name),
    enabled: Boolean(detailKey && !row),
    retry: false,
    refetchInterval: (query) => (query.state.data && isActive(query.state.data) ? POLL_INTERVAL_MS : false),
  })

  const detail = row ?? direct.data ?? null
  const detailPending = Boolean(detailKey && !detail && (requests.isPending || direct.isPending))
  const detailError = detailKey && !detail && !detailPending ? direct.error || requests.error : null
  const actions = detail && !detail.request.status?.defaultApproval ? modificationViewActions(detail.actions) : []
  const performAction = async ({
    chosen,
    view,
    note,
  }: {
    chosen: ModificationViewAction
    view: AgentModificationRequestView
    note: string
  }) => {
    const namespace = view.request.metadata.namespace || ''
    const name = view.request.metadata.name
    const currentPhase = view.request.status?.phase
    if (chosen === 'escalate') return api.consentModificationRequest(namespace, name, 'approve', undefined, { escalate: true })
    if (chosen === 'consent') return api.consentModificationRequest(namespace, name, 'approve')
    if (chosen === 'approve') return api.approveModificationRequest(namespace, name)
    if (chosen === 'reject') {
      // The owner rejects through the consent ledger; an authority rejects the
      // request itself. The phase tells which ledger this view's `reject` names.
      return currentPhase === 'PendingUser'
        ? api.consentModificationRequest(namespace, name, 'reject', note)
        : api.rejectModificationRequest(namespace, name, note)
    }
    return api.cancelModificationRequest(namespace, name, note)
  }

  const applyUpdatedView = (updated: AgentModificationRequestView) => {
    const namespace = updated.request.metadata.namespace || ''
    const name = updated.request.metadata.name
    queryClient.setQueryData(['agent', 'modification-request', namespace, name], updated)
    queryClient.setQueriesData<AgentList<AgentModificationRequestView>>({ queryKey: ['agent', 'modification-requests'] }, (current) =>
      current
        ? {
            ...current,
            items: current.items.map((entry) =>
              (entry.request.metadata.namespace || '') === namespace && entry.request.metadata.name === name ? updated : entry,
            ),
          }
        : current,
    )
  }

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: ['agent', 'modification-requests'] })
    if (detailKey) void queryClient.invalidateQueries({ queryKey: ['agent', 'modification-request', detailKey.namespace, detailKey.name] })
  }

  const decide = useMutation({
    mutationFn: performAction,
    onSuccess: (updated) => {
      applyUpdatedView(updated)
      invalidateAll()
      setAction(null)
      setReason('')
      setActionError('')
      const phaseNow = updated.request.status?.phase
      const execution = updated.request.status?.execution
      if (phaseNow === 'Applied' && !updated.request.spec.operation.tool.startsWith('request_')) {
        void message.success(msg('操作已执行'))
      } else if (phaseNow === 'Applied') {
        void message.success(
          msg('已执行：{{0}} 的写入已被 Kubernetes 接受；不代表工作负载已完成滚动', execution?.executor || msg('最终审批人')),
        )
      } else if (phaseNow === 'Failed') {
        void message.error(
          msg('执行失败：{{0}}', execution?.message ? modificationReasonLabel(execution.message) : msg('Kubernetes 拒绝了写入')),
        )
      } else if (phaseNow === 'Unknown') {
        void message.warning(msg('执行结果未知：平台不会自动重试，请人工核对目标状态'))
      } else if (phaseNow === 'PendingAuthority') {
        void message.success(
          updated.request.status?.escalation?.reason === 'OwnerRequested'
            ? msg('已向管理员申请，等待处理')
            : msg('已记录，还需 {{0}} 位管理员审批', updated.remainingApprovals),
        )
      } else if (phaseNow === 'Rejected') {
        void message.success(msg('已拒绝该修改申请'))
      } else if (phaseNow === 'Cancelled') {
        void message.success(msg('已取消该修改申请'))
      } else if (phaseNow === 'TimedOut') {
        void message.warning(msg('该修改申请已超时'))
      } else {
        void message.success(msg('申请状态：{{0}}', modificationPhaseLabel(phaseNow)))
      }
    },
    onError: (error) => {
      setActionError(userFacingError(error))
      // A refusal is often a lost race (another approver moved the phase).
      // Refresh so the visible actions and quorum match the server.
      invalidateAll()
    },
  })

  const openDetail = (view: AgentModificationRequestView, nextAction: ModificationViewAction | null = null) => {
    setAction(nextAction)
    setReason('')
    setActionError('')
    onRequestChange({ namespace: view.request.metadata.namespace || '', name: view.request.metadata.name })
  }

  const closeDetail = () => {
    if (decide.isPending) return
    setAction(null)
    setReason('')
    setActionError('')
    onRequestChange(null)
  }

  const beginAction = (nextAction: ModificationViewAction) => {
    setAction(nextAction)
    setReason('')
    setActionError('')
  }

  const submitAction = () => {
    if (!detail || !action || decide.isPending) return
    if (!actions.includes(action)) {
      setActionError(msg('申请阶段已变化，该操作当前不可用，请返回后刷新。'))
      return
    }
    const note = reason.trim()
    if (action === 'reject' && !note) {
      void message.warning(msg('请填写拒绝理由'))
      return
    }
    decide.mutate({ chosen: action, view: detail, note })
  }

  // A default-approved request needs no human decision even if a server bug
  // offered one: the contract fixes its actions at none, and the UI refuses to
  // render a consent/approve/reject/cancel button for it.
  const visibleRows = rows.filter(
    (row) =>
      matchRequest(row.request.metadata, keyword) &&
      (!mine || (row.decidable && !row.request.status?.defaultApproval && isActive(row) && row.request.status?.phase !== 'Executing')),
  )
  const decidableCount = rows.filter((entry) => entry.decidable && !entry.request.status?.defaultApproval).length
  const readonlyCount = rows.filter((entry) => !entry.decidable && !entry.request.status?.defaultApproval).length
  const detailActions = detail && !detail.request.status?.defaultApproval ? modificationViewActions(detail.actions) : []
  const actionStillAllowed = Boolean(action && detailActions.includes(action))

  const footer = action ? (
    <Space>
      <Button
        disabled={decide.isPending}
        onClick={() => {
          setAction(null)
          setReason('')
          setActionError('')
        }}
      >
        {msg('返回')}
      </Button>
      <Button
        type="primary"
        danger={action === 'reject'}
        data-test={`confirm-modification-${action}`}
        loading={decide.isPending}
        disabled={decide.isPending || !actionStillAllowed || (action === 'reject' && !reason.trim())}
        onClick={submitAction}
      >
        {confirmButtonLabel(action, Boolean(detail?.willExecute))}
      </Button>
    </Space>
  ) : detail && detailActions.length ? (
    <Space wrap>
      <Button disabled={decide.isPending} onClick={closeDetail}>
        {msg('关闭')}
      </Button>
      {detailActions.includes('cancel') ? (
        <Button data-test="cancel-modification-in-detail" onClick={() => beginAction('cancel')}>
          {msg('取消申请')}
        </Button>
      ) : null}
      {detailActions.includes('reject') ? (
        <Button danger data-test="reject-modification-in-detail" onClick={() => beginAction('reject')}>
          {msg('拒绝')}
        </Button>
      ) : null}
      {detailActions.includes('approve') ? (
        <Button type="primary" data-test="approve-modification-in-detail" onClick={() => beginAction('approve')}>
          {actionButtonLabel('approve', Boolean(detail.willExecute))}
        </Button>
      ) : null}
      {detailActions
        .filter((item) => item === 'consent' || item === 'escalate')
        .map((item) => (
          <Button key={item} type="primary" data-test={`${item}-modification-in-detail`} onClick={() => beginAction(item)}>
            {actionButtonLabel(item, Boolean(detail.willExecute))}
          </Button>
        ))}
    </Space>
  ) : (
    <Button disabled={decide.isPending} onClick={closeDetail}>
      {msg('关闭')}
    </Button>
  )

  return (
    <div data-test="modification-requests">
      {requests.isError ? (
        requests.error instanceof ApiError && requests.error.status === 403 ? (
          <Alert
            className="mb-3"
            type="info"
            showIcon
            title={msg('当前身份无权查看修改申请队列')}
            description={msg('请确认当前登录的账号。修改申请默认仅会话所有者可见，转交后有权处理的管理员才能查看。')}
          />
        ) : (
          <Alert className="mb-3" type="error" showIcon title={msg('修改申请列表加载失败')} description={userFacingError(requests.error)} />
        )
      ) : null}
      {readonlyCount > 0 && decidableCount === 0 ? (
        <Alert
          className="mb-3"
          type="info"
          showIcon
          icon={<ShieldCheck size={14} />}
          title={msg('以下修改申请当前只读')}
          description={msg('可打开详情核对处理进度和执行结果。')}
        />
      ) : null}
      <Panel>
        <PanelToolbar
          start={
            <Select
              aria-label={msg('按阶段筛选修改申请')}
              value={phase}
              onChange={setPhase}
              options={PHASE_FILTERS.map((value) => ({
                value,
                label: value ? MODIFICATION_PHASE_LABELS[value] || value : msg('全部阶段'),
              }))}
            />
          }
          end={
            <Button
              icon={<RefreshCw size={14} />}
              loading={requests.isFetching}
              onClick={() => {
                void requests.refetch()
                if (deepLink) void direct.refetch()
              }}
            >
              {msg('刷新')}
            </Button>
          }
        />
        <ApprovalTable<AgentModificationRequestView>
          keyword={keyword}
          onKeywordChange={setKeyword}
          mine={mine}
          onMineChange={setMine}
          rowKey={(view) => view.request.metadata.uid || `${view.request.metadata.namespace}/${view.request.metadata.name}`}
          loading={requests.isLoading}
          dataSource={visibleRows}
          scroll={{ x: 980 }}
          emptyText={
            mine || keyword || phase
              ? msg('没有匹配的修改申请')
              : msg('暂无与你相关的修改申请；AI 在会话中提交修改工具调用后会出现在这里，命中会话默认审批的申请会自动执行并显示在这里。')
          }
          columns={[
            {
              title: msg('申请与目标'),
              key: 'request',
              width: 210,
              render: (_, view) => (
                <div className="min-w-0">
                  <Typography.Text strong>{view.request.metadata.name}</Typography.Text>
                  <div className="mt-1 text-xs text-ink-weak">{modificationToolLabel(view.request.spec.operation.tool)}</div>
                  <div className="mt-1 break-all text-xs">
                    <Typography.Text code>{targetLine(view)}</Typography.Text>
                  </div>
                  <div className="mt-1 break-all text-xs text-ink-weak">
                    {msg('会话')} {view.request.spec.sessionRef.name} {msg('· 所有者')} {requesterOf(view)}
                  </div>
                </div>
              ),
            },
            {
              title: msg('变更内容'),
              key: 'change',
              render: (_, view) => <PrimaryChange view={view} />,
            },
            {
              title: msg('阶段与权限'),
              key: 'phase',
              width: 205,
              render: (_, view) => {
                const status = view.request.status || {}
                const phaseNow = status.phase || 'PendingUser'
                const required = status.requiredAuthorityApprovers ?? 1
                const approvals = status.approvals?.length || 0
                const defaultApproval = status.defaultApproval
                const defaultApproved = Boolean(defaultApproval)
                return (
                  <div className="flex flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-1">
                      <PhaseBadge view={view} />
                      {defaultApproved ? (
                        <span className="text-xs text-ink-weak">{msg('无需人工审批')}</span>
                      ) : (
                        <span className="text-xs text-ink-weak">
                          {msg('审批')} {approvals} / {required}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1 text-xs">
                      <AccessTag view={view} />
                      <span className="text-ink-weak">{modificationEnvironmentLabel(status.environment)}</span>
                      {!defaultApproved && view.willExecute ? <Tag color={toneTagColor('warning')}>{msg('最终审批即执行')}</Tag> : null}
                    </div>
                    {defaultApproval ? (
                      <div className="break-all text-xs text-ink-weak">
                        <div>
                          {msg('会话策略')} <Typography.Text code>{policyRefLabel(defaultApproval.policy)}</Typography.Text>
                        </div>
                        <div>
                          UID {defaultApproval.policy.uid || '—'} {msg('· 执行人')} {defaultApproval.owner || '—'}
                        </div>
                      </div>
                    ) : null}
                    {!defaultApproved && !view.decidable && view.why ? (
                      <Tooltip title={modificationReasonLabel(view.why)}>
                        <span className="line-clamp-2 text-xs text-ink-weak">{modificationReasonLabel(view.why)}</span>
                      </Tooltip>
                    ) : null}
                    {!defaultApproved && phaseNow === 'PendingAuthority' && view.remainingApprovals > 0 ? (
                      <span className="text-xs text-ink-weak">
                        {msg('还差')} {view.remainingApprovals} {msg('位')}
                      </span>
                    ) : null}
                  </div>
                )
              },
            },
            {
              title: msg('决策期限'),
              key: 'deadline',
              width: 155,
              responsive: ['lg'],
              render: (_, view) => formatDate(view.request.status?.decisionDeadline),
            },
            {
              title: msg('操作'),
              key: 'actions',
              width: 250,
              render: (_, view) => {
                const rowActions = view.request.status?.defaultApproval ? [] : modificationViewActions(view.actions)
                return (
                  <Space size={0} wrap>
                    <Button
                      size="small"
                      type="link"
                      data-test={`open-modification-request-${view.request.metadata.name}`}
                      onClick={() => openDetail(view)}
                    >
                      {msg('详情')}
                    </Button>
                    {rowActions
                      .filter((item) => item === 'consent' || item === 'escalate' || item === 'approve')
                      .map((item) => (
                        <Button
                          key={item}
                          size="small"
                          type="link"
                          data-test={`${item}-modification-${view.request.metadata.name}`}
                          disabled={decide.isPending}
                          onClick={() => openDetail(view, item)}
                        >
                          {actionButtonLabel(item, Boolean(view.willExecute))}
                        </Button>
                      ))}
                    {rowActions.includes('reject') ? (
                      <Button
                        size="small"
                        type="link"
                        danger
                        icon={<XCircle size={13} />}
                        data-test={`reject-modification-${view.request.metadata.name}`}
                        disabled={decide.isPending}
                        onClick={() => openDetail(view, 'reject')}
                      >
                        {msg('拒绝')}
                      </Button>
                    ) : null}
                    {rowActions.includes('cancel') ? (
                      <Button
                        size="small"
                        type="link"
                        data-test={`cancel-modification-${view.request.metadata.name}`}
                        disabled={decide.isPending}
                        onClick={() => openDetail(view, 'cancel')}
                      >
                        {msg('取消')}
                      </Button>
                    ) : null}
                  </Space>
                )
              },
            },
          ]}
        />
      </Panel>
      <Modal
        title={msg('修改申请 · {{0}}', detail?.request.metadata.name || detailKey?.name || '')}
        open={Boolean(detailKey)}
        onCancel={closeDetail}
        closable={!decide.isPending}
        mask={{ closable: !decide.isPending }}
        keyboard={!decide.isPending}
        width={860}
        footer={footer}
        data-test="modification-request-modal"
      >
        {detail ? (
          <>
            <RequestDetail key={`${detail.request.metadata.namespace || ''}/${detail.request.metadata.name}`} api={api} view={detail} />
            {action ? (
              <div data-test="modification-action-confirmation">
                <Alert
                  className="mt-4"
                  type={action === 'reject' || action === 'cancel' || action === 'escalate' ? 'warning' : 'info'}
                  showIcon
                  title={confirmTitle(action, Boolean(detail.willExecute))}
                  description={confirmDescription(action, detail)}
                />
                <ModificationIdentity view={detail} />
                {!actionStillAllowed ? (
                  <Alert
                    className="mt-3"
                    type="warning"
                    showIcon
                    title={msg('当前阶段不再允许该操作')}
                    description={msg('申请可能已被其他审批人推进或进入终态；请返回查看最新状态。')}
                  />
                ) : null}
                {action === 'reject' || action === 'cancel' ? (
                  <div className="mt-3">
                    <label htmlFor="modification-action-reason">
                      <Typography.Text strong>{action === 'reject' ? msg('拒绝理由（必填）') : msg('取消原因（选填）')}</Typography.Text>
                    </label>
                    <Input.TextArea
                      id="modification-action-reason"
                      aria-label={action === 'reject' ? msg('拒绝理由') : msg('取消原因')}
                      className="mt-2"
                      rows={3}
                      maxLength={500}
                      showCount
                      value={reason}
                      disabled={decide.isPending}
                      placeholder={action === 'reject' ? msg('请说明拒绝原因，例如：变更窗口不匹配') : msg('可选：说明取消原因')}
                      onChange={(event) => setReason(event.target.value)}
                    />
                  </div>
                ) : null}
                {actionError ? <Alert className="mt-3" type="error" showIcon title={msg('操作未完成')} description={actionError} /> : null}
              </div>
            ) : actionError ? (
              <Alert className="mt-3" type="error" showIcon title={msg('操作未完成')} description={actionError} />
            ) : null}
          </>
        ) : detailPending ? (
          <Space>
            <Spin size="small" />
            <Typography.Text type="secondary">{msg('正在加载修改申请…')}</Typography.Text>
          </Space>
        ) : (
          <Alert
            type="warning"
            showIcon
            data-test="modification-request-missing"
            title={msg('无法查看该修改申请')}
            description={
              detailError instanceof ApiError && detailError.status === 403
                ? msg('当前身份无权查看该申请，或申请不在你的可见范围内。')
                : detailError instanceof ApiError && detailError.status === 404
                  ? msg('命名空间 {{0}} 下的申请 {{1}} 不存在或已被清理。', detailKey?.namespace || '—', detailKey?.name || '—')
                  : msg('{{0}}。请关闭后刷新队列。', detailError ? userFacingError(detailError) : msg('申请不存在或不在当前列表中'))
            }
          />
        )}
      </Modal>
    </div>
  )
}
