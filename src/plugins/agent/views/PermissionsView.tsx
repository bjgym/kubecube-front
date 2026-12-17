import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Descriptions, Form, Input, Modal, Popconfirm, Select, Space, Table, Tag, Tooltip, Typography, message } from 'antd'
import { Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useState } from 'react'
import type { AgentApi } from '@/api/agent'
import type { Tone } from '@/shell/components/feedback.tsx'
import { StatusBadge, toneTagColor } from '@/shell/components/feedback.tsx'
import { Panel, PanelToolbar } from '@/shell/components/primitives.tsx'
import { agentReadTools, type AgentPermission, type AgentPermissionResolved } from '@/types/agent'
import { agentListsAllNamespaces, agentPermissionsQueryKey, listPermissionsForScope, type AgentScope } from '../scope'
import { userFacingError } from '../../shared'
import { formatDate } from '@/utils/format'
import { permissionCreateDenied } from '@/domain/agent-access'
import {
  denyConfirmation,
  parseKinds,
  parseMatchLabels,
  parseNamespaces,
  parseTools,
  permissionProblem,
  PERMISSION_EFFECTS,
  TTL_OPTIONS,
} from '@/domain/agent-session'
import { useAgentAccess } from '../use-access'

/**
 * An authorization's phase words and the tone each one reads in. `Revoked` and
 * `Expired` are both over, but only `Revoked` was a decision, so they keep
 * different tones.
 */
const phaseTone: Record<string, Tone> = { Active: 'success', Pending: 'warning', Expired: 'neutral', Revoked: 'danger' }
const phaseLabel: Record<string, string> = { Active: '生效中', Pending: '等待中', Expired: '已过期', Revoked: '已撤销' }
const sourceLabel: Record<string, string> = { Baseline: '组默认', Manual: '手动添加', Request: '申请生成' }

/**
 * The annotation a revocation of a group's baseline is recorded on.
 *
 * The baseline's phase is derived - it answers "does any session still need
 * this group" - so a person's revocation is kept beside it rather than in it.
 * The console reads the decision, because the phase alone cannot tell a
 * revocation somebody made from one the controller is about to recompute.
 */
const PAUSED_ANNOTATION = 'kubecube.io/agent-baseline-paused'

const isBaseline = (permission: AgentPermission) =>
  permission.spec.source === 'Baseline' || permission.metadata.labels?.['kubecube.io/agent-baseline'] === 'true'

const isPaused = (permission: AgentPermission) => permission.metadata.annotations?.[PAUSED_ANNOTATION] === 'true'

/**
 * 范围预览：审批人读的数量级与范围定义，不是决定本身。
 *
 * 三段分别回答三个问题，顺序也就是一个人问它们的顺序：
 * 这个范围**允许**什么（授权本身携带的事实）、它现在**够到**多少（实时读取）、
 * 具体是哪些（样例，可展开）。
 *
 * 前两段必须分开写：一条基线的「多少」是组成员快照，一条申请授权的「多少」
 * 是此刻匹配到的对象数，两者不是一个量，不能并排成一个数字。
 */
export function ResolvedPreview({ resolved }: { resolved: AgentPermissionResolved }) {
  const [expanded, setExpanded] = useState(false)
  const baseline = Boolean(resolved.members) || resolved.source === 'Baseline'

  const selector = (pairs?: Record<string, string>) =>
    pairs && Object.keys(pairs).length
      ? Object.keys(pairs)
          .map((key) => `${key}=${pairs[key]}`)
          .join('，')
      : ''

  return (
    <div data-test="resolved-preview">
      <Descriptions size="small" column={1} bordered className="!mb-3" data-test="resolved-permission">
        <Descriptions.Item label="命名空间">{String(resolved.namespaces)} 个</Descriptions.Item>
        <Descriptions.Item label="对象类型">{resolved.kinds?.length ? resolved.kinds.join('、') : '全部命名空间类型'}</Descriptions.Item>
        <Descriptions.Item label="可读工具">
          {resolved.tools?.length ? resolved.tools.join('、') : baseline ? '全部读工具' : '继承自申请'}
        </Descriptions.Item>
        {selector(resolved.matchLabels) ? <Descriptions.Item label="标签选择">{selector(resolved.matchLabels)}</Descriptions.Item> : null}
        {selector(resolved.matchAnnotations) ? (
          <Descriptions.Item label="注解选择">{selector(resolved.matchAnnotations)}</Descriptions.Item>
        ) : null}
        {resolved.ttl ? <Descriptions.Item label="有效期">{resolved.ttl}</Descriptions.Item> : null}
        {resolved.source ? (
          <Descriptions.Item label="来源">
            {sourceLabel[resolved.source] || resolved.source}
            {resolved.request ? ` · 申请 ${resolved.request}` : ''}
          </Descriptions.Item>
        ) : null}
      </Descriptions>

      <Typography.Paragraph className="!mb-1" data-test="resolved-reach">
        {baseline ? (
          <>
            组成员 <Typography.Text strong>{resolved.members}</Typography.Text> 个（手动添加及其自动纳入的下级对象）
            <Tooltip title="组默认授权不保存固定范围，它的可读集合就是组成员；这里的数字是成员快照，不是实时匹配数">
              <Tag className="ml-2">成员快照</Tag>
            </Tooltip>
          </>
        ) : (
          <>
            此刻匹配 <Typography.Text strong>{resolved.objects}</Typography.Text> 个对象
          </>
        )}
        {resolved.truncated ? (
          <Tag color="warning" className="ml-2">
            已扫描上限 {resolved.scanLimit || '—'}，实际更多
          </Tag>
        ) : null}
      </Typography.Paragraph>

      {resolved.byKind && Object.keys(resolved.byKind).length ? (
        <Typography.Paragraph type="secondary" className="!mb-1 text-xs" data-test="resolved-by-kind">
          按类型：
          {Object.keys(resolved.byKind)
            .map((kind) => `${kind} ${resolved.byKind?.[kind]}`)
            .join('、')}
        </Typography.Paragraph>
      ) : null}

      {resolved.absorbedBy ? (
        <Alert
          type="info"
          showIcon
          className="!mt-2 !mb-2"
          title={`已被 ${resolved.absorbedBy} 覆盖`}
          description="更宽的授权完整覆盖了这个范围，判定以覆盖方为准；这条授权仍然保留在列表里。"
        />
      ) : null}

      {resolved.sample?.length ? (
        <div data-test="resolved-sample">
          <Typography.Text type="secondary" className="text-xs">
            样例（{resolved.sample.length} 条）
          </Typography.Text>
          <Typography.Paragraph type="secondary" className="!mb-0 text-xs">
            {(expanded ? resolved.sample : resolved.sample.slice(0, 6)).join('、')}
            {resolved.sample.length > 6 ? (
              <Button type="link" size="small" className="!px-1" onClick={() => setExpanded((was) => !was)}>
                {expanded ? '收起' : `展开其余 ${resolved.sample.length - 6} 条`}
              </Button>
            ) : null}
          </Typography.Paragraph>
        </div>
      ) : null}
    </div>
  )
}

function CreatePermissionDialog({ api, scope, open, onClose }: { api: AgentApi; scope: AgentScope; open: boolean; onClose: () => void }) {
  const queryClient = useQueryClient()
  const [submitting, setSubmitting] = useState(false)
  const [attempted, setAttempted] = useState(false)
  const [name, setName] = useState('')
  const [namespaces, setNamespaces] = useState(scope.namespace)
  const [cluster, setCluster] = useState(scope.cluster)
  const [tools, setTools] = useState('get_resource, get_events')
  const [kinds, setKinds] = useState('')
  const [labels, setLabels] = useState('')
  const [group, setGroup] = useState<{ name: string; uid: string; cluster: string; namespace: string } | null>(null)
  // A Deny rule and a bounded authorisation were expressible in the API and not
  // in the dialog, so every grant this console made was an unlimited Allow.
  const [effect, setEffect] = useState<'Allow' | 'Deny'>('Allow')
  const [ttl, setTtl] = useState('')

  const groups = useQuery({
    queryKey: ['agent', 'groups', scope.namespace, 'for-permission'],
    queryFn: () => api.listResourceGroups(scope.namespace),
    enabled: open && Boolean(scope.namespace),
  })
  const createPermission = useAgentAccess({
    cluster,
    namespace: scope.namespace,
    verb: 'create',
    resource: 'agentpermissions',
    enabled: open,
  })
  const createDenied = createPermission.data === false
  const parsedNamespaces = parseNamespaces(namespaces)
  const parsedKinds = parseKinds(kinds)
  const parsedTools = parseTools(tools)
  const labelParse = parseMatchLabels(labels)
  const draftProblem = !group
    ? '授权必须绑定一个资源组：它会限定这批工具能读到哪里'
    : permissionProblem({
        name: name.trim(),
        namespaces: parsedNamespaces,
        kinds: parsedKinds,
        effect,
        ttl,
        tools: parsedTools,
      }) || labelParse.problem

  const submit = async () => {
    setAttempted(true)
    if (!scope.namespace) {
      void message.error('请先选择一个空间，授权创建在空间内')
      return
    }
    if (createDenied) {
      void message.error(permissionCreateDenied(scope.namespace))
      return
    }
    if (draftProblem || !group) {
      void message.error(draftProblem || '授权表单不完整')
      return
    }
    if (effect === 'Deny') {
      // A Deny rule is a deliberate, blanket-prone act; it is confirmed with
      // the scope it will actually block spelled out.
      const confirmed = await new Promise<boolean>((resolve) => {
        Modal.confirm({
          title: '创建拒绝规则',
          content: denyConfirmation({ namespaces: parsedNamespaces, kinds: parsedKinds }),
          okText: '确认创建',
          okButtonProps: { danger: true },
          cancelText: '取消',
          onOk: () => resolve(true),
          onCancel: () => resolve(false),
        })
      })
      if (!confirmed) return
    }
    setSubmitting(true)
    try {
      await api.createAgentPermission({
        namespace: scope.namespace,
        name: name.trim(),
        cluster,
        group,
        namespaces: parsedNamespaces,
        // An empty kind list means "every namespaced kind", so it is omitted
        // rather than sent as an empty string element.
        ...(parsedKinds.length ? { kinds: parsedKinds } : {}),
        matchLabels: labelParse.labels,
        tools: parsedTools as AgentPermission['spec']['tools'],
        effect,
        ...(ttl.trim() ? { ttl: ttl.trim() } : {}),
      })
      void message.success(`授权 ${name} 已创建，等待控制器生效`)
      setAttempted(false)
      void queryClient.invalidateQueries({ queryKey: ['agent', 'permissions'] })
      onClose()
    } catch (error) {
      void message.error(userFacingError(error))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      title="新建授权"
      open={open}
      onOk={submit}
      onCancel={onClose}
      okText="创建"
      cancelText="取消"
      confirmLoading={submitting}
      okButtonProps={{ disabled: createDenied }}
      destroyOnHidden
      data-test="create-permission-modal"
    >
      <Alert
        type="info"
        showIcon
        className="mb-3"
        title="手动追加一条额外授权"
        description={`资源组默认范围不需要在这里配置。只有 AI 需要读取组内成员之外的对象时，才手动追加授权；会话发起的权限申请经审批后也会生成一条授权。授权创建在 ${scope.namespace}，工具决定它能做什么，资源组与命名空间决定它能读到哪。`}
      />
      {createDenied ? (
        <Alert
          className="mb-3"
          type="warning"
          showIcon
          title="没有创建授权的权限"
          description={permissionCreateDenied(scope.namespace)}
          action={
            <Button size="small" loading={createPermission.isFetching} onClick={() => void createPermission.refetch()}>
              重新检查
            </Button>
          }
        />
      ) : null}
      {attempted && draftProblem ? <Alert className="mb-3" type="warning" showIcon title="请检查填写" description={draftProblem} /> : null}
      <Form layout="vertical">
        <Form.Item label="授权名称" required>
          <Input placeholder="如 perm-shop-readonly" value={name} onChange={(event) => setName(event.target.value)} />
        </Form.Item>
        <Form.Item label="绑定资源组" required extra="工具只能读它和所列命名空间里的对象；授权必须绑定一个资源组。">
          <Select
            value={group?.name}
            onChange={(groupName) => {
              const found = groups.data?.items.find((entry) => entry.metadata.name === groupName)
              if (found) {
                setGroup({
                  name: found.metadata.name,
                  uid: String(found.metadata.uid || found.status?.groupUID || ''),
                  cluster: found.spec.cluster,
                  namespace: found.metadata.namespace || scope.namespace,
                })
              }
            }}
            options={(groups.data?.items || []).map((entry) => ({
              value: entry.metadata.name,
              label: `${entry.metadata.name}（${entry.spec.displayName || entry.metadata.namespace}）`,
            }))}
            placeholder="选择资源组"
            data-test="permission-group"
          />
        </Form.Item>
        <Form.Item label="集群">
          <Select
            value={cluster}
            onChange={setCluster}
            options={scope.clusters}
            placeholder="集群"
            data-test="permission-cluster"
            popupMatchSelectWidth={false}
          />
        </Form.Item>
        <Form.Item label="命名空间" required extra="至少一个；逗号或空格分隔，默认填当前工作空间。">
          <Input placeholder="如 online-shop, shop-staging" value={namespaces} onChange={(event) => setNamespaces(event.target.value)} />
        </Form.Item>
        <Form.Item label="对象类型" extra="留空表示全部类型；可写 apps/v1/Deployment 或 Deployment，逗号或空格分隔。">
          <Input placeholder="如 apps/v1/Deployment, v1/ConfigMap" value={kinds} onChange={(event) => setKinds(event.target.value)} />
        </Form.Item>
        <Form.Item label="效果">
          <Select
            value={effect}
            options={PERMISSION_EFFECTS.map((entry) => ({ value: entry.value, label: `${entry.label}：${entry.hint}` }))}
            onChange={setEffect}
            data-test="permission-effect"
          />
        </Form.Item>
        <Form.Item label="有效期" extra="留空表示不限制。">
          <Select
            allowClear
            placeholder="不限制"
            value={ttl || undefined}
            options={TTL_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
            onChange={(value) => setTtl(value || '')}
            data-test="permission-ttl"
          />
        </Form.Item>
        <Form.Item label="标签选择" extra="每行或逗号分隔的 key=value；留空表示不按标签筛选。">
          <Input.TextArea rows={2} placeholder="如 app=shop-web" value={labels} onChange={(event) => setLabels(event.target.value)} />
        </Form.Item>
        <Form.Item label="可读工具" required extra={`可授权的六个工具：${agentReadTools.join('、')}。逗号或空格分隔。`}>
          <Input placeholder="如 get_resource, get_events" value={tools} onChange={(event) => setTools(event.target.value)} />
        </Form.Item>
      </Form>
    </Modal>
  )
}

/** 授权：三类判定与吸收关系在这里可见，附范围预览。 */
export function PermissionsView({ api, scope }: { api: AgentApi; scope: AgentScope }) {
  const queryClient = useQueryClient()
  const [createOpen, setCreateOpen] = useState(false)
  const [preview, setPreview] = useState<{ name: string; resolved?: AgentPermissionResolved; failure?: string } | null>(null)
  const listingAll = agentListsAllNamespaces(scope)

  const permissions = useQuery({
    queryKey: agentPermissionsQueryKey(scope),
    queryFn: () => listPermissionsForScope(api, scope),
    enabled: Boolean(scope.cluster),
  })

  const resolve = useMutation({
    mutationFn: (permission: AgentPermission) => api.resolveAgentPermission(permission.metadata.namespace || '', permission.metadata.name),
    onSuccess: (resolved, permission) => setPreview({ name: permission.metadata.name, resolved }),
    // A preview the platform refuses still opens the dialog: the reason travels
    // in it rather than flashing past as a toast, and an authorization nothing
    // can preview is exactly the case where a reader needs the explanation to
    // decide what to do with the row.
    onError: (error, permission) => setPreview({ name: permission.metadata.name, failure: userFacingError(error) }),
  })

  const revoke = useMutation({
    mutationFn: (permission: AgentPermission) => api.revokeAgentPermission(permission.metadata.namespace || '', permission.metadata.name),
    onSuccess: () => {
      void message.success('授权已撤销')
      void queryClient.invalidateQueries({ queryKey: ['agent', 'permissions'] })
    },
    onError: (error) => void message.error(userFacingError(error)),
  })

  const restore = useMutation({
    mutationFn: (permission: AgentPermission) => api.restoreAgentPermission(permission.metadata.namespace || '', permission.metadata.name),
    onSuccess: () => {
      void message.success('已恢复：只要组里还有会话，成员就重新可读')
      void queryClient.invalidateQueries({ queryKey: ['agent', 'permissions'] })
    },
    onError: (error) => void message.error(userFacingError(error)),
  })

  const remove = useMutation({
    mutationFn: (permission: AgentPermission) => api.deleteAgentPermission(permission.metadata.namespace || '', permission.metadata.name),
    onSuccess: () => {
      void message.success('授权记录已删除')
      void queryClient.invalidateQueries({ queryKey: ['agent', 'permissions'] })
    },
    onError: (error) => void message.error(userFacingError(error)),
  })

  return (
    <div>
      {permissions.isError ? (
        <Alert type="error" showIcon title="授权列表加载失败" description={userFacingError(permissions.error)} className="mb-3" />
      ) : null}
      <Alert
        className="mb-3"
        type="info"
        showIcon
        title="授权决定 AI 能读取哪些对象"
        description="每个会话默认能读所在资源组的成员（组默认）。AI 想读组外更多对象时会提交权限申请，审批通过后生成授权；也可以在这里手动追加授权、查看范围和暂停组默认授权。"
      />
      <Panel>
        <PanelToolbar
          start={
            <Typography.Text type="secondary">
              {listingAll
                ? '当前显示当前范围全部空间的授权；新建授权前请先在页面顶部选择一个空间。更宽的范围会覆盖同键更窄的授权，被覆盖的授权仍保留在列表里，并标注覆盖方。'
                : '更宽的范围会覆盖同键更窄的授权；被覆盖的授权仍保留在列表里，并标注覆盖方。'}
            </Typography.Text>
          }
          end={
            <>
              <Button icon={<RefreshCw size={14} />} onClick={() => void permissions.refetch()} loading={permissions.isFetching}>
                刷新
              </Button>
              <Button
                type="primary"
                icon={<Plus size={14} />}
                data-test="create-permission"
                disabled={!scope.namespace}
                title={!scope.namespace ? '请先选择一个空间' : undefined}
                onClick={() => setCreateOpen(true)}
              >
                新建授权
              </Button>
            </>
          }
        />
        <Table<AgentPermission>
          rowKey={(permission) => permission.metadata.uid || `${permission.metadata.namespace || ''}/${permission.metadata.name}`}
          loading={permissions.isLoading}
          dataSource={permissions.data?.items}
          pagination={false}
          size="small"
          locale={{ emptyText: '暂无授权' }}
          columns={[
            ...(listingAll
              ? [
                  {
                    title: '集群 / 命名空间',
                    key: 'location',
                    width: 210,
                    render: (_: unknown, record: AgentPermission) => (
                      <span>
                        <Typography.Text code>{record.spec.cluster}</Typography.Text>
                        <span className="text-ink-weak"> / {record.metadata.namespace}</span>
                      </span>
                    ),
                  },
                ]
              : []),
            {
              title: '授权',
              key: 'permission',
              width: 250,
              render: (_, record) => (
                <div>
                  <Typography.Text strong>{record.metadata.name}</Typography.Text>
                  <div className="mt-1 flex flex-wrap items-center gap-1">
                    <Tag>{sourceLabel[record.spec.source] || record.spec.source}</Tag>
                    {isPaused(record) ? (
                      <Tooltip title="有人暂停了这个组对 AI 的读取。组里仍有会话，所以控制器会把阶段算成 Active；这条暂停记录才是那个决定。">
                        <StatusBadge tone="danger">已暂停</StatusBadge>
                      </Tooltip>
                    ) : record.status?.phase ? (
                      <StatusBadge tone={phaseTone[record.status.phase]}>
                        {phaseLabel[record.status.phase] || record.status.phase}
                      </StatusBadge>
                    ) : (
                      // An authorization whose phase was never written is not Pending:
                      // nothing decided it, and the decision side reads an empty phase as
                      // "in force". Inventing Pending here told an operator a grant was
                      // waiting to take effect while agents were already using it.
                      <Tooltip title="这条授权的阶段从未被写入；判定侧按「生效」处理，是否过期取决于它的 TTL">
                        <StatusBadge tone="neutral">未记录</StatusBadge>
                      </Tooltip>
                    )}
                  </div>
                </div>
              ),
            },
            {
              title: '可读范围',
              key: 'scope',
              render: (_, record) => {
                if (isBaseline(record)) {
                  return (
                    <div className="min-w-[150px]">
                      <div>{record.spec.groupRef?.name ? `资源组 ${record.spec.groupRef.name} 的成员` : '资源组成员'}</div>
                      <div className="text-xs text-ink-weak">手动添加和自动纳入的对象</div>
                    </div>
                  )
                }
                const kinds = (record.spec.target?.kinds || []).length
                return (
                  <div className="min-w-[150px]">
                    <div>{(record.spec.namespaces || []).join('、') || '—'}</div>
                    <div className="text-xs text-ink-weak">
                      {kinds ? `${kinds} 类对象` : '全部对象类型'}
                      {(record.spec.tools || []).length ? ` · ${(record.spec.tools || []).length} 个工具` : ' · 全部读工具'}
                    </div>
                  </div>
                )
              },
            },
            {
              title: '覆盖关系',
              key: 'absorb',
              width: 160,
              render: (_, record) =>
                record.status?.absorbedBy ? (
                  <Tooltip title={`本授权的范围被 ${record.status.absorbedBy} 完全覆盖，判定以覆盖方为准`}>
                    <Tag color={toneTagColor('info')}>被 {record.status.absorbedBy} 覆盖</Tag>
                  </Tooltip>
                ) : record.status?.absorbedCount ? (
                  <Tag color={toneTagColor('info')}>覆盖 {record.status.absorbedCount} 条</Tag>
                ) : (
                  <span className="text-ink-sub">—</span>
                ),
            },
            { title: '创建时间', key: 'created', width: 160, render: (_, record) => formatDate(record.metadata.creationTimestamp) },
            {
              title: '操作',
              key: 'actions',
              width: 210,
              render: (_, record) => (
                <Space>
                  <Button size="small" type="link" data-test={`resolve-${record.metadata.name}`} onClick={() => resolve.mutate(record)}>
                    范围预览
                  </Button>
                  {/*
                    The baseline is a derived record, and its two actions are named
                    for what they do rather than for the field they end up in.
                    "Revoke" on a baseline was the whole problem: it answered 200
                    and a green message, and the controller recomputed the phase
                    back to Active on the next pass because the group still had a
                    session. Pausing is the decision, restoring takes it back, and
                    the row says which one is available.
                  */}
                  {isBaseline(record) ? (
                    isPaused(record) ? (
                      <Popconfirm
                        title={`恢复 ${record.metadata.name}？`}
                        description="恢复后，只要组里还有会话，这个组的成员重新对 AI 可读。"
                        okText="恢复"
                        cancelText="取消"
                        onConfirm={() => restore.mutate(record)}
                      >
                        <Button size="small" type="link" data-test={`restore-${record.metadata.name}`}>
                          恢复
                        </Button>
                      </Popconfirm>
                    ) : (
                      <Popconfirm
                        title={`暂停这个组的 AI 读取？`}
                        description="暂停后这个组的所有会话都失去组成员的可读范围，直到有人恢复。这一条是控制器生成的，撤销的是一条决定而不是一个状态。"
                        okText="暂停"
                        cancelText="取消"
                        onConfirm={() => revoke.mutate(record)}
                      >
                        <Button size="small" type="link" danger icon={<Trash2 size={13} />} data-test={`revoke-${record.metadata.name}`}>
                          暂停
                        </Button>
                      </Popconfirm>
                    )
                  ) : record.status?.phase !== 'Revoked' ? (
                    <Popconfirm
                      title={`撤销授权 ${record.metadata.name}？`}
                      description="撤销后依赖它的会话立即失去对应判定。"
                      okText="撤销"
                      cancelText="取消"
                      onConfirm={() => revoke.mutate(record)}
                    >
                      <Button size="small" type="link" danger icon={<Trash2 size={13} />} data-test={`revoke-${record.metadata.name}`}>
                        撤销
                      </Button>
                    </Popconfirm>
                  ) : null}
                  {/*
                    A retired record still sits in the table, and until now nothing in
                    the console could remove it: the API route and the client method
                    both existed with no caller. This is the way out for a row that is
                    no longer anybody's, including one whose session was recreated and
                    which therefore can never be previewed or used again.
                  */}
                  {record.status?.phase === 'Revoked' || record.status?.phase === 'Expired' ? (
                    <Popconfirm
                      title={`删除授权记录 ${record.metadata.name}？`}
                      description="删除只移除这条记录；已经撤销或过期的授权不参与任何判定。"
                      okText="删除"
                      cancelText="取消"
                      onConfirm={() => remove.mutate(record)}
                    >
                      <Button size="small" type="link" danger data-test={`delete-${record.metadata.name}`}>
                        删除
                      </Button>
                    </Popconfirm>
                  ) : null}
                </Space>
              ),
            },
          ]}
        />
      </Panel>
      {/* Remount the draft on every open or workspace transition. This resets
          group, cluster, namespaces, effect, tools and TTL together instead of
          letting a previous scope leak into the next submission. */}
      <CreatePermissionDialog
        key={`${createOpen}:${scope.cluster}:${scope.namespace}`}
        api={api}
        scope={scope}
        open={createOpen}
        onClose={() => setCreateOpen(false)}
      />
      <Modal
        title={`范围预览 · ${preview?.name || ''}`}
        open={Boolean(preview)}
        onOk={() => setPreview(null)}
        onCancel={() => setPreview(null)}
        footer={null}
        data-test="resolved-modal"
      >
        {preview?.failure ? (
          <Alert
            type="error"
            showIcon
            data-test="resolved-error"
            title="这条授权的范围无法预览"
            description={
              <>
                <Typography.Paragraph className="!mb-1">{preview.failure}</Typography.Paragraph>
                <Typography.Text type="secondary" className="text-xs">
                  一条写于已删除并重建的会话的授权，无法再按当时的会话身份计算范围，也无法被任何会话使用；撤销后删除即可。
                </Typography.Text>
              </>
            }
          />
        ) : preview?.resolved ? (
          <ResolvedPreview resolved={preview.resolved} />
        ) : null}
      </Modal>
    </div>
  )
}
