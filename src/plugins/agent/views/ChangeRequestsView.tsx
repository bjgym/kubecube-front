import { useApprovalDraft } from '@/domain/console-draft'
import { msg, useMessage } from '@/shell/i18n/messages'
import { agentRequestFromSearch } from '@/domain/agent-navigation'
import { matchRequest, queueDelay, sameRequest, type RequestTarget } from '@/domain/approval-search'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Descriptions, Input, Select, Modal, Popconfirm, Space, Typography, message } from 'antd'
import { Rocket, RefreshCw, XCircle } from 'lucide-react'
import { useRef, useState } from 'react'
import type { AgentApi } from '@/api/agent'
import type { Tone } from '@/shell/components/feedback.tsx'
import { StatusBadge } from '@/shell/components/feedback.tsx'
import { Panel, PanelToolbar } from '@/shell/components/primitives.tsx'
import type { AgentChangeRequest, AgentReceipt } from '@/types/agent'
import { userFacingError } from '../../shared'
import { formatDate } from '@/utils/format'
import { ApprovalTable } from './ApprovalTable'

/**
 * The change-request phase words and their tones, one per phase the API returns.
 */
const phaseTone: Record<string, Tone> = {
  Pending: 'warning',
  Accepted: 'success',
  Applied: 'info',
  Rejected: 'danger',
  Cancelled: 'neutral',
}
const phaseLabel: Record<string, string> = {
  get Pending() {
    return msg('待审批')
  },
  get Accepted() {
    return msg('已通过')
  },
  get Applied() {
    return msg('已落地')
  },
  get Rejected() {
    return msg('已驳回')
  },
  get Cancelled() {
    return msg('已取消')
  },
}

/**
 * Evidence is a three-way answer, not a Kubernetes status: `not-run` means the
 * check never happened, which is neither a success nor a failure. It keeps its
 * own tone so the row does not imply a verdict nobody reached.
 */
const evidenceTone: Record<string, Tone> = { passed: 'success', failed: 'danger', 'not-run': 'neutral' }
const evidenceLabel: Record<string, string> = {
  get passed() {
    return msg('通过')
  },
  get failed() {
    return msg('未通过')
  },
  get 'not-run'() {
    return msg('未执行')
  },
}

/** Identify the exact record and change set confirmed by a terminal action. */
function ChangeRequestIdentity({ change }: { change: AgentChangeRequest }) {
  const msg = useMessage()

  const cluster = change.spec.groupRef?.cluster
  const group = change.spec.groupRef?.name
  const digest = change.spec.changeSet?.digest
  return (
    <div className="mt-2 text-xs">
      <div>
        {msg('变更单：')}
        <Typography.Text code>{change.metadata.name}</Typography.Text>
      </div>
      {cluster ? (
        <div>
          {msg('集群：')}
          {cluster}
        </div>
      ) : null}
      {group ? (
        <div>
          {msg('资源组：')}
          {group}
        </div>
      ) : null}
      {digest ? (
        <div className="break-all">
          digest：<Typography.Text code>{digest}</Typography.Text>
        </div>
      ) : null}
    </div>
  )
}

function ChangeRequestDetail({ change }: { change: AgentChangeRequest }) {
  const msg = useMessage()

  const evidence = change.spec.evidence
  const dryRun = evidence?.dryRun || 'not-run'
  const policy = evidence?.policy || 'not-run'
  const smokeTest = evidence?.smokeTest || 'not-run'
  return (
    <div data-test="change-detail">
      <Typography.Paragraph>{change.spec.summary || msg('（无摘要）')}</Typography.Paragraph>
      <Descriptions
        size="small"
        column={1}
        bordered
        items={[
          {
            key: 'digest',
            label: msg('变更摘要 (digest)'),
            children: <Typography.Text code>{change.spec.changeSet.digest}</Typography.Text>,
          },
          { key: 'sandbox', label: msg('沙箱'), children: change.spec.changeSet.sandboxUID || change.spec.evidence?.sandboxUID || '—' },
          {
            key: 'dryrun',
            label: msg('干跑'),
            children: <StatusBadge tone={evidenceTone[dryRun]}>{evidenceLabel[dryRun]}</StatusBadge>,
          },
          {
            key: 'policy',
            label: msg('策略校验'),
            children: <StatusBadge tone={evidenceTone[policy]}>{evidenceLabel[policy]}</StatusBadge>,
          },
          {
            key: 'smoke',
            label: msg('冒烟测试'),
            children: <StatusBadge tone={evidenceTone[smokeTest]}>{evidenceLabel[smokeTest]}</StatusBadge>,
          },
          {
            key: 'quota',
            label: msg('配额变化'),
            children: evidence?.quota?.delta
              ? Object.entries(evidence.quota.delta)
                  .map(([key, value]) => `${key} +${value}`)
                  .join('，')
              : '—',
          },
          {
            key: 'approvers',
            label: msg('审批进度'),
            children: change.spec.changeSet?.sandboxUID
              ? change.status?.approvalSnapshot?.finalApprovers?.join('、') || change.status?.requester
              : `${change.status?.approvals?.length || 0} / ${change.status?.requiredApprovers ?? 2}`,
          },
          { key: 'requester', label: msg('发起会话'), children: change.spec.sessionRef?.name || '—' },
        ]}
      />
      <Alert
        type="info"
        showIcon
        className="mt-3"
        title={msg('审批与落地确认都是记录')}
        description={msg(
          '审批只记录审批人的决定；达到这张变更单所需的审批人数后进入 Accepted。确认已落地只记录人已通过 Helm、流水线等外部通道完成落地，平台不会应用资源。',
        )}
      />
    </div>
  )
}

/** 变更单：AI 在沙箱产出的变更，由人审批并在外部通道落地后记录结果。 */
export function ChangeRequestsView({ api, search = '' }: { api: AgentApi; search?: string }) {
  const msg = useMessage()
  const query = new URLSearchParams(search)
  const name = query.get('deliveryCR')
  const namespace = query.get('deliveryNamespace')
  const uid = query.get('deliveryUID')
  const queryClient = useQueryClient()
  const [focused, setFocused] = useState<RequestTarget | null>(() => agentRequestFromSearch(search))
  const setDetail = (record: AgentChangeRequest | null) => setFocused(record?.metadata ?? null)
  const [keyword, setKeyword] = useState('')
  const [mine, setMine] = useState(false)
  const [phaseFilter, setPhaseFilter] = useState('')
  const [rejectTarget, setRejectTarget] = useState<AgentChangeRequest | null>(null)
  const [rejectReason, setRejectReason] = useState('')

  const changes = useQuery({
    queryKey: ['agent', 'changes'],
    queryFn: () => api.listChangeRequests(),
    refetchInterval: (q) =>
      queueDelay(
        q.state.status === 'error',
        !!q.state.data?.items.some((c) => c.status?.phase === 'Pending'),
        q.state.dataUpdateCount + q.state.errorUpdateCount,
        !q.state.data?.items.length,
      ),
  })

  const detail = focused ? changes.data?.items.find((c) => sameRequest(c.metadata, focused)) : null
  const draftId = useApprovalDraft('change', detail?.metadata)
  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ['agent', 'changes'] })

  const mutate = (action: 'approve' | 'land' | 'reject' | 'cancel') => ({
    mutationFn: async ({ change, reason }: { change: AgentChangeRequest; reason?: string }) => {
      const ns = change.metadata.namespace || ''
      if (action === 'approve') return api.approveChangeRequest(ns, change.metadata.name, ...(draftId ? ([draftId] as const) : []))
      if (action === 'land') return api.landChangeRequest(ns, change.metadata.name)
      if (action === 'reject')
        return api.rejectChangeRequest(ns, change.metadata.name, reason?.trim(), ...(draftId ? ([draftId] as const) : []))
      return api.cancelChangeRequest(ns, change.metadata.name)
    },
    onSuccess: (receipt: AgentReceipt) => {
      const actionLabel = { approve: msg('审批'), land: msg('外部通道落地'), reject: msg('驳回'), cancel: msg('取消') }[action]
      void message.success(
        msg(
          '{{0}}已记录：{{1}}{{2}}',
          actionLabel,
          receipt.phase || msg('已受理'),
          receipt.nextAction === 'await' ? msg('（等待其他审批人）') : '',
        ),
      )
      invalidate()
      setDetail(null)
      setRejectTarget(null)
      setRejectReason('')
    },
    onError: (error: unknown) => void message.error(userFacingError(error)),
  })

  const approve = useMutation(mutate('approve'))
  const land = useMutation(mutate('land'))
  const reject = useMutation(mutate('reject'))
  const cancel = useMutation(mutate('cancel'))
  const busy = approve.isPending || land.isPending || reject.isPending || cancel.isPending
  const pendingActions = useRef(new Set<string>())

  const runExclusive = (key: string, start: (onSettled: () => void) => void) => {
    if (pendingActions.current.has(key)) return
    pendingActions.current.add(key)
    start(() => pendingActions.current.delete(key))
  }

  const submitRejection = () => {
    if (!rejectTarget || reject.isPending) return
    const reason = rejectReason.trim()
    if (!reason) {
      void message.error(msg('请填写驳回理由'))
      return
    }
    runExclusive(`reject-${rejectTarget.metadata.uid || rejectTarget.metadata.name}`, (onSettled) =>
      reject.mutate({ change: rejectTarget, reason }, { onSettled }),
    )
  }

  const requestApproval = (change: AgentChangeRequest) => {
    if (busy) return
    Modal.confirm({
      title: msg('审批通过变更单 {{0}}？', change.metadata.name),
      content: (
        <div>
          <ChangeRequestDetail change={change} />
          <p>
            {msg('目标清单 ·')} {change.spec.changeSet.namespace} / {change.spec.changeSet.configMapRef}
          </p>
          <ChangeRequestIdentity change={change} />
        </div>
      ),
      okText: msg('确认审批'),
      cancelText: msg('返回'),
      onOk: () => {
        if (!busy) {
          runExclusive(`approve-${change.metadata.uid || change.metadata.name}`, (onSettled) => approve.mutate({ change }, { onSettled }))
        }
      },
    })
  }

  return (
    <div>
      {changes.isError ? (
        <Alert type="error" showIcon title={msg('变更单列表加载失败')} description={userFacingError(changes.error)} className="mb-3" />
      ) : null}
      {name ? (
        <Alert className="mb-3" showIcon type="info" title={`发布计划绑定的变更单 · ${namespace}/${name}`} description={`UID ${uid}`} />
      ) : null}
      <Panel>
        <div className="px-4 pt-3">
          <Typography.Text type="secondary">
            {msg('沙箱里验证过的变更不会由平台自动应用。达到审批人数后，可经外部通道执行，再回来确认已落地。发起会话不计入审批人数。')}
          </Typography.Text>
        </div>
        <PanelToolbar
          start={
            <Select
              aria-label={msg('变更单阶段')}
              value={phaseFilter}
              onChange={setPhaseFilter}
              options={[{ value: '', label: msg('全部阶段') }, ...Object.entries(phaseLabel).map(([value, label]) => ({ value, label }))]}
            />
          }
          end={
            <Button icon={<RefreshCw size={14} />} onClick={() => void changes.refetch()} loading={changes.isFetching}>
              {msg('刷新')}
            </Button>
          }
        />
        {focused && changes.isSuccess && !detail && (
          <Alert type="warning" message={msg('未找到指定变更单，可能已过期或无权查看')} closable onClose={() => setFocused(null)} />
        )}
        <ApprovalTable<AgentChangeRequest>
          keyword={keyword}
          onKeywordChange={setKeyword}
          mine={mine}
          onMineChange={setMine}
          rowKey={(change) => change.metadata.uid || change.metadata.name}
          loading={changes.isLoading}
          dataSource={changes.data?.items.filter(
            (c) =>
              (!name || (c.metadata.name === name && c.metadata.namespace === namespace && c.metadata.uid === uid)) &&
              (!mine || (c.status?.phase === 'Pending' && c.canApprove === true)) &&
              matchRequest(c.metadata, keyword) &&
              (!phaseFilter || (c.status?.phase || 'Pending') === phaseFilter),
          )}
          emptyText={
            name
              ? msg('当前范围内找不到对应变更单，请核对权限和对象身份')
              : mine
                ? msg('未找到服务器确认可由我审批的变更单')
                : keyword || phaseFilter
                  ? msg('没有匹配的变更单')
                  : msg('暂无变更单')
          }
          scroll={{ x: 960 }}
          columns={[
            {
              title: msg('变更单与摘要'),
              key: 'summary',
              render: (_, record) => {
                return (
                  <div className="min-w-0">
                    <Typography.Text strong>{record.metadata.name}</Typography.Text>
                    <div className="line-clamp-2 text-xs text-ink-weak">{record.spec.summary || '—'}</div>
                  </div>
                )
              },
            },
            {
              title: msg('阶段与验证'),
              key: 'state',
              width: 190,
              render: (_, record) => {
                const phase = record.status?.phase || 'Pending'
                const evidence = record.spec.evidence
                return (
                  <div>
                    <StatusBadge tone={phaseTone[phase]}>{phaseLabel[phase] || phase}</StatusBadge>
                    {evidence ? (
                      <div className="mt-1 flex flex-wrap gap-1">
                        <StatusBadge tone={evidenceTone[evidence.dryRun || 'not-run']}>{msg('干跑')}</StatusBadge>
                        <StatusBadge tone={evidenceTone[evidence.policy || 'not-run']}>{msg('策略')}</StatusBadge>
                        <StatusBadge tone={evidenceTone[evidence.smokeTest || 'not-run']}>{msg('冒烟')}</StatusBadge>
                      </div>
                    ) : (
                      <div className="text-xs text-ink-weak">{msg('未提供验证证据')}</div>
                    )}
                  </div>
                )
              },
            },
            {
              title: msg('审批'),
              key: 'approvals',
              width: 80,
              render: (_, record) =>
                record.spec.changeSet?.sandboxUID
                  ? record.status?.approvalSnapshot?.finalApprovers?.join('、') || record.status?.requester
                  : `${record.status?.approvals?.length || 0} / ${record.status?.requiredApprovers ?? 2}`,
            },
            { title: msg('创建时间'), key: 'created', width: 150, render: (_, record) => formatDate(record.metadata.creationTimestamp) },
            {
              title: msg('操作'),
              key: 'actions',
              width: 240,
              render: (_, record) => (
                <Space size={0} wrap>
                  <Button size="small" type="link" data-test={`detail-${record.metadata.name}`} onClick={() => setDetail(record)}>
                    {msg('详情')}
                  </Button>
                  {record.status?.phase === 'Pending' ? (
                    <>
                      <Button
                        size="small"
                        type="link"
                        data-test={`approve-${record.metadata.name}`}
                        disabled={busy || record.canApprove === false}
                        title={record.canApprove === false ? msg('当前账号不可审批或已投票') : undefined}
                        loading={approve.isPending}
                        onClick={() => requestApproval(record)}
                      >
                        {msg('审批')}
                      </Button>
                      <Button
                        size="small"
                        type="link"
                        danger
                        data-test={`reject-${record.metadata.name}`}
                        disabled={busy || record.canApprove === false}
                        onClick={() => {
                          setRejectTarget(record)
                          setRejectReason('')
                        }}
                      >
                        {msg('驳回')}
                      </Button>
                      <Popconfirm
                        title={msg('取消变更单 {{0}}？', record.metadata.name)}
                        description={
                          <div>
                            {msg('取消后变更单进入 Cancelled，不能重新打开；它不会撤销任何已在外部通道执行的操作。')}
                            <ChangeRequestIdentity change={record} />
                          </div>
                        }
                        okText={msg('确认取消')}
                        cancelText={msg('返回')}
                        okButtonProps={{ danger: true, disabled: busy, loading: cancel.isPending }}
                        onConfirm={() => {
                          if (!busy) {
                            runExclusive(`cancel-${record.metadata.uid || record.metadata.name}`, (onSettled) =>
                              cancel.mutate({ change: record }, { onSettled }),
                            )
                          }
                        }}
                      >
                        <Button
                          size="small"
                          type="link"
                          danger
                          data-test={`cancel-${record.metadata.name}`}
                          disabled={busy}
                          loading={cancel.isPending}
                        >
                          {msg('取消')}
                        </Button>
                      </Popconfirm>
                    </>
                  ) : null}
                  {record.status?.phase === 'Accepted' ? (
                    <Popconfirm
                      title={msg('确认变更单 {{0}} 已在外部通道落地？', record.metadata.name)}
                      description={
                        <div>
                          {msg('此操作只把变更单记录为 Applied，不会应用资源或写入生产集群。')}
                          <ChangeRequestIdentity change={record} />
                        </div>
                      }
                      okText={msg('确认已落地')}
                      cancelText={msg('返回')}
                      okButtonProps={{ danger: true, disabled: busy, loading: land.isPending }}
                      onConfirm={() => {
                        if (!busy) {
                          runExclusive(`land-${record.metadata.uid || record.metadata.name}`, (onSettled) =>
                            land.mutate({ change: record }, { onSettled }),
                          )
                        }
                      }}
                    >
                      <Button
                        size="small"
                        type="primary"
                        danger
                        icon={<Rocket size={13} />}
                        data-test={`land-${record.metadata.name}`}
                        disabled={busy}
                        loading={land.isPending}
                      >
                        {msg('确认已落地')}
                      </Button>
                    </Popconfirm>
                  ) : null}
                </Space>
              ),
            },
          ]}
        />
      </Panel>
      <Modal
        title={msg('变更单 · {{0}}', detail?.metadata.name || '')}
        open={Boolean(detail)}
        onCancel={() => setDetail(null)}
        footer={
          detail?.status?.phase === 'Pending' ? (
            <Space>
              <Button icon={<XCircle size={13} />} onClick={() => setDetail(null)}>
                {msg('关闭')}
              </Button>
              <Button
                type="primary"
                data-test="approve-in-detail"
                disabled={busy || detail.canApprove === false}
                loading={approve.isPending}
                onClick={() => detail && requestApproval(detail)}
              >
                {msg('审批通过')}
              </Button>
            </Space>
          ) : (
            <Button onClick={() => setDetail(null)}>{msg('关闭')}</Button>
          )
        }
        width={640}
        data-test="change-detail-modal"
      >
        {detail ? <ChangeRequestDetail change={detail} /> : null}
      </Modal>
      <Modal
        title={msg('驳回变更单 {{0}}？', rejectTarget?.metadata.name || '')}
        open={Boolean(rejectTarget)}
        onOk={submitRejection}
        onCancel={() => {
          if (!reject.isPending) {
            setRejectTarget(null)
            setRejectReason('')
          }
        }}
        okText={msg('确认驳回')}
        cancelText={msg('返回')}
        confirmLoading={reject.isPending}
        okButtonProps={{ danger: true, disabled: busy || !rejectReason.trim() }}
        cancelButtonProps={{ disabled: reject.isPending }}
        mask={{ closable: !reject.isPending }}
        data-test="reject-change-modal"
      >
        {rejectTarget ? (
          <>
            <Typography.Paragraph>{msg('驳回后变更单进入 Rejected，不能重新打开。驳回理由为必填项。')}</Typography.Paragraph>
            <ChangeRequestIdentity change={rejectTarget} />
            <Typography.Text strong className="mt-3 block">
              {msg('驳回理由（必填）')}
            </Typography.Text>
            <Input.TextArea
              className="mt-2"
              rows={3}
              maxLength={500}
              value={rejectReason}
              disabled={reject.isPending}
              placeholder={msg('例如：证据已过期，请重新验证后再提交')}
              aria-label={msg('驳回理由')}
              data-test="reject-change-reason"
              onChange={(event) => setRejectReason(event.target.value)}
            />
          </>
        ) : null}
      </Modal>
    </div>
  )
}
