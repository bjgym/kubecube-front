import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Descriptions, Modal, Segmented, Space, Table, Tag, Typography, message } from 'antd'
import { CheckCircle2, RefreshCw, XCircle } from 'lucide-react'
import { useState } from 'react'
import type { AgentApi } from '@/api/agent'
import type { AgentPermissionRequest } from '@/types/agent'
import { ApiError } from '@/api/http'
import { userFacingError } from '../../shared'
import { formatDate } from '@/utils/format'
import { ResolvedPreview } from './PermissionsView'

const phaseColor: Record<string, string> = { Pending: 'gold', Approved: 'green', Rejected: 'red', Expired: 'default', Cancelled: 'default' }

type Kind = 'permission' | 'change'
type PhaseFilter = '' | 'Pending' | 'Approved' | 'Rejected'

function RequestDetail({ request }: { request: AgentPermissionRequest }) {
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
            children: `${request.status?.approvals?.length || 0} / ${request.status?.requiredApprovers || 1}`,
          },
        ]}
      />
      {request.resolved ? (
        <>
          <Typography.Title level={5} className="mt-4 !mb-2">
            范围预览
          </Typography.Title>
          <ResolvedPreview resolved={request.resolved} />
        </>
      ) : null}
      <Alert
        type="info"
        showIcon
        className="mt-3"
        title="审批回答 202"
        description="同意或驳回只是写入台账；所需的第二位审批人（prod 双人）通过后，控制器才把申请推进到 Approved 并签发授权。"
      />
    </div>
  )
}

/** 请求中心：权限申请与变更单的统一审批入口。 */
export function RequestsView({ api }: { api: AgentApi }) {
  const queryClient = useQueryClient()
  const [kind, setKind] = useState<Kind>('permission')
  const [phase, setPhase] = useState<PhaseFilter>('')
  const [detail, setDetail] = useState<AgentPermissionRequest | null>(null)

  const requests = useQuery({
    queryKey: ['agent', 'permission-requests', phase],
    queryFn: () => api.listPermissionRequests(phase ? { phase } : {}),
  })

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ['agent', 'permission-requests'] })

  const approve = useMutation({
    mutationFn: (request: AgentPermissionRequest) => api.approvePermissionRequest(request.metadata.namespace || '', request.metadata.name),
    onSuccess: (receipt) => {
      void message.success(`已受理：${receipt.phase || '已记录'}${receipt.nextAction === 'await' ? '（等待其他审批人）' : ''}`)
      invalidate()
      setDetail(null)
    },
    onError: (error) => void message.error(userFacingError(error)),
  })

  const reject = useMutation({
    mutationFn: (request: AgentPermissionRequest) =>
      api.rejectPermissionRequest(request.metadata.namespace || '', request.metadata.name, '控制台驳回'),
    onSuccess: () => {
      void message.success('已驳回')
      invalidate()
      setDetail(null)
    },
    onError: (error) => void message.error(userFacingError(error)),
  })

  return (
    <div>
      <Space className="mb-3 w-full justify-between">
        <Space>
          <Segmented
            value={kind}
            onChange={(value) => setKind(value as Kind)}
            options={[
              { value: 'permission', label: '权限申请' },
              { value: 'change', label: '变更单' },
            ]}
          />
          <Segmented
            value={phase}
            onChange={(value) => setPhase(value as PhaseFilter)}
            options={[
              { value: '', label: '全部阶段' },
              { value: 'Pending', label: '待审批' },
              { value: 'Approved', label: '已通过' },
              { value: 'Rejected', label: '已驳回' },
            ]}
          />
        </Space>
        <Button icon={<RefreshCw size={14} />} onClick={() => void requests.refetch()} loading={requests.isFetching}>
          刷新
        </Button>
      </Space>
      {requests.isError ? (
        // A 403 here is the authorization model working, not a failure: the
        // review item is granted at tenant and project level only, so a
        // platform-only administrator legitimately cannot read a tenant's
        // approval queue. Say that instead of repeating the server's raw
        // "forbidden" text.
        requests.error instanceof ApiError && requests.error.status === 403 ? (
          <Alert
            type="info"
            showIcon
            title="当前身份无权审批该租户的申请"
            description="权限申请的审批落在租户或项目级：请切换到对应租户的工作空间，或以该租户的管理员身份登录后再查看。"
            className="mb-3"
          />
        ) : (
          <Alert type="error" showIcon title="申请列表加载失败" description={userFacingError(requests.error)} className="mb-3" />
        )
      ) : null}
      {kind === 'change' ? (
        <Alert
          type="info"
          showIcon
          className="mb-3"
          title="变更单审批在「变更单」页签完成"
          description="变更单的审批进度与证据绑定在对象上，请切换到变更单页签查看详情与审批。"
        />
      ) : null}
      <Table<AgentPermissionRequest>
        rowKey={(request) => request.metadata.uid || request.metadata.name}
        loading={requests.isLoading}
        dataSource={requests.data?.items}
        pagination={false}
        size="small"
        locale={{ emptyText: '暂无申请' }}
        columns={[
          { title: '申请', dataIndex: ['metadata', 'name'], width: 220 },
          { title: '发起会话', key: 'session', width: 200, render: (_, record) => record.spec.sessionRef?.name || '—' },
          { title: '申请原因', key: 'reason', ellipsis: true, render: (_, record) => record.spec.reason || '—' },
          {
            title: '阶段',
            key: 'phase',
            width: 110,
            render: (_, record) => <Tag color={phaseColor[record.status?.phase || 'Pending']}>{record.status?.phase || 'Pending'}</Tag>,
          },
          {
            title: '审批进度',
            key: 'approvals',
            width: 100,
            render: (_, record) => `${record.status?.approvals?.length || 0} / ${record.status?.requiredApprovers || 1}`,
          },
          {
            title: '范围对象数',
            key: 'objects',
            width: 110,
            render: (_, record) => record.resolved?.objects ?? '—',
          },
          { title: '创建时间', key: 'created', width: 160, render: (_, record) => formatDate(record.metadata.creationTimestamp) },
          {
            title: '操作',
            key: 'actions',
            width: 170,
            render: (_, record) => (
              <Space>
                <Button
                  size="small"
                  type="link"
                  data-test={`open-permission-request-${record.metadata.name}`}
                  onClick={() => setDetail(record)}
                >
                  详情
                </Button>
                {record.status?.phase === 'Pending' ? (
                  <>
                    <Button
                      size="small"
                      type="link"
                      icon={<CheckCircle2 size={13} />}
                      data-test={`approve-request-${record.metadata.name}`}
                      onClick={() => approve.mutate(record)}
                    >
                      同意
                    </Button>
                    <Button size="small" type="link" danger icon={<XCircle size={13} />} onClick={() => reject.mutate(record)}>
                      驳回
                    </Button>
                  </>
                ) : null}
              </Space>
            ),
          },
        ]}
      />
      <Modal
        title={`权限申请 · ${detail?.metadata.name || ''}`}
        open={Boolean(detail)}
        onCancel={() => setDetail(null)}
        width={640}
        footer={
          detail?.status?.phase === 'Pending' ? (
            <Space>
              <Button danger onClick={() => detail && reject.mutate(detail)}>
                驳回
              </Button>
              <Button type="primary" data-test="approve-in-detail" onClick={() => detail && approve.mutate(detail)}>
                同意
              </Button>
            </Space>
          ) : (
            <Button onClick={() => setDetail(null)}>关闭</Button>
          )
        }
        data-test="permission-request-modal"
      >
        {detail ? <RequestDetail request={detail} /> : null}
      </Modal>
    </div>
  )
}
