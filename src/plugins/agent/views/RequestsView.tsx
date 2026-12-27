import { agentRequestFromSearch } from '@/domain/agent-navigation'
import { matchRequest, queueDelay } from '@/domain/approval-search'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Descriptions, Input, Modal, Segmented, Select, Space, Spin, Tag, Typography, message } from 'antd'
import { CheckCircle2, Eye, RefreshCw, XCircle } from 'lucide-react'
import { useState } from 'react'
import type { AgentApi } from '@/api/agent'
import type {
  AgentPermissionRequest,
  AgentPermissionRequestView,
  AgentPermissionResolved,
  AgentPermissionTarget,
  AgentTargetObject,
} from '@/types/agent'
import { ApiError } from '@/api/http'
import type { Tone } from '@/shell/components/feedback.tsx'
import { StatusBadge, toneTagColor } from '@/shell/components/feedback.tsx'
import { Panel, PanelToolbar, Section } from '@/shell/components/primitives.tsx'
import { useCompactLayout } from '@/shell/use-media-query'
import { userFacingError } from '../../shared'
import { formatDate } from '@/utils/format'
import { ResolvedPreview } from './PermissionPreview'
import { ApprovalTable } from './ApprovalTable'

/** The request phases and the tone each one reads in. */
const phaseTone: Record<string, Tone> = {
  Pending: 'warning',
  Approved: 'success',
  Rejected: 'danger',
  Expired: 'neutral',
  Cancelled: 'neutral',
}
const phaseLabel: Record<string, string> = {
  Pending: '待审批',
  Approved: '已通过',
  Rejected: '已驳回',
  Expired: '已过期',
  Cancelled: '已取消',
}

type PhaseFilter = '' | 'Pending' | 'Approved' | 'Rejected' | 'Expired' | 'Cancelled'

const phaseOptions: { value: PhaseFilter; label: string }[] = [
  { value: '', label: '全部阶段' },
  { value: 'Pending', label: '待审批' },
  { value: 'Approved', label: '已通过' },
  { value: 'Rejected', label: '已驳回' },
  { value: 'Expired', label: '已过期' },
  { value: 'Cancelled', label: '已取消' },
]
type Decision = 'approve' | 'escalate' | 'review' | 'reject'

function isPending(view: AgentPermissionRequestView) {
  return (view.request.status?.phase || 'Pending') === 'Pending'
}

function approvalAction(view?: AgentPermissionRequestView | null) {
  if (!view?.decidable || !isPending(view)) return null
  const action = view.decisionAction
  return action === 'approve' || action === 'escalate' || action === 'review' ? action : null
}

function decisionLabel(decision: Decision) {
  if (decision === 'escalate') return '向管理员申请'
  return decision === 'reject' ? '驳回' : '同意'
}

function requestedScope(target: AgentPermissionTarget = {}) {
  const objects = (items?: AgentTargetObject[]) =>
    items?.map((item) => [item.apiVersion, item.namespace, item.kind, item.name, item.uid].filter(Boolean).join(' / ')).join('、')
  const pairs = (filters?: Record<string, string>) =>
    Object.entries(filters || {})
      .map(([key, value]) => `${key}=${value}`)
      .join('、')
  const lines = [
    ['资源类型', target.kinds?.join('、')],
    ['对象', objects(target.objects)],
    ['标签', pairs(target.matchLabels)],
    ['注解', pairs(target.matchAnnotations)],
    ['排除类型', target.excludeKinds?.join('、')],
    ['排除对象', objects(target.excludeObjects)],
  ].filter(([, value]) => value)
  return lines.length
    ? lines.map(([label, value]) => (
        <div key={label} className="break-all">
          <span className="mr-2 text-ink-weak">{label}</span>
          {value}
        </div>
      ))
    : '未指定对象或筛选条件'
}

interface RequestIdentity {
  namespace: string
  name: string
}

function RequestDetail({
  view,
  resolved,
  previewLoading,
  previewFailed,
  previewError,
  onRetryPreview,
}: {
  view: AgentPermissionRequestView
  resolved?: AgentPermissionResolved
  previewLoading: boolean
  previewFailed: boolean
  previewError: unknown
  onRetryPreview: () => void
}) {
  const request: AgentPermissionRequest = view.request
  const action = approvalAction(view)
  return (
    <div data-test="permission-request-detail">
      <Typography.Paragraph>{request.spec.reason || '（未填写原因）'}</Typography.Paragraph>
      <Descriptions
        size="small"
        column={1}
        bordered
        items={[
          { key: 'session', label: '发起会话', children: request.spec.sessionRef?.name || '—' },
          { key: 'owner', label: '会话所有者', children: request.status?.requester || '—' },
          { key: 'namespaces', label: '申请命名空间', children: (request.spec.namespaces || []).join('、') || '—' },
          { key: 'target', label: '申请范围', children: requestedScope(request.spec.target) },
          {
            key: 'tools',
            label: '申请工具',
            children: (request.spec.tools || []).length ? (request.spec.tools || []).join('、') : '全部读工具',
          },
          { key: 'ttl', label: '有效期', children: request.spec.ttl || '随会话' },
          {
            key: 'approvers',
            label: '审批进度',
            children: `${request.status?.approvals?.length || 0} / ${request.status?.requiredApprovers ?? 1}`,
          },
          { key: 'tenant', label: '所属租户', children: view.tenant || '—' },
          {
            key: 'access',
            label: '我的权限',
            children: <AccessTag view={view} />,
          },
        ]}
      />
      {view.escalated && !view.decidable && isPending(view) ? (
        <Alert type="info" showIcon className="mt-3" title="已向管理员申请" description="请等待目标范围的审批人处理。" />
      ) : !view.decidable && view.why ? (
        <Alert type="info" showIcon className="mt-3" title="我不能审批这条申请" description={view.why} />
      ) : null}
      {action === 'escalate' ? (
        <Alert
          type="warning"
          showIcon
          className="mt-3"
          title="你缺少部分读取权限"
          description="这条申请目前仅你可见。确认后，目标范围的审批人将看到申请原因、读取范围和有效期。你也可以驳回申请。"
        />
      ) : null}
      {action === 'review' ? (
        <Alert
          type="info"
          showIcon
          className="mt-3"
          title="会话所有者已请求协助"
          description="请先核对所有者的实际读取权限。如有缺失，请先在权限管理中处理，再回来审批。系统会重新校验所有者的权限。你也可以直接驳回。"
        />
      ) : null}
      {action === 'approve' || action === 'review' ? (
        <Section title="范围预览" className="mt-4">
          {previewLoading ? (
            <Space data-test="permission-request-preview-loading">
              <Spin size="small" />
              <Typography.Text type="secondary">正在加载范围预览，请稍候…</Typography.Text>
            </Space>
          ) : previewFailed ? (
            <Alert
              type="error"
              showIcon
              title="范围预览加载失败"
              description={
                <Space orientation="vertical" size="small">
                  <Typography.Text>{previewError ? userFacingError(previewError) : '未获取到授权范围，请重试。'}</Typography.Text>
                  <Typography.Text type="secondary">无法确认授权范围时不能同意申请，请重试或先驳回。</Typography.Text>
                  <Button size="small" data-test="retry-request-preview" onClick={onRetryPreview}>
                    重试
                  </Button>
                </Space>
              }
            />
          ) : resolved ? (
            <ResolvedPreview resolved={resolved} />
          ) : null}
        </Section>
      ) : null}
    </div>
  )
}

/** AccessTag is the row's verdict, rendered so nobody has to guess it. */
function AccessTag({ view }: { view: AgentPermissionRequestView }) {
  const action = approvalAction(view)
  if (action) {
    return (
      <Tag color={toneTagColor('success')} icon={<CheckCircle2 size={12} />}>
        {action === 'escalate' ? '待确认转交' : action === 'review' ? '已转交给我' : '可审批'}
      </Tag>
    )
  }
  if (view.access !== 'none') {
    return (
      <Tag color={toneTagColor('info')} icon={<Eye size={12} />}>
        {view.escalated && isPending(view) ? '已转交管理员' : '只读可见'}
      </Tag>
    )
  }
  return <Tag>不可见</Tag>
}

/** 权限申请队列：审批 AI 的额外读取范围；变更单在「审批」菜单内切换。 */
export function RequestsView({ api, search = '' }: { api: AgentApi; search?: string }) {
  const compact = useCompactLayout(560)
  const queryClient = useQueryClient()
  const [phase, setPhase] = useState<PhaseFilter>('')
  const [detailKey, setDetailKey] = useState<RequestIdentity | null>(() => agentRequestFromSearch(search))
  const [keyword, setKeyword] = useState('')
  const [mine, setMine] = useState(false)
  const [decision, setDecision] = useState<Decision | null>(null)
  const [rejectReason, setRejectReason] = useState('')

  const requests = useQuery({
    queryKey: ['agent', 'permission-requests', phase],
    queryFn: () => api.listPermissionRequests(phase ? { phase } : {}),
    retry: false,
    refetchInterval: (q) =>
      queueDelay(
        q.state.status === 'error',
        !!q.state.data?.items.some(isPending),
        q.state.dataUpdateCount + q.state.errorUpdateCount,
        !q.state.data?.items.length,
      ),
  })

  const rows = requests.data?.items ?? []
  const detail = detailKey
    ? (rows.find((row) => (row.request.metadata.namespace || '') === detailKey.namespace && row.request.metadata.name === detailKey.name) ??
      null)
    : null
  const detailMissing = Boolean(detailKey && requests.data && !detail)
  const action = approvalAction(detail)
  const canDecideDetail = Boolean(action)
  // A refresh must never change an open approval into consent to disclose the request.
  const currentDecision = decision === 'reject' || action === decision ? decision : null

  const openDetail = (view: AgentPermissionRequestView, nextDecision: Decision | null = null) => {
    setDetailKey({ namespace: view.request.metadata.namespace || '', name: view.request.metadata.name })
    setDecision(nextDecision)
    setRejectReason('')
  }

  const closeDetail = () => {
    setDetailKey(null)
    setDecision(null)
    setRejectReason('')
  }

  // The preview is a second read rather than part of the row: it counts live
  // objects, which is the expensive question and not one the list should ask
  // for every request on the page.
  const preview = useQuery({
    queryKey: [
      'agent',
      'permission-request-preview',
      detail?.request.metadata.namespace,
      detail?.request.metadata.name,
      detail?.request.metadata.resourceVersion,
    ],
    queryFn: () => api.resolvePermissionRequest(detail!.request.metadata.namespace || '', detail!.request.metadata.name),
    enabled: action === 'approve' || action === 'review',
    retry: false,
  })

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ['agent', 'permission-requests'] })

  const approve = useMutation({
    mutationFn: ({ request, escalate }: { request: AgentPermissionRequest; escalate: boolean }) =>
      escalate
        ? api.approvePermissionRequest(request.metadata.namespace || '', request.metadata.name, { escalate: true })
        : api.approvePermissionRequest(request.metadata.namespace || '', request.metadata.name),
    onSuccess: (_, { escalate }) => {
      void message.success(escalate ? '已向管理员申请，等待处理' : '已记录同意，授权以申请状态为准')
      invalidate()
      closeDetail()
    },
    onError: (error) => {
      void message.error(userFacingError(error))
      invalidate()
    },
  })

  const reject = useMutation({
    mutationFn: ({ request, reason }: { request: AgentPermissionRequest; reason: string }) =>
      api.rejectPermissionRequest(request.metadata.namespace || '', request.metadata.name, reason.trim()),
    onSuccess: () => {
      void message.success('已驳回')
      invalidate()
      closeDetail()
    },
    onError: (error) => void message.error(userFacingError(error)),
  })

  const decisionPending = approve.isPending || reject.isPending
  const previewReady = Boolean(detail && preview.data && !preview.isError && !preview.isFetching)

  const submitDecision = () => {
    if (!detail || !currentDecision || !canDecideDetail || decisionPending) return
    if (currentDecision !== 'reject') {
      if (currentDecision !== 'escalate' && !previewReady) return
      approve.mutate({ request: detail.request, escalate: currentDecision === 'escalate' })
      return
    }
    const reason = rejectReason.trim()
    if (!reason) {
      void message.warning('请填写驳回理由')
      return
    }
    reject.mutate({ request: detail.request, reason })
  }

  const visibleRows = rows.filter((view) => matchRequest(view.request.metadata, keyword) && (!mine || approvalAction(view)))

  return (
    <div>
      {requests.isError ? (
        // The new list answers per row rather than refusing the page, so a 403
        // here means the caller cannot read permission requests at all. Say what
        // that means instead of repeating the server's raw "forbidden" text.
        requests.error instanceof ApiError && requests.error.status === 403 ? (
          <Alert
            type="info"
            showIcon
            title="当前身份无权查看申请队列"
            description="请确认当前登录的账号。你可以查看自己会话的申请和有权处理的转交申请。"
            className="mb-3"
          />
        ) : (
          <Alert type="error" showIcon title="申请列表加载失败" description={userFacingError(requests.error)} className="mb-3" />
        )
      ) : null}
      <Panel>
        <PanelToolbar
          start={
            compact ? (
              <Select<PhaseFilter> aria-label="权限申请阶段" value={phase} options={phaseOptions} onChange={setPhase} />
            ) : (
              <Segmented<PhaseFilter> value={phase} options={phaseOptions} onChange={setPhase} />
            )
          }
          end={
            <Button icon={<RefreshCw size={14} />} onClick={() => void requests.refetch()} loading={requests.isFetching}>
              刷新
            </Button>
          }
        />
        <ApprovalTable<AgentPermissionRequestView>
          keyword={keyword}
          onKeywordChange={setKeyword}
          mine={mine}
          onMineChange={setMine}
          rowKey={(view) => view.request.metadata.uid || view.request.metadata.name}
          loading={requests.isLoading}
          dataSource={visibleRows}
          emptyText={mine || keyword || phase ? '没有匹配的权限申请' : '暂无与当前身份相关的申请'}
          scroll={{ x: 920 }}
          columns={[
            {
              title: '申请与会话',
              key: 'name',
              render: (_, view) => {
                return (
                  <div className="min-w-0">
                    <Typography.Text strong>{view.request.metadata.name}</Typography.Text>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-weak">
                      <span>
                        会话 <Typography.Text code>{view.request.spec.sessionRef?.name || '—'}</Typography.Text>
                      </span>
                      {view.tenant ? (
                        <span>
                          租户 <Typography.Text code>{view.tenant}</Typography.Text>
                        </span>
                      ) : null}
                    </div>
                  </div>
                )
              },
            },
            { title: '申请原因', key: 'reason', ellipsis: true, render: (_, view) => view.request.spec.reason || '—' },
            {
              title: '状态与权限',
              key: 'phase',
              width: 160,
              render: (_, view) => {
                const status = view.request.status?.phase || 'Pending'
                return (
                  <div className="flex flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-1">
                      <StatusBadge tone={phaseTone[status]}>{phaseLabel[status] || status}</StatusBadge>
                      <span className="text-xs text-ink-weak">
                        审批{' '}
                        <span>{`${view.request.status?.approvals?.length || 0} / ${view.request.status?.requiredApprovers ?? 1}`}</span>
                      </span>
                    </div>
                    <AccessTag view={view} />
                  </div>
                )
              },
            },
            { title: '创建时间', key: 'created', width: 150, render: (_, view) => formatDate(view.request.metadata.creationTimestamp) },
            {
              title: '操作',
              key: 'actions',
              width: 216,
              render: (_, view) => {
                const available = approvalAction(view)
                return (
                  <Space size={0} wrap>
                    <Button
                      size="small"
                      type="link"
                      data-test={`open-permission-request-${view.request.metadata.name}`}
                      onClick={() => openDetail(view)}
                    >
                      详情
                    </Button>
                    {available ? (
                      <>
                        <Button
                          size="small"
                          type="link"
                          icon={<CheckCircle2 size={13} />}
                          data-test={`${available}-request-${view.request.metadata.name}`}
                          disabled={decisionPending}
                          onClick={() => openDetail(view, available)}
                        >
                          {decisionLabel(available)}
                        </Button>
                        <Button
                          size="small"
                          type="link"
                          danger
                          icon={<XCircle size={13} />}
                          data-test={`reject-request-${view.request.metadata.name}`}
                          disabled={decisionPending}
                          onClick={() => openDetail(view, 'reject')}
                        >
                          驳回
                        </Button>
                      </>
                    ) : null}
                  </Space>
                )
              },
            },
          ]}
        />
      </Panel>
      <Modal
        title={`权限申请 · ${detail?.request.metadata.name || detailKey?.name || ''}`}
        open={Boolean(detailKey)}
        onCancel={closeDetail}
        closable={!decisionPending}
        mask={{ closable: !decisionPending }}
        keyboard={!decisionPending}
        width={640}
        footer={
          action ? (
            currentDecision ? (
              <Space>
                <Button disabled={decisionPending} onClick={() => setDecision(null)}>
                  返回
                </Button>
                <Button
                  type="primary"
                  danger={currentDecision === 'reject'}
                  data-test={`confirm-${currentDecision}-request`}
                  loading={currentDecision === 'reject' ? reject.isPending : approve.isPending}
                  disabled={
                    decisionPending ||
                    (currentDecision === 'reject' ? !rejectReason.trim() : currentDecision !== 'escalate' && !previewReady)
                  }
                  onClick={submitDecision}
                >
                  确认{decisionLabel(currentDecision)}
                </Button>
              </Space>
            ) : (
              <Space>
                <Button danger data-test="reject-in-detail" disabled={decisionPending} onClick={() => setDecision('reject')}>
                  驳回
                </Button>
                <Button type="primary" data-test={`${action}-in-detail`} disabled={decisionPending} onClick={() => setDecision(action)}>
                  {decisionLabel(action)}
                </Button>
              </Space>
            )
          ) : (
            <Button disabled={decisionPending} onClick={closeDetail}>
              关闭
            </Button>
          )
        }
        data-test="permission-request-modal"
      >
        {detail ? (
          <>
            <RequestDetail
              view={detail}
              resolved={preview.data}
              previewLoading={preview.isPending || preview.isFetching}
              previewFailed={preview.isError || (!preview.isPending && !preview.isFetching && !preview.data)}
              previewError={preview.error}
              onRetryPreview={() => void preview.refetch()}
            />
            {currentDecision && canDecideDetail ? (
              <div data-test="request-decision-confirmation">
                <Alert
                  type={currentDecision === 'reject' || currentDecision === 'escalate' ? 'warning' : 'info'}
                  showIcon
                  className="mt-4"
                  title={
                    currentDecision === 'escalate'
                      ? '确认向管理员申请读取权限？'
                      : `确认${decisionLabel(currentDecision)}申请 ${detail.request.metadata.name}？`
                  }
                  description={
                    <>
                      申请范围位于 <Typography.Text code>{detail.request.spec.namespaces?.join('、') || '—'}</Typography.Text>。
                      {currentDecision === 'escalate'
                        ? '转交只会提交申请，AI 仍未获得读取权限。'
                        : currentDecision === 'reject'
                          ? '该决定会连同驳回理由写入审批台账。'
                          : '同意后仅本次会话可以在有效期内读取上述范围。'}
                    </>
                  }
                />
                {currentDecision === 'reject' ? (
                  <div className="mt-3">
                    <label htmlFor="permission-request-reject-reason">
                      <Typography.Text strong>驳回理由（必填）</Typography.Text>
                    </label>
                    <Input.TextArea
                      id="permission-request-reject-reason"
                      aria-label="驳回理由"
                      value={rejectReason}
                      onChange={(event) => setRejectReason(event.target.value)}
                      placeholder="请说明驳回原因"
                      autoSize={{ minRows: 3, maxRows: 5 }}
                      maxLength={500}
                      showCount
                      required
                      disabled={decisionPending}
                      className="mt-2"
                    />
                  </div>
                ) : null}
              </div>
            ) : null}
          </>
        ) : detailMissing ? (
          <Alert
            type="warning"
            showIcon
            data-test="permission-request-missing"
            title="申请已不在当前列表中"
            description={`命名空间 ${detailKey?.namespace || '—'} 下的申请 ${detailKey?.name || '—'} 可能已进入其他阶段或已被删除，请关闭后刷新列表。`}
          />
        ) : (
          <Space>
            <Spin size="small" />
            <Typography.Text type="secondary">正在更新申请详情…</Typography.Text>
          </Space>
        )}
      </Modal>
    </div>
  )
}
