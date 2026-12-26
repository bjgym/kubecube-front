import { agentRequestFromSearch } from '@/domain/agent-navigation'
import { matchRequest, queueDelay } from '@/domain/approval-search'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Descriptions, Input, Modal, Segmented, Select, Space, Spin, Table, Tag, Typography, message } from 'antd'
import { CheckCircle2, Eye, RefreshCw, ShieldCheck, XCircle } from 'lucide-react'
import { useState } from 'react'
import type { AgentApi } from '@/api/agent'
import type { AgentPermissionRequest, AgentPermissionRequestView, AgentPermissionResolved } from '@/types/agent'
import { ApiError } from '@/api/http'
import type { Tone } from '@/shell/components/feedback.tsx'
import { StatusBadge, toneTagColor } from '@/shell/components/feedback.tsx'
import { Panel, PanelToolbar, Section } from '@/shell/components/primitives.tsx'
import { useCompactLayout } from '@/shell/use-media-query'
import { userFacingError } from '../../shared'
import { formatDate } from '@/utils/format'
import { ResolvedPreview } from './PermissionPreview'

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
type Decision = 'approve' | 'reject'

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
  return (
    <div data-test="permission-request-detail">
      <Typography.Paragraph>{request.spec.reason || '（未填写原因）'}</Typography.Paragraph>
      <Descriptions
        size="small"
        column={1}
        bordered
        items={[
          { key: 'session', label: '发起会话', children: request.spec.sessionRef?.name || '—' },
          { key: 'namespaces', label: '申请命名空间', children: (request.spec.namespaces || []).join('、') || '—' },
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
          // The tenant is what turns "I cannot decide this" into "this belongs
          // to somebody who can": an administrator who sees a stuck request
          // needs the name to route it.
          { key: 'tenant', label: '所属租户', children: view.tenant || '—' },
          {
            key: 'access',
            label: '我的权限',
            children: <AccessTag view={view} />,
          },
        ]}
      />
      {!view.decidable && view.why ? (
        <Alert type="info" showIcon className="mt-3" title="我不能审批这条申请" description={view.why} />
      ) : null}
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
      {view.decidable ? (
        <Alert
          type="info"
          showIcon
          className="mt-3"
          title="审批回答 202"
          description="同意或驳回只是写入台账；所需的第二位审批人（prod 双人）通过后，控制器才把申请推进到 Approved 并签发授权。"
        />
      ) : null}
    </div>
  )
}

/** AccessTag is the row's verdict, rendered so nobody has to guess it. */
function AccessTag({ view }: { view: AgentPermissionRequestView }) {
  if (view.decidable) {
    return (
      <Tag color={toneTagColor('success')} icon={<CheckCircle2 size={12} />}>
        可审批
      </Tag>
    )
  }
  if (view.access === 'readonly') {
    return (
      <Tag color={toneTagColor('info')} icon={<Eye size={12} />}>
        只读可见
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
        !!q.state.data?.items.some((row) => row.request.status?.phase === 'Pending'),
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
  const canDecideDetail = Boolean(detail?.decidable && detail.request.status?.phase === 'Pending')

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
    enabled: Boolean(detail),
    retry: false,
  })

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ['agent', 'permission-requests'] })

  const approve = useMutation({
    mutationFn: (request: AgentPermissionRequest) => api.approvePermissionRequest(request.metadata.namespace || '', request.metadata.name),
    onSuccess: (receipt) => {
      void message.success(`已受理：${receipt.phase || '已记录'}${receipt.nextAction === 'await' ? '（等待其他审批人）' : ''}`)
      invalidate()
      closeDetail()
    },
    onError: (error) => void message.error(userFacingError(error)),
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
    if (!detail || !decision || !canDecideDetail || decisionPending) return
    if (decision === 'approve') {
      if (!previewReady) return
      approve.mutate(detail.request)
      return
    }
    const reason = rejectReason.trim()
    if (!reason) {
      void message.warning('请填写驳回理由')
      return
    }
    reject.mutate({ request: detail.request, reason })
  }

  // The list is already filtered by the backend, so what the banner says is a
  // statement about the caller's own standing rather than a guess about
  // permissions: rows that came back decidable are the ones they may act on.
  const decidable = rows.filter((row) => row.decidable).length
  const readOnly = rows.length - decidable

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
            description="权限申请的审批落在租户或项目级：请切换到对应租户的工作空间，或以该租户的管理员或审批人身份登录后再查看。"
            className="mb-3"
          />
        ) : (
          <Alert type="error" showIcon title="申请列表加载失败" description={userFacingError(requests.error)} className="mb-3" />
        )
      ) : null}
      {readOnly > 0 && decidable === 0 ? (
        // A platform administrator's view: every row is real and none is theirs
        // to decide. The reason travels with the row, so the banner repeats it
        // rather than inventing one.
        <Alert
          type="info"
          showIcon
          className="mb-3"
          title="这些申请可查看，但审批权在所属租户"
          description={
            <>
              审批权按「能否授予该范围」派生：你只能审批自己可授予的范围内的申请。下列申请分属其它租户，请把申请编号发给该租户的管理员或审批人。
              {rows[0]?.tenant ? (
                <>
                  {' '}
                  例如这条属于 <Typography.Text code>{rows[0].tenant}</Typography.Text>。
                </>
              ) : null}
            </>
          }
        />
      ) : null}
      {decidable > 0 ? (
        <Alert
          type="success"
          showIcon
          icon={<ShieldCheck size={14} />}
          className="mb-3"
          title={`其中 ${decidable} 条申请落在你可授予的范围内`}
          description="同意或驳回会写入审批台账；达到所需审批人数后由控制器签发授权。"
        />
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
        <Space wrap className="mb-2">
          <Input allowClear placeholder="按编号、空间或 UID 查找" value={keyword} onChange={(e) => setKeyword(e.target.value)} />
          <Button type={mine ? 'primary' : 'default'} onClick={() => setMine(!mine)}>
            待我处理
          </Button>
        </Space>
        <Table<AgentPermissionRequestView>
          rowKey={(view) => view.request.metadata.uid || view.request.metadata.name}
          loading={requests.isLoading}
          dataSource={rows.filter(
            (v) => matchRequest(v.request.metadata, keyword) && (!mine || (v.decidable && v.request.status?.phase === 'Pending')),
          )}
          pagination={false}
          size="small"
          locale={{ emptyText: '暂无与当前身份相关的申请' }}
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
              width: 180,
              render: (_, view) => (
                <Space>
                  <Button
                    size="small"
                    type="link"
                    data-test={`open-permission-request-${view.request.metadata.name}`}
                    onClick={() => openDetail(view)}
                  >
                    详情
                  </Button>
                  {/* The buttons exist only where the backend said "decide": a
                      read-only row is the platform administrator watching a
                      tenant's queue, and a button there would be a promise the
                      API refuses. */}
                  {view.decidable && view.request.status?.phase === 'Pending' ? (
                    <>
                      <Button
                        size="small"
                        type="link"
                        icon={<CheckCircle2 size={13} />}
                        data-test={`approve-request-${view.request.metadata.name}`}
                        disabled={decisionPending}
                        onClick={() => openDetail(view, 'approve')}
                      >
                        同意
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
              ),
            },
          ]}
        />
      </Panel>
      <Modal
        title={`${decision && canDecideDetail ? (decision === 'approve' ? '确认同意' : '确认驳回') : ''}权限申请 · ${detail?.request.metadata.name || detailKey?.name || ''}`}
        open={Boolean(detailKey)}
        onCancel={closeDetail}
        closable={!decisionPending}
        mask={{ closable: !decisionPending }}
        keyboard={!decisionPending}
        width={640}
        footer={
          canDecideDetail ? (
            decision ? (
              <Space>
                <Button disabled={decisionPending} onClick={() => setDecision(null)}>
                  返回
                </Button>
                <Button
                  type="primary"
                  danger={decision === 'reject'}
                  data-test={`confirm-${decision}-request`}
                  loading={decision === 'approve' ? approve.isPending : reject.isPending}
                  disabled={decisionPending || (decision === 'approve' ? !previewReady : !rejectReason.trim())}
                  onClick={submitDecision}
                >
                  {decision === 'approve' ? '确认同意' : '确认驳回'}
                </Button>
              </Space>
            ) : (
              <Space>
                <Button danger data-test="reject-in-detail" disabled={decisionPending} onClick={() => setDecision('reject')}>
                  驳回
                </Button>
                <Button type="primary" data-test="approve-in-detail" disabled={decisionPending} onClick={() => setDecision('approve')}>
                  同意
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
            {decision && canDecideDetail ? (
              <div data-test="request-decision-confirmation">
                <Alert
                  type={decision === 'approve' ? 'info' : 'warning'}
                  showIcon
                  className="mt-4"
                  title={`确认${decision === 'approve' ? '同意' : '驳回'}申请 ${detail.request.metadata.name}？`}
                  description={
                    <>
                      命名空间：<Typography.Text code>{detail.request.metadata.namespace || '—'}</Typography.Text>。
                      {decision === 'approve' ? '请核对对象与范围预览后再确认。' : '该决定会连同驳回理由写入审批台账。'}
                    </>
                  }
                />
                {decision === 'reject' ? (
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
