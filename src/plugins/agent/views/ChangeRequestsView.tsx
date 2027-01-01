import { FormalDiff } from './SandboxDrawer'
import { useApprovalDraft } from '@/domain/console-draft'
import { msg, useMessage } from '@/shell/i18n/messages'
import { agentRequestFromSearch } from '@/domain/agent-navigation'
import { matchRequest, queueDelay, sameRequest, type RequestTarget } from '@/domain/approval-search'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Descriptions, Input, Select, Modal, Popconfirm, Space, Tag, Typography, message } from 'antd'
import { Rocket, RefreshCw, XCircle } from 'lucide-react'
import { useRef, useState } from 'react'
import type { AgentApi } from '@/api/agent'
import type { Tone } from '@/shell/components/feedback.tsx'
import { StatusBadge, toneTagColor } from '@/shell/components/feedback.tsx'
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
            label: change.spec.changeSet.sandboxUID ? msg('终审人') : msg('审批进度'),
            children: change.spec.changeSet?.sandboxUID
              ? change.status?.approvalSnapshot?.finalApprovers?.join('、') || change.status?.requester
              : `${change.status?.approvals?.length || 0} / ${change.status?.requiredApprovers ?? 2}`,
          },
          ...(change.spec.changeSet.sandboxUID
            ? [
                { key: 'environment', label: msg('目标环境'), children: change.spec.environment || '—' },
                { key: 'owner', label: msg('申请人'), children: change.status?.requester || '—' },
                { key: 'decision', label: msg('批准人'), children: change.status?.approvals?.[0]?.user || '—' },
              ]
            : []),
          { key: 'requester', label: msg('发起会话'), children: change.spec.sessionRef?.name || '—' },
        ]}
      />
      {change.changes && <FormalDiff changes={change.changes} />}
      {change.spec.changeSet?.sandboxUID ? (
        <Alert
          className="mt-3"
          type="info"
          showIcon
          title={
            change.spec.evidence?.changeRef
              ? msg('任一终审人批准后，平台将按快照执行。')
              : msg('历史单据依赖原沙箱，原始内容不可用时需重新验证并提单。')
          }
          description={
            <>
              {change.spec.evidence?.checks?.map((c) => (
                <p key={c.name}>
                  {c.name} · {c.source} · {c.message}
                </p>
              ))}
              <p>{msg('验证仅覆盖沙箱内测试，不代表真实外部依赖或生产容量。')}</p>
              {change.status?.conditions?.map(({ reason, message }) => {
                const outcome: Record<string, string> = {
                  TargetApplied: msg('执行成功'),
                  TargetUnconfirmed: msg('执行未确认，请核实目标'),
                  NotAttempted: msg('未执行'),
                }
                return (
                  outcome[reason] && (
                    <p key={message}>
                      {message} · {outcome[reason]}
                    </p>
                  )
                )
              })}
              <p>{change.status?.message}</p>
            </>
          }
        />
      ) : (
        <Alert
          type="info"
          showIcon
          className="mt-3"
          title={msg('审批与执行分开记录')}
          description={
            change.spec.source === 'Helm'
              ? msg('达到审批要求后进入已批准状态。执行时平台将调用 Helm 发布流程。')
              : msg('此次审批只记录决定，不会应用资源。')
          }
        />
      )}
    </div>
  )
}

/** Sandbox changes run immediately after the final decision. */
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
  const sealed = useQuery({
    queryKey: ['agent', 'changes', 'snapshot', detail?.metadata.uid, detail?.metadata.name],
    queryFn: () => api.getChangeRequest(detail!.metadata.namespace || '', detail!.metadata.name),
    enabled: Boolean(detail?.spec.evidence?.changeRef && detail.spec.changeSet?.sandboxUID),
    retry: false,
    gcTime: 0,
  })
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
      const actionLabel = { approve: msg('审批'), land: msg('执行结果'), reject: msg('驳回'), cancel: msg('取消') }[action]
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
    onError: (error: unknown) => {
      invalidate()
      void message.error(userFacingError(error))
    },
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
    if (change.spec.evidence?.changeRef && change.spec.changeSet?.sandboxUID) {
      if (!change.changes?.length) setDetail(change)
      else if (!busy)
        runExclusive(`approve-${change.metadata.uid || change.metadata.name}`, (onSettled) => approve.mutate({ change }, { onSettled }))
      return
    }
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
      okText: change.spec.changeSet?.sandboxUID ? msg('批准并执行') : msg('确认审批'),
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
            {msg('沙箱变更单由终审人批准后自动执行。请核对正式目标、字段差异和验证结果。')}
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
                const outcome =
                  record.spec.changeSet?.sandboxUID &&
                  record.status?.conditions?.find((c) => ['PartialSuccess', 'ExecutionFailed'].includes(c.reason))
                return (
                  <div>
                    <StatusBadge tone={phaseTone[phase]}>
                      {phase === 'Accepted' && record.spec.changeSet?.sandboxUID ? msg('已批准') : phaseLabel[phase] || phase}
                    </StatusBadge>
                    {outcome && (
                      <Tag color={toneTagColor('danger')}>{outcome.reason === 'PartialSuccess' ? msg('部分成功') : msg('执行失败')}</Tag>
                    )}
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
                  {record.status?.phase === 'Accepted' && !record.spec.changeSet?.sandboxUID ? (
                    <Popconfirm
                      title={
                        record.spec.source === 'Helm'
                          ? msg('执行 Helm 变更单 {{0}}？', record.metadata.name)
                          : msg('确认变更单 {{0}} 已在外部通道落地？', record.metadata.name)
                      }
                      description={
                        <div>
                          {record.spec.source === 'Helm'
                            ? msg('平台会检查批准的发布计划并在目标集群执行。')
                            : msg('此操作只把变更单记录为 Applied，不会应用资源或写入生产集群。')}
                          <ChangeRequestIdentity change={record} />
                        </div>
                      }
                      okText={record.spec.source === 'Helm' ? msg('执行发布') : msg('确认已落地')}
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
                        {record.spec.source === 'Helm' ? msg('执行发布') : msg('确认已落地')}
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
                disabled={
                  busy ||
                  detail.canApprove === false ||
                  !!(detail.spec.evidence?.changeRef && detail.spec.changeSet?.sandboxUID && !sealed.data?.changes)
                }
                loading={approve.isPending}
                onClick={() => detail && requestApproval({ ...detail, changes: sealed.data?.changes })}
              >
                {detail?.spec.changeSet?.sandboxUID ? msg('批准并执行') : msg('审批通过')}
              </Button>
            </Space>
          ) : (
            <Button onClick={() => setDetail(null)}>{msg('关闭')}</Button>
          )
        }
        width={640}
        data-test="change-detail-modal"
      >
        {sealed.error && <Alert type="error" title={userFacingError(sealed.error)} />}
        {detail ? <ChangeRequestDetail change={{ ...detail, changes: sealed.data?.changes }} /> : null}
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
