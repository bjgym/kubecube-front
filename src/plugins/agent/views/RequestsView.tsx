import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Descriptions, Modal, Segmented, Space, Table, Tag, Typography, message } from 'antd'
import { CheckCircle2, Eye, RefreshCw, ShieldCheck, XCircle } from 'lucide-react'
import { useState } from 'react'
import type { AgentApi } from '@/api/agent'
import type { AgentPermissionRequest, AgentPermissionRequestView, AgentPermissionResolved } from '@/types/agent'
import { ApiError } from '@/api/http'
import type { Tone } from '@/shell/components/feedback.tsx'
import { StatusBadge, toneTagColor } from '@/shell/components/feedback.tsx'
import { Panel, PanelToolbar, Section } from '@/shell/components/primitives.tsx'
import { userFacingError } from '../../shared'
import { formatDate } from '@/utils/format'
import { ResolvedPreview } from './PermissionsView'

/** The request phases and the tone each one reads in. */
const phaseTone: Record<string, Tone> = {
  Pending: 'warning',
  Approved: 'success',
  Rejected: 'danger',
  Expired: 'neutral',
  Cancelled: 'neutral',
}

type Kind = 'permission' | 'change'
type PhaseFilter = '' | 'Pending' | 'Approved' | 'Rejected'

function RequestDetail({ view, resolved }: { view: AgentPermissionRequestView; resolved?: AgentPermissionResolved }) {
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
            children: `${request.status?.approvals?.length || 0} / ${request.status?.requiredApprovers || 1}`,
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
      {resolved ? (
        <Section title="范围预览" className="mt-4">
          <ResolvedPreview resolved={resolved} />
        </Section>
      ) : null}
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

/** 请求中心：权限申请与变更单的统一审批入口。 */
export function RequestsView({ api }: { api: AgentApi }) {
  const queryClient = useQueryClient()
  const [kind, setKind] = useState<Kind>('permission')
  const [phase, setPhase] = useState<PhaseFilter>('')
  const [detail, setDetail] = useState<AgentPermissionRequestView | null>(null)

  const requests = useQuery({
    queryKey: ['agent', 'permission-requests', phase],
    queryFn: () => api.listPermissionRequests(phase ? { phase } : {}),
  })

  // The preview is a second read rather than part of the row: it counts live
  // objects, which is the expensive question and not one the list should ask
  // for every request on the page.
  const preview = useQuery({
    queryKey: ['agent', 'permission-request-preview', detail?.request.metadata.namespace, detail?.request.metadata.name],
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

  const rows = requests.data?.items || []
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
      {kind === 'change' ? (
        <Alert
          type="info"
          showIcon
          className="mb-3"
          title="变更单审批在「变更单」页签完成"
          description="变更单的审批进度与证据绑定在对象上，请切换到变更单页签查看详情与审批。"
        />
      ) : null}
      <Panel>
        <PanelToolbar
          start={
            <>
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
            </>
          }
          end={
            <Button icon={<RefreshCw size={14} />} onClick={() => void requests.refetch()} loading={requests.isFetching}>
              刷新
            </Button>
          }
        />
        <Table<AgentPermissionRequestView>
          rowKey={(view) => view.request.metadata.uid || view.request.metadata.name}
          loading={requests.isLoading}
          dataSource={rows}
          pagination={false}
          size="small"
          locale={{ emptyText: '暂无与当前身份相关的申请' }}
          columns={[
            { title: '申请', key: 'name', width: 220, render: (_, view) => view.request.metadata.name },
            {
              title: '发起会话',
              key: 'session',
              width: 200,
              render: (_, view) => view.request.spec.sessionRef?.name || '—',
            },
            { title: '申请原因', key: 'reason', ellipsis: true, render: (_, view) => view.request.spec.reason || '—' },
            {
              title: '所属租户',
              key: 'tenant',
              width: 130,
              render: (_, view) => (view.tenant ? <Typography.Text code>{view.tenant}</Typography.Text> : '—'),
            },
            {
              title: '阶段',
              key: 'phase',
              width: 110,
              render: (_, view) => {
                const status = view.request.status?.phase || 'Pending'
                return <StatusBadge tone={phaseTone[status]}>{status}</StatusBadge>
              },
            },
            {
              title: '审批进度',
              key: 'approvals',
              width: 100,
              render: (_, view) => `${view.request.status?.approvals?.length || 0} / ${view.request.status?.requiredApprovers || 1}`,
            },
            {
              title: '我的权限',
              key: 'access',
              width: 110,
              render: (_, view) => <AccessTag view={view} />,
            },
            { title: '创建时间', key: 'created', width: 160, render: (_, view) => formatDate(view.request.metadata.creationTimestamp) },
            {
              title: '操作',
              key: 'actions',
              width: 190,
              render: (_, view) => (
                <Space>
                  <Button
                    size="small"
                    type="link"
                    data-test={`open-permission-request-${view.request.metadata.name}`}
                    onClick={() => setDetail(view)}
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
                        onClick={() => approve.mutate(view.request)}
                      >
                        同意
                      </Button>
                      <Button
                        size="small"
                        type="link"
                        danger
                        icon={<XCircle size={13} />}
                        data-test={`reject-request-${view.request.metadata.name}`}
                        onClick={() => reject.mutate(view.request)}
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
        title={`权限申请 · ${detail?.request.metadata.name || ''}`}
        open={Boolean(detail)}
        onCancel={() => setDetail(null)}
        width={640}
        footer={
          detail?.decidable && detail.request.status?.phase === 'Pending' ? (
            <Space>
              <Button danger onClick={() => detail && reject.mutate(detail.request)}>
                驳回
              </Button>
              <Button type="primary" data-test="approve-in-detail" onClick={() => detail && approve.mutate(detail.request)}>
                同意
              </Button>
            </Space>
          ) : (
            <Button onClick={() => setDetail(null)}>关闭</Button>
          )
        }
        data-test="permission-request-modal"
      >
        {detail ? <RequestDetail view={detail} resolved={preview.data} /> : null}
      </Modal>
    </div>
  )
}
