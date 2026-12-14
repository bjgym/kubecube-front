import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Descriptions, Modal, Popconfirm, Space, Table, Typography, message } from 'antd'
import { Rocket, RefreshCw, XCircle } from 'lucide-react'
import { useState } from 'react'
import type { AgentApi } from '@/api/agent'
import type { Tone } from '@/shell/components/feedback.tsx'
import { StatusBadge } from '@/shell/components/feedback.tsx'
import { Panel, PanelToolbar } from '@/shell/components/primitives.tsx'
import type { AgentChangeRequest, AgentReceipt } from '@/types/agent'
import { userFacingError } from '../../shared'
import { formatDate } from '@/utils/format'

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

/**
 * Evidence is a three-way answer, not a Kubernetes status: `not-run` means the
 * check never happened, which is neither a success nor a failure. It keeps its
 * own tone so the row does not imply a verdict nobody reached.
 */
const evidenceTone: Record<string, Tone> = { passed: 'success', failed: 'danger', 'not-run': 'neutral' }
const evidenceLabel: Record<string, string> = { passed: '通过', failed: '未通过', 'not-run': '未执行' }

function ChangeRequestDetail({ change }: { change: AgentChangeRequest }) {
  const evidence = change.spec.evidence
  const dryRun = evidence?.dryRun || 'not-run'
  const policy = evidence?.policy || 'not-run'
  const smokeTest = evidence?.smokeTest || 'not-run'
  return (
    <div data-test="change-detail">
      <Typography.Paragraph>{change.spec.summary || '（无摘要）'}</Typography.Paragraph>
      <Descriptions
        size="small"
        column={1}
        bordered
        items={[
          { key: 'digest', label: '变更摘要 (digest)', children: <Typography.Text code>{change.spec.changeSet.digest}</Typography.Text> },
          { key: 'sandbox', label: '沙箱', children: change.spec.changeSet.sandboxUID || change.spec.evidence?.sandboxUID || '—' },
          {
            key: 'dryrun',
            label: '干跑',
            children: <StatusBadge tone={evidenceTone[dryRun]}>{evidenceLabel[dryRun]}</StatusBadge>,
          },
          {
            key: 'policy',
            label: '策略校验',
            children: <StatusBadge tone={evidenceTone[policy]}>{evidenceLabel[policy]}</StatusBadge>,
          },
          {
            key: 'smoke',
            label: '冒烟测试',
            children: <StatusBadge tone={evidenceTone[smokeTest]}>{evidenceLabel[smokeTest]}</StatusBadge>,
          },
          {
            key: 'quota',
            label: '配额变化',
            children: evidence?.quota?.delta
              ? Object.entries(evidence.quota.delta)
                  .map(([key, value]) => `${key} +${value}`)
                  .join('，')
              : '—',
          },
          {
            key: 'approvers',
            label: '审批进度',
            children: `${change.status?.approvals?.length || 0} / ${change.status?.requiredApprovers || 2}（需双人在 prod 环境）`,
          },
          { key: 'requester', label: '发起会话', children: change.spec.sessionRef?.name || '—' },
        ]}
      />
      <Alert
        type="info"
        showIcon
        className="mt-3"
        title="审批回答 202，落地由控制器推进"
        description="审批通过只是记录一笔；第二人通过后变更单进入 Accepted，落地（land）把变更应用到生产。"
      />
    </div>
  )
}

/** 变更单：AI 在沙箱产出的变更，由人审批后落地到生产。 */
export function ChangeRequestsView({ api }: { api: AgentApi }) {
  const queryClient = useQueryClient()
  const [detail, setDetail] = useState<AgentChangeRequest | null>(null)

  const changes = useQuery({ queryKey: ['agent', 'changes'], queryFn: () => api.listChangeRequests() })

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ['agent', 'changes'] })

  const mutate = (action: 'approve' | 'land') => ({
    mutationFn: async (change: AgentChangeRequest) => {
      const ns = change.metadata.namespace || ''
      if (action === 'approve') return api.approveChangeRequest(ns, change.metadata.name)
      return api.landChangeRequest(ns, change.metadata.name)
    },
    onSuccess: (receipt: AgentReceipt) => {
      void message.success(`已受理：${receipt.phase || '已记录'}${receipt.nextAction === 'await' ? '（等待其他审批人）' : ''}`)
      invalidate()
      setDetail(null)
    },
    onError: (error: unknown) => void message.error(userFacingError(error)),
  })

  const approve = useMutation(mutate('approve'))
  const land = useMutation(mutate('land'))

  return (
    <div>
      {changes.isError ? (
        <Alert type="error" showIcon title="变更单列表加载失败" description={userFacingError(changes.error)} className="mb-3" />
      ) : null}
      <Panel>
        <PanelToolbar
          start={
            <Typography.Text type="secondary">
              沙箱里验证过的变更不会自动生效：两名审批人通过后才能落地生产，发起会话不计入审批人数。
            </Typography.Text>
          }
          end={
            <Button icon={<RefreshCw size={14} />} onClick={() => void changes.refetch()} loading={changes.isFetching}>
              刷新
            </Button>
          }
        />
        <Table<AgentChangeRequest>
          rowKey={(change) => change.metadata.uid || change.metadata.name}
          loading={changes.isLoading}
          dataSource={changes.data?.items}
          pagination={false}
          size="small"
          locale={{ emptyText: '暂无变更单' }}
          columns={[
            { title: '变更单', dataIndex: ['metadata', 'name'], width: 200 },
            { title: '摘要', key: 'summary', render: (_, record) => <span className="line-clamp-1">{record.spec.summary || '—'}</span> },
            {
              title: '阶段',
              key: 'phase',
              width: 110,
              render: (_, record) => {
                const phase = record.status?.phase || 'Pending'
                return <StatusBadge tone={phaseTone[phase]}>{phase}</StatusBadge>
              },
            },
            {
              title: '证据',
              key: 'evidence',
              render: (_, record) => {
                const evidence = record.spec.evidence
                if (!evidence) return <span className="text-ink-sub">—</span>
                return (
                  <Space size={4}>
                    <StatusBadge tone={evidenceTone[evidence.dryRun || 'not-run']}>干跑</StatusBadge>
                    <StatusBadge tone={evidenceTone[evidence.policy || 'not-run']}>策略</StatusBadge>
                    <StatusBadge tone={evidenceTone[evidence.smokeTest || 'not-run']}>冒烟</StatusBadge>
                  </Space>
                )
              },
            },
            {
              title: '审批',
              key: 'approvals',
              width: 100,
              render: (_, record) => `${record.status?.approvals?.length || 0} / ${record.status?.requiredApprovers || 2}`,
            },
            { title: '创建时间', key: 'created', width: 160, render: (_, record) => formatDate(record.metadata.creationTimestamp) },
            {
              title: '操作',
              key: 'actions',
              width: 230,
              render: (_, record) => (
                <Space>
                  <Button size="small" type="link" data-test={`detail-${record.metadata.name}`} onClick={() => setDetail(record)}>
                    详情
                  </Button>
                  {record.status?.phase === 'Pending' ? (
                    <Button size="small" type="link" data-test={`approve-${record.metadata.name}`} onClick={() => approve.mutate(record)}>
                      审批
                    </Button>
                  ) : null}
                  {record.status?.phase === 'Accepted' ? (
                    <Popconfirm
                      title={`落地变更单 ${record.metadata.name}？`}
                      description="落地会把变更真正应用到生产集群。"
                      okText="落地"
                      cancelText="取消"
                      onConfirm={() => land.mutate(record)}
                    >
                      <Button size="small" type="primary" danger icon={<Rocket size={13} />} data-test={`land-${record.metadata.name}`}>
                        落地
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
        title={`变更单 · ${detail?.metadata.name || ''}`}
        open={Boolean(detail)}
        onCancel={() => setDetail(null)}
        footer={
          detail?.status?.phase === 'Pending' ? (
            <Space>
              <Button icon={<XCircle size={13} />} onClick={() => setDetail(null)}>
                关闭
              </Button>
              <Button type="primary" data-test="approve-in-detail" onClick={() => detail && approve.mutate(detail)}>
                审批通过
              </Button>
            </Space>
          ) : (
            <Button onClick={() => setDetail(null)}>关闭</Button>
          )
        }
        width={640}
        data-test="change-detail-modal"
      >
        {detail ? <ChangeRequestDetail change={detail} /> : null}
      </Modal>
    </div>
  )
}
