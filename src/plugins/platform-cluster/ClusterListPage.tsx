import { msg, useMessage } from '@/shell/i18n/messages'
import { kubeTarget } from '@/domain/cluster-safety'
import type { Context } from '@deepseek-ai/cordis'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Alert,
  Button,
  Descriptions,
  Form,
  Input,
  Modal,
  Radio,
  Select,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography,
  Upload as AntdUpload,
  message,
} from 'antd'
import type { TableColumnsType } from 'antd'
import { CircleHelp, Copy, Globe, Network, Pencil, Plus, RefreshCw, Search, Server, ShieldCheck, Upload as UploadIcon } from 'lucide-react'
import { useState } from 'react'
import { clusterApi, clusterInstallApi } from '@/api/cluster'
import { resourceApi } from '@/api/resource'
import { PageHeader } from '@/shell/components/PageHeader'
import { ErrorState, StatusBadge, toneTagColor } from '@/shell/components/feedback.tsx'
import { CodeBlock, FieldGrid, Panel, PanelToolbar } from '@/shell/components/primitives.tsx'
import { useCompactLayout } from '@/shell/use-media-query'
import { useFeatureState } from '@/shell/feature-service'
import type { ClusterInfo, OnboardCommand } from '@/types/api'
import { CLUSTER_RESTRICTED_HINT, CLUSTER_RESTRICTED_LABEL, clusterIsRestricted } from '@/domain/cluster-grain'
import { record, userFacingError } from '../shared'
import { clusterDefinition } from './definitions'
import {
  CLUSTER_NODE_COUNT_HINT,
  CLUSTER_SPACE_COUNT_HINT,
  clusterActions,
  clusterCredentialKind,
  clusterNodeCountLabel,
  clusterOnboardMode,
  clusterSpaceCountLabel,
  clusterStatusLabel,
  clusterStatusTone,
  credentialLabel,
  onboardPathHint,
  onboardPathLabel,
  type OnboardPath,
} from './onboard-mode'

interface PushForm {
  clusterDisplayName: string
  clusterName: string
  description?: string
  networkType: string
  kubeConfig: string
}

interface NamespaceOnboardForm {
  clusterName: string
  clusterDisplayName?: string
  description?: string
  managedNamespace: string
  kubeConfig: string
}

interface EditForm {
  clusterDisplayName?: string
  description?: string
  networkType: string
}

function clusterTitle(cluster: ClusterInfo): string {
  return cluster.clusterDisplayName || cluster.annotations?.['cluster.kubecube.io/cn-name'] || cluster.clusterName
}

function networkType(cluster: ClusterInfo): string {
  return String(record(cluster).networkType || record(record(cluster.spec).network).type || '—')
}

function roleLabel(cluster: ClusterInfo): string {
  if (!cluster.isMemberCluster) return msg('管控集群')
  // The grain is part of the role a reader needs: a namespace-grain member is
  // a different thing from a managed cluster, and the tag is where the list
  // says so.
  return cluster.accessScope === 'namespace' ? msg('业务集群（命名空间级）') : msg('业务集群')
}

export function encodeBase64(value: string): string {
  const bytes = new TextEncoder().encode(value)
  let binary = ''
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte)
  })
  return btoa(binary)
}

/**
 * `hasPendingOnboarding` answers whether any row is still being wired up.
 *
 * `processing` is the state the platform reports between a cluster registering
 * and its warden answering, and it is the only one worth polling for: `normal`
 * is done and `abnormal` needs a person, so neither is going to change because
 * the page waited.
 */
function hasPendingOnboarding(clusters: { items?: ClusterInfo[] } | ClusterInfo[] | undefined): boolean {
  if (!clusters) return false
  const items = Array.isArray(clusters) ? clusters : (clusters.items ?? [])
  return items.some((cluster) => cluster.state === 'processing')
}

export function ClusterListPage({ ctx }: { ctx: Context }) {
  const msg = useMessage()

  const compact = useCompactLayout(876)
  const dense = useCompactLayout(1040)
  const queryClient = useQueryClient()
  const features = useFeatureState()
  const [keyword, setKeyword] = useState('')
  const [onboardOpen, setOnboardOpen] = useState(false)
  const [path, setPath] = useState<OnboardPath>('push')
  const [editing, setEditing] = useState<ClusterInfo>()
  const [removing, setRemoving] = useState<ClusterInfo>()
  const [registerName, setRegisterName] = useState('')
  const [pushForm] = Form.useForm<PushForm>()
  const [editForm] = Form.useForm<EditForm>()
  const [namespaceForm] = Form.useForm<NamespaceOnboardForm>()

  const query = useQuery({
    queryKey: ['platform-clusters'],
    queryFn: () => clusterApi.list(),
    placeholderData: keepPreviousData,
    /**
     * A cluster that has just been added is listed before it is reachable, so the
     * list refreshes itself while any row is still on its way in.
     *
     * Without this the console is the last place to find out: the operator runs
     * the command, the command succeeds, and the page they are looking at says
     * "接入中" until they think to refresh — which reads as a command that did
     * nothing. The polling stops by itself once nothing is pending, so an idle
     * console asks for nothing.
     */
    refetchInterval: (q) => (hasPendingOnboarding(q.state.data) ? 5_000 : false),
  })
  /**
   * The platform's own answer about which paths it offers.
   *
   * The feature map carries the same switch, but it is one of several facts the
   * console reads from a ConfigMap, and a deployment whose chart predates the key
   * would otherwise silently offer the path the backend refuses. The endpoint is
   * the authority; the feature map is the fast path.
   */
  const capabilities = useQuery({ queryKey: ['cluster-onboard-capabilities'], queryFn: () => clusterApi.capabilities() })
  const pushAvailable = capabilities.data?.pushAvailable ?? features.clusterOnboardMode !== 'register'
  const defaultPath: OnboardPath =
    features.clusterOnboardMode === 'register' || capabilities.data?.defaultMode === 'register' || !pushAvailable ? 'register' : 'push'

  const openOnboard = () => {
    setPath(defaultPath)
    setRegisterName('')
    pushForm.resetFields()
    namespaceForm.resetFields()
    namespaceMutation.reset()
    setOnboardOpen(true)
  }

  const addMutation = useMutation({
    mutationFn: (values: PushForm) =>
      clusterApi.add({
        clusterDisplayName: values.clusterDisplayName?.trim() || undefined,
        clusterName: values.clusterName.trim(),
        description: values.description || '',
        networkType: values.networkType,
        kubeConfig: encodeBase64(values.kubeConfig),
      }),
    onSuccess: async () => {
      void message.success(msg('接入请求已提交，集群会先出现在列表中并处于“接入中”，平台随后开始安装成员侧组件。'))
      setOnboardOpen(false)
      pushForm.resetFields()
      await queryClient.invalidateQueries({ queryKey: ['platform-clusters'] })
    },
  })

  // A manual retry re-runs the takeover with the same record. The controller
  // retries unreachable clusters by itself; this covers the states outside
  // that loop — a deploy that failed on an authorization answer.
  const retryMutation = useMutation({
    mutationFn: (name: string) => clusterApi.retry(name),
    onSuccess: async () => {
      void message.success(msg('已发起重试，平台将重新执行接入流程；状态会在几秒内刷新。'))
      await queryClient.invalidateQueries({ queryKey: ['platform-clusters'] })
    },
  })

  // Namespace-grain onboarding: the backend dry-runs the install set with the
  // submitted credential before accepting, so a failure here names the missing
  // verbs instead of the controller's silent Forbidden loop.
  const namespaceMutation = useMutation({
    mutationFn: (values: NamespaceOnboardForm) =>
      clusterApi.addNamespaceGrain({
        clusterName: values.clusterName.trim(),
        clusterDisplayName: values.clusterDisplayName?.trim() || undefined,
        description: values.description || '',
        managedNamespace: values.managedNamespace.trim(),
        kubeConfig: encodeBase64(values.kubeConfig),
      }),
    onSuccess: async (_, values) => {
      void message.success(
        msg(
          '集群 {{0}} 的目标空间 {{1}} 已通过凭据预检。请在集群列表核对部署进度与验证层级。',
          values.clusterName.trim(),
          values.managedNamespace.trim(),
        ),
        8,
      )
      setOnboardOpen(false)
      namespaceForm.resetFields()
      await queryClient.invalidateQueries({ queryKey: ['platform-clusters'] })
    },
  })

  const editMutation = useMutation({
    mutationFn: async ({ cluster, values }: { cluster: ClusterInfo; values: EditForm }) => {
      const annotations = { ...(cluster.annotations || {}) }
      // Clearing the name falls back to the identifier, which is what the list
      // shows when the annotation is absent; an empty annotation would show as
      // an empty name instead.
      if (values.clusterDisplayName?.trim()) annotations['cluster.kubecube.io/cn-name'] = values.clusterDisplayName.trim()
      else delete annotations['cluster.kubecube.io/cn-name']

      await resourceApi.patch(
        clusterDefinition,
        { cluster: cluster.clusterName, name: cluster.clusterName },
        { metadata: { annotations }, spec: { description: values.description || '', networkType: values.networkType } },
        'merge',
      )
    },
    onSuccess: async () => {
      void message.success(msg('集群信息已更新'))
      setEditing(undefined)
      editForm.resetFields()
      await queryClient.invalidateQueries({ queryKey: ['platform-clusters'] })
      await queryClient.invalidateQueries({ queryKey: ['cluster-summary'] })
    },
  })

  const clusters = (query.data?.items || []).filter((cluster) =>
    `${cluster.clusterName} ${clusterTitle(cluster)} ${cluster.clusterDescription || ''}`
      .toLowerCase()
      .includes(keyword.trim().toLowerCase()),
  )

  const name = (cluster: ClusterInfo) => {
    const title = clusterTitle(cluster)
    return (
      <Button
        type="link"
        className="!h-auto max-w-full !justify-start !whitespace-normal !p-0"
        onClick={() => void ctx.router.navigate(`/platform/cluster/${encodeURIComponent(cluster.clusterName)}/info${ctx.router.search}`)}
      >
        <span className="min-w-0 text-left [overflow-wrap:anywhere]">
          <strong className="block">{title}</strong>
          {title !== cluster.clusterName && <Typography.Text type="secondary">{cluster.clusterName}</Typography.Text>}
        </span>
      </Button>
    )
  }
  const status = (cluster: ClusterInfo) => (
    <Space size={4} wrap>
      <Tooltip title={cluster.statusReason || undefined}>
        <span>
          <StatusBadge status={clusterStatusTone(cluster)}>{clusterStatusLabel(cluster)}</StatusBadge>
        </span>
      </Tooltip>
      {clusterIsRestricted(cluster) ? (
        <Tooltip title={msg(CLUSTER_RESTRICTED_HINT)}>
          <Tag color="warning">{msg(CLUSTER_RESTRICTED_LABEL)}</Tag>
        </Tooltip>
      ) : null}
    </Space>
  )
  const role = (cluster: ClusterInfo) => <Tag className="max-w-full !whitespace-normal">{roleLabel(cluster)}</Tag>
  const onboard = (cluster: ClusterInfo) => {
    const mode = clusterOnboardMode(cluster)
    const label = onboardPathLabel(mode)
    return mode ? (
      <Tooltip title={msg('平台持有凭据：{{0}}', credentialLabel(clusterCredentialKind(cluster)))}>
        <Tag color={toneTagColor(mode === 'register' ? 'success' : 'info')}>{label}</Tag>
      </Tooltip>
    ) : (
      <Tooltip title={msg('这条记录写入时平台还没有记录接入方式，无法判断平台持有什么凭据。')}>
        <Tag>{label}</Tag>
      </Tooltip>
    )
  }
  const actions = (cluster: ClusterInfo) => {
    const available = clusterActions(cluster)
    const editReason = !available.canEdit
      ? cluster.status === 'deleting'
        ? msg('集群正在移除，暂时不能编辑')
        : msg('集群接入处理中，暂时不能编辑')
      : ''
    const removeReason = !available.canRemove
      ? !cluster.isMemberCluster
        ? msg('管控集群不能移除')
        : cluster.status === 'deleting'
          ? msg('移除正在进行')
          : msg('集群接入处理中，暂时不能移除')
      : ''
    return (
      <Space size={0} wrap>
        <Tooltip title={editReason || undefined}>
          <span>
            <Button
              type="link"
              size="small"
              icon={<Pencil size={13} />}
              disabled={!available.canEdit}
              onClick={() => {
                setEditing(cluster)
                editForm.setFieldsValue({
                  clusterDisplayName: clusterTitle(cluster),
                  description: cluster.clusterDescription || '',
                  networkType: String(record(cluster).networkType || 'cilium'),
                })
              }}
            >
              {msg('编辑')}
            </Button>
          </span>
        </Tooltip>
        {available.canRetry ? (
          <Button
            type="link"
            size="small"
            loading={retryMutation.isPending && retryMutation.variables === cluster.clusterName}
            disabled={retryMutation.isPending}
            title={cluster.statusReason || msg('上次接入失败，请核对集群状态与凭据')}
            onClick={() => retryMutation.mutate(cluster.clusterName)}
          >
            {msg('重试接入')}
          </Button>
        ) : null}
        <Tooltip title={removeReason || undefined}>
          <span>
            <Button type="link" size="small" danger disabled={!available.canRemove} onClick={() => setRemoving(cluster)}>
              {msg('移除')}
            </Button>
          </span>
        </Tooltip>
      </Space>
    )
  }
  const nodes = (cluster: ClusterInfo) => (
    <Tooltip title={msg(CLUSTER_NODE_COUNT_HINT)}>
      <span>{clusterNodeCountLabel(cluster)}</span>
    </Tooltip>
  )
  const spaces = (cluster: ClusterInfo) => (
    <Tooltip title={msg(CLUSTER_SPACE_COUNT_HINT)}>
      <span>{clusterSpaceCountLabel(cluster)}</span>
    </Tooltip>
  )

  const columns: TableColumnsType<ClusterInfo> = compact
    ? [
        {
          title: msg('集群名称'),
          key: 'name',
          render: (_, cluster) => (
            <div className="grid grid-cols-1 gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                {name(cluster)}
                {status(cluster)}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {role(cluster)}
                {onboard(cluster)}
                <span className="text-xs text-ink-weak">
                  {msg('网络 ·')} {networkType(cluster)}
                </span>
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-weak">
                <span>
                  {msg('节点（正常/总数）')} {nodes(cluster)}
                </span>
                <span>
                  {msg('空间（纳管/总数）')} {spaces(cluster)}
                </span>
              </div>
              {actions(cluster)}
            </div>
          ),
        },
      ]
    : [
        { title: msg('集群名称'), key: 'name', render: (_, cluster) => name(cluster) },
        { title: msg('状态'), key: 'status', width: dense ? 114 : 132, render: (_, cluster) => status(cluster) },
        { title: msg('角色'), key: 'role', width: dense ? 166 : 184, render: (_, cluster) => role(cluster) },
        { title: msg('接入方式'), key: 'onboard', width: dense ? 100 : 116, render: (_, cluster) => onboard(cluster) },
        { title: msg('网络'), key: 'network', width: dense ? 72 : 86, render: (_, cluster) => networkType(cluster) },
        {
          title: dense ? (
            <>
              {msg('节点')}
              <span className="block text-xs text-ink-weak">{msg('正常/总数')}</span>
            </>
          ) : (
            msg('节点（正常/总数）')
          ),
          key: 'nodes',
          width: dense ? 88 : 140,
          render: (_, cluster) => nodes(cluster),
        },
        {
          title: dense ? (
            <>
              {msg('空间')}
              <span className="block text-xs text-ink-weak">{msg('纳管/总数')}</span>
            </>
          ) : (
            msg('空间（纳管/总数）')
          ),
          key: 'spaces',
          width: dense ? 88 : 140,
          render: (_, cluster) => spaces(cluster),
        },
        { title: msg('操作'), key: 'actions', width: 136, render: (_, cluster) => actions(cluster) },
      ]

  return (
    <div>
      <PageHeader
        breadcrumbs={[msg('平台治理'), msg('资源管理')]}
        title={msg('集群管理')}
        description={msg('查看已接入集群的状态、用途、接入方式与网络信息。')}
        actions={
          <>
            <Button icon={<RefreshCw size={14} />} loading={query.isFetching} onClick={() => void query.refetch()}>
              {msg('刷新')}
            </Button>
            <Button type="primary" icon={<Plus size={14} />} onClick={openOnboard}>
              {msg('接入集群')}
            </Button>
          </>
        }
      />
      {!pushAvailable ? (
        <Alert
          className="mb-3"
          type="info"
          showIcon
          message={msg('当前平台处于成员自注册模式')}
          description={msg('平台不会把组件推送到集群中，因此接入集群需要在目标集群执行安装命令。')}
        />
      ) : null}
      {query.isError ? (
        <div className="mb-3">
          <ErrorState
            title={msg('集群列表刷新失败，当前仍显示上次成功加载的数据。')}
            description={userFacingError(query.error)}
            onRetry={() => void query.refetch()}
          />
        </div>
      ) : null}
      <Panel>
        <PanelToolbar
          start={
            <div className="w-80 max-w-full">
              <Input
                allowClear
                prefix={<Search size={14} />}
                placeholder={msg('搜索集群名称或标识')}
                value={keyword}
                onChange={(event) => setKeyword(event.target.value)}
              />
            </div>
          }
          end={
            <Typography.Text type="secondary">
              {msg('共')} {clusters.length} {msg('个集群')}
            </Typography.Text>
          }
        />
        <Table
          rowKey="clusterName"
          loading={query.isLoading}
          columns={columns}
          dataSource={clusters}
          tableLayout="fixed"
          size={dense && !compact ? 'small' : 'middle'}
          className="[overflow-wrap:anywhere]"
          pagination={{ simple: compact, pageSize: 10, hideOnSinglePage: true }}
          locale={{ emptyText: keyword ? msg('没有匹配的集群') : msg('暂无集群') }}
        />
      </Panel>

      <Modal
        open={onboardOpen}
        title={msg('接入集群')}
        width="min(700px, 94vw)"
        okText={path === 'push' ? msg('提交接入') : path === 'namespace' ? msg('提交接入') : msg('我已执行，刷新列表')}
        cancelText={msg('取消')}
        confirmLoading={path === 'namespace' ? namespaceMutation.isPending : addMutation.isPending}
        destroyOnHidden
        onCancel={() => setOnboardOpen(false)}
        onOk={() => {
          if (path === 'push') {
            pushForm.submit()
            return
          }
          if (path === 'namespace') {
            namespaceForm.submit()
            return
          }
          const name = registerName.trim()
          if (!name) {
            void message.warning(msg('请填写注册时的集群标识'))
            return
          }
          void query.refetch().then((result) => {
            if (result.isError) {
              void message.error(msg('读取失败，请重试'))
              return
            }
            if (!result.data?.items.some((c) => c.clusterName === name)) {
              void message.warning(msg('{{0}} 尚未报到，请核对命令、令牌有效期及网络，必要时重新生成命令', name))
              return
            }
            setKeyword(name)
            setOnboardOpen(false)
          })
        }}
      >
        <Radio.Group
          className="mb-4 w-full"
          value={path}
          onChange={(event) => setPath(event.target.value as OnboardPath)}
          options={[
            {
              value: 'push',
              disabled: !pushAvailable,
              label: (
                <span>
                  {onboardPathLabel('push')}
                  <Typography.Text type="secondary" className="block text-xs">
                    {onboardPathHint('push')}
                  </Typography.Text>
                </span>
              ),
            },
            {
              value: 'register',
              label: (
                <span>
                  {onboardPathLabel('register')}
                  <Typography.Text type="secondary" className="block text-xs">
                    {onboardPathHint('register')}
                  </Typography.Text>
                </span>
              ),
            },
            {
              value: 'namespace',
              label: (
                <span>
                  {onboardPathLabel('namespace')}
                  <Typography.Text type="secondary" className="block text-xs">
                    {onboardPathHint('namespace')}
                  </Typography.Text>
                </span>
              ),
            },
          ]}
        />

        {path === 'namespace' ? (
          <>
            {namespaceMutation.isError && (
              <Alert
                type="error"
                showIcon
                className="mb-3"
                message={
                  msg('接入未完成 ·') +
                  ' ' +
                  namespaceMutation.variables.clusterName.trim() +
                  ' / ' +
                  namespaceMutation.variables.managedNamespace.trim()
                }
                description={userFacingError(namespaceMutation.error) + msg('。请核对上次提交的目标空间和凭据权限后重试。')}
              />
            )}
            <NamespaceOnboardForm form={namespaceForm} onSubmit={(values) => namespaceMutation.mutate(values)} />
          </>
        ) : path === 'push' ? (
          <PushOnboardForm form={pushForm} onSubmit={(values) => addMutation.mutate(values)} />
        ) : (
          <RegisterOnboardPanel clusterName={registerName} onClusterName={setRegisterName} />
        )}
      </Modal>

      <Modal
        open={Boolean(editing)}
        title={msg('编辑集群')}
        width="min(560px, 94vw)"
        okText={msg('保存')}
        cancelText={msg('取消')}
        confirmLoading={editMutation.isPending}
        destroyOnHidden
        onCancel={() => {
          setEditing(undefined)
          editForm.resetFields()
        }}
        onOk={() => editForm.submit()}
      >
        <Form form={editForm} layout="vertical" onFinish={(values) => editing && editMutation.mutate({ cluster: editing, values })}>
          <Form.Item name="clusterDisplayName" label={msg('集群名称')} extra={msg('用于页面展示；留空则显示集群标识。')}>
            <Input maxLength={100} prefix={<Server size={13} />} />
          </Form.Item>
          <Form.Item name="description" label={msg('描述')}>
            <Input maxLength={128} showCount />
          </Form.Item>
          <Form.Item name="networkType" label={msg('网络类型')} rules={[{ required: true, message: msg('请选择网络类型') }]}>
            <Select
              showSearch
              options={['cilium', 'calico', 'flannel', 'kube-ovn'].map((value) => ({ label: value, value }))}
              prefix={<Network size={13} />}
            />
          </Form.Item>
        </Form>
        <Typography.Text type="secondary" className="block text-xs">
          {msg(
            '接入方式与 KubeConfig 属于平台持有的凭据，不在此处修改；更换凭据前请先核实目标和业务，保留工作负载，切勿删除集群资源。确认新凭据有效后再由管理员按原接入方式重新接入，并核查状态。',
          )}
        </Typography.Text>
      </Modal>

      <RemoveClusterModal cluster={removing} onClose={() => setRemoving(undefined)} />
    </div>
  )
}

// NamespaceOnboardForm is the namespace-grain path: one namespace of a cluster
// the platform does not manage. The credential only needs full rights inside
// that namespace — the backend proves it with a dry-run before accepting, and
// refuses with the missing verbs if the credential is short.
function KubeFile({ load }: { load: (text: string) => void }) {
  const msg = useMessage()

  return (
    <>
      <AntdUpload
        accept=".yaml,.yml,.conf,.config"
        showUploadList={false}
        beforeUpload={async (file) => {
          if (file.size > 1024 * 1024) {
            void message.warning(msg('KubeConfig 文件不能超过 1 MiB'))
            return false
          }
          try {
            const text = await file.text()
            kubeTarget(text)
            load(text)
            void message.success(msg('文件已解析，提交后验证目标权限'))
          } catch (e) {
            void message.error(userFacingError(e))
          }
          return false
        }}
      >
        <Button icon={<UploadIcon size={14} />}>{msg('选择配置文件')}</Button>
      </AntdUpload>
      <Form.Item shouldUpdate noStyle>
        {({ getFieldValue }) => {
          const text = getFieldValue('kubeConfig')
          if (!text) return null
          try {
            const t = kubeTarget(text)
            return (
              <Alert
                type="info"
                message={[
                  msg('上下文') + ' ' + t.active,
                  msg('集群') + ' ' + t.cluster,
                  t.endpoint,
                  getFieldValue('managedNamespace') ? msg('目标空间') + ' ' + getFieldValue('managedNamespace') : msg('完整集群接入'),
                ].join(' · ')}
                description={msg('文件解析完成。提交后由平台验证权限，请在集群列表核对接入进度与验证结果。')}
              />
            )
          } catch (e) {
            return <Alert type="warning" message={userFacingError(e)} />
          }
        }}
      </Form.Item>
    </>
  )
}

function NamespaceOnboardForm({
  form,
  onSubmit,
}: {
  form: ReturnType<typeof Form.useForm<NamespaceOnboardForm>>[0]
  onSubmit: (values: NamespaceOnboardForm) => void
}) {
  const msg = useMessage()

  return (
    <>
      <Alert
        className="mb-4"
        type="info"
        showIcon
        message={msg('只接入你的命名空间')}
        description={
          <ul className="ml-4 list-disc text-xs">
            <li>{msg('平台只管理这一个命名空间，不管理集群的其余部分')}</li>
            <li>{msg('凭据须能读取目标命名空间对象，并在其中创建接入组件。提交时平台会先试创建并验证权限。')}</li>
            <li>{msg('集群级功能（节点、CR 同步、Webhook 治理）不适用于这种接入')}</li>
          </ul>
        }
      />
      <Form form={form} layout="vertical" onFinish={onSubmit}>
        <FieldGrid>
          <Form.Item
            name="clusterName"
            label={msg('集群标识')}
            rules={[
              { required: true, message: msg('请输入集群标识') },
              { pattern: /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/, message: msg('请使用小写字母、数字或中划线') },
            ]}
          >
            <Input prefix={<Server size={13} />} />
          </Form.Item>
          <Form.Item name="managedNamespace" label={msg('命名空间')} rules={[{ required: true, message: msg('请输入要接入的命名空间') }]}>
            <Input placeholder={msg('你在该集群中拥有全部权限的命名空间')} />
          </Form.Item>
        </FieldGrid>
        <Form.Item name="clusterDisplayName" label={msg('集群名称')} extra={msg('可留空，留空时显示集群标识。')}>
          <Input maxLength={100} prefix={<Server size={13} />} />
        </Form.Item>
        <Form.Item name="description" label={msg('描述')}>
          <Input maxLength={128} showCount />
        </Form.Item>
        <Form.Item
          name="kubeConfig"
          label="KubeConfig"
          rules={[
            { required: true, message: msg('请输入 KubeConfig') },
            {
              validator: async (_, text) => {
                if (text) {
                  if (new Blob([text]).size > 1024 * 1024) throw new Error(msg('文件不能超过 1 MiB'))
                  kubeTarget(text)
                }
              },
            },
          ]}
          extra={msg('平台会保存这份凭据用于访问该命名空间，请确认它属于你愿意交由平台持有的账号。')}
        >
          <Input.TextArea rows={8} className="font-mono" placeholder={msg('粘贴 KubeConfig 内容')} />
        </Form.Item>
        <KubeFile load={(text) => form.setFieldValue('kubeConfig', text)} />
      </Form>
    </>
  )
}

function PushOnboardForm({ form, onSubmit }: { form: ReturnType<typeof Form.useForm<PushForm>>[0]; onSubmit: (values: PushForm) => void }) {
  const msg = useMessage()

  return (
    <>
      <Alert
        className="mb-4"
        type="warning"
        showIcon
        message={msg('平台会在目标集群中创建以下资源，需要该集群的管理员 KubeConfig')}
        description={
          <ul className="ml-4 list-disc text-xs">
            <li>{msg('KubeCube 的 CRD、命名空间与 ClusterRole/ClusterRoleBinding')}</li>
            <li>{msg('warden 的 Secret、ConfigMap 与 Deployment')}</li>
            <li>{msg('依赖安装 Job、warden Service 与校验 Webhook')}</li>
          </ul>
        }
      />
      <Form form={form} layout="vertical" initialValues={{ networkType: 'cilium' }} onFinish={onSubmit}>
        <FieldGrid>
          <Form.Item name="clusterDisplayName" label={msg('集群名称')} extra={msg('可留空，留空时显示集群标识。')}>
            <Input maxLength={100} prefix={<Server size={13} />} />
          </Form.Item>
          <Form.Item
            name="clusterName"
            label={msg('集群标识')}
            rules={[
              { required: true, message: msg('请输入集群标识') },
              { pattern: /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/, message: msg('请使用小写字母、数字或中划线') },
            ]}
          >
            <Input />
          </Form.Item>
        </FieldGrid>
        <Form.Item name="description" label={msg('描述')}>
          <Input maxLength={128} showCount />
        </Form.Item>
        <Form.Item name="networkType" label={msg('网络类型')} rules={[{ required: true, message: msg('请选择网络类型') }]}>
          <Select
            showSearch
            options={['cilium', 'calico', 'flannel', 'kube-ovn'].map((value) => ({ label: value, value }))}
            prefix={<Network size={13} />}
          />
        </Form.Item>
        <Form.Item
          name="kubeConfig"
          label="KubeConfig"
          rules={[
            { required: true, message: msg('请输入 KubeConfig') },
            {
              validator: async (_, text) => {
                if (text) {
                  if (new Blob([text]).size > 1024 * 1024) throw new Error(msg('文件不能超过 1 MiB'))
                  kubeTarget(text)
                }
              },
            },
          ]}
          extra={msg('平台会保存这份凭据用于持续访问该集群，请确认它属于你愿意交由平台持有的账号。')}
        >
          <Input.TextArea rows={8} className="font-mono" placeholder={msg('粘贴 KubeConfig 内容')} />
        </Form.Item>
        <KubeFile load={(text) => form.setFieldValue('kubeConfig', text)} />
      </Form>
    </>
  )
}

function RegisterOnboardPanel({ clusterName, onClusterName }: { clusterName: string; onClusterName: (value: string) => void }) {
  const msg = useMessage()

  const name = clusterName.trim()
  // The issued command is stored with the name it was minted for rather than
  // being cleared by an effect: the pivot bound that token to that one cluster
  // name, so renaming the field must not leave a command on screen that would
  // register something other than what the operator now sees. Deriving it at
  // render time keeps the two from ever disagreeing.
  const [issued, setIssued] = useState<{ forName: string; command: OnboardCommand }>()
  const [pending, setPending] = useState(false)

  const mint = async () => {
    if (!name) return
    setPending(true)
    try {
      setIssued({ forName: name, command: await clusterInstallApi.mintCommand(name) })
    } catch (error) {
      void message.error(error instanceof Error ? error.message : msg('生成接入命令失败'))
    } finally {
      setPending(false)
    }
  }

  const copy = async () => {
    if (!live) return
    try {
      await navigator.clipboard.writeText(live.command)
      void message.success(msg('接入命令已复制'))
    } catch {
      void message.error(msg('复制失败，请手动选择命令文本'))
    }
  }

  // Live only while the field still names the cluster the token was minted for.
  const live = issued && issued.forName === name ? issued.command : undefined

  return (
    <>
      <Alert
        className="mb-4"
        type="info"
        showIcon
        message={msg('在目标集群执行接入命令，由该集群的 warden 主动注册')}
        description={msg('平台不接受也不保存管理员凭据：注册时用的是一次性令牌，注册后平台只持有集群内创建的受限 ServiceAccount。')}
      />
      <Form layout="vertical">
        <Form.Item label={msg('集群标识')} extra={msg('平台按它识别集群；令牌与它绑定，只对这一个集群有效。')}>
          <Input
            value={clusterName}
            maxLength={100}
            placeholder={msg('例如 production-shanghai')}
            onChange={(event) => onClusterName(event.target.value)}
            prefix={<Globe size={13} />}
          />
        </Form.Item>
      </Form>

      {live ? (
        <>
          <div className="mb-2 flex items-center justify-between gap-2">
            <Typography.Text strong>{msg('接入命令')}</Typography.Text>
            <div className="flex items-center gap-2">
              <Button size="small" onClick={() => setIssued(undefined)}>
                {msg('重新生成')}
              </Button>
              <Button size="small" type="primary" icon={<Copy size={13} />} onClick={() => void copy()}>
                {msg('复制')}
              </Button>
            </div>
          </div>
          <CodeBlock className="mb-2" wrap="anywhere">
            {live.command}
          </CodeBlock>
          <Alert
            className="mb-4"
            type="warning"
            showIcon
            message={msg('命令只显示这一次，{{0}}内有效，且只能使用一次', formatExpiry(live.expiresAt))}
            description={msg('它携带的令牌平台只保存摘要。关闭本窗口后无法再取回，需要重新生成一条。')}
          />
        </>
      ) : (
        <div className="mb-4">
          <Button type="primary" loading={pending} disabled={!name} onClick={() => void mint()}>
            {msg('生成接入命令')}
          </Button>
          {!name ? (
            <Typography.Text type="secondary" className="ml-3 text-xs">
              {msg('先填写集群标识')}
            </Typography.Text>
          ) : null}
        </div>
      )}

      <Descriptions size="small" column={1} bordered items={prerequisites()} />
    </>
  )
}

/** `formatExpiry` renders the token's deadline in the operator's own clock. */
function formatExpiry(at: string): string {
  const when = new Date(at)
  if (Number.isNaN(when.getTime())) return msg('有效期内')
  const minutes = Math.max(1, Math.round((when.getTime() - Date.now()) / 60000))
  return msg('{{0}} 分钟', minutes)
}
function prerequisites() {
  return [
    {
      key: 'endpoint',
      label: msg('成员集群 API 地址'),
      children: msg('不能是 127.0.0.1 或 localhost：注册会成功，但之后平台无法访问该集群。'),
    },
    {
      key: 'single-node',
      label: msg('单节点集群'),
      children: msg('需要先移除控制面污点，否则该集群自己的 warden 无法调度。'),
    },
    {
      key: 'firewall',
      label: msg('防火墙'),
      children: msg('目标集群的 6443 需要对管控集群放开，注册只走它 → 平台这一个方向。'),
    },
    {
      key: 'pivot',
      label: msg('管控集群地址'),
      children: msg('命令中的 PIVOT_CUBE_HOST 必须可从目标集群访问；如平台不在当前页面所在主机，请替换为实际地址。'),
    },
  ]
}

function RemoveClusterModal({ cluster, onClose }: { cluster?: ClusterInfo; onClose: () => void }) {
  const msg = useMessage()

  const queryClient = useQueryClient()
  // The confirm input's value is keyed by the opened cluster: remounting the
  // Input on a new cluster resets the typed name without an effect.
  const [confirmName, setConfirmName] = useState('')
  const removeMutation = useMutation({
    mutationFn: (name: string) => clusterApi.remove(name),
    onSuccess: async () => {
      void message.success(msg('集群记录已移除；若成员侧组件尚未卸载，请按上方步骤在集群中清理。'))
      setConfirmName('')
      onClose()
      await queryClient.invalidateQueries({ queryKey: ['platform-clusters'] })
    },
  })
  const guidance = cluster ? clusterActions(cluster).removeGuidance : 'unknown'
  const steps =
    guidance === 'push'
      ? [
          msg('先迁移或删除该集群中的业务工作负载，并确认数据已备份。'),
          msg('卸载该集群中的 warden（平台推送接入时由 KubeCube 安装）。'),
          msg('卸载完成后回到本页刷新，确认平台中的集群记录已移除。'),
        ]
      : guidance === 'register'
        ? [
            msg('先迁移或删除该集群中的业务工作负载，并确认数据已备份。'),
            msg('在成员集群卸载成员侧 release：helm -n kubecube-system uninstall kubecube。'),
            msg('卸载完成后回到本页刷新，确认平台中的集群记录已移除。'),
          ]
        : [
            msg('这条记录写入时平台还没有记录接入方式，请先确认成员侧是如何安装的。'),
            msg('按对应方式卸载成员侧组件（平台推送的卸载 warden，自注册的卸载成员 release）。'),
            msg('卸载完成后回到本页刷新，确认平台中的集群记录已移除。'),
          ]

  return (
    <Modal open={Boolean(cluster)} title={msg('移除集群记录')} width="min(620px, 94vw)" footer={null} destroyOnHidden onCancel={onClose}>
      <Alert title={msg('页面不会删除集群本身，也不会伪造删除结果。')} type="warning" showIcon className="mb-3" />
      <Typography.Paragraph>
        {msg('集群：')} <strong>{cluster ? cluster.clusterName : ''}</strong>
        <Tag className="ml-2">{onboardPathLabel(cluster ? clusterOnboardMode(cluster) : '')}</Tag>
      </Typography.Paragraph>
      <ol className="ml-4 list-decimal text-sm">
        {steps.map((step) => (
          <li key={step} className="mb-1">
            {step}
          </li>
        ))}
      </ol>
      {'push' === guidance ? (
        <Alert
          className="mt-3"
          type="info"
          showIcon
          icon={<ShieldCheck size={14} />}
          message={msg('平台推送接入的集群记录删除后，是否清理成员侧命名空间取决于平台配置的保留策略。')}
        />
      ) : null}
      <Typography.Text type="secondary" className="mt-3 block text-xs">
        <Tooltip title={msg('删除记录是平台侧的最后一步；成员侧的卸载必须先在集群中完成。')}>
          <span>
            <CircleHelp size={12} className="mr-1 inline" />
            {msg('顺序反了会留下一个仍然在运行、但平台不再管理的成员集群。')}
          </span>
        </Tooltip>
      </Typography.Text>
      <div className="mt-4">
        <Form layout="vertical">
          <Form.Item
            label={
              <span className="text-xs">
                {msg('输入')} <Typography.Text code>{cluster?.clusterName || ''}</Typography.Text> {msg('以确认移除平台记录')}
              </span>
            }
            className="mb-2"
          >
            <Input value={confirmName} onChange={(event) => setConfirmName(event.target.value)} placeholder={cluster?.clusterName || ''} />
          </Form.Item>
        </Form>
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>{msg('取消')}</Button>
          <Button
            type="primary"
            danger
            disabled={confirmName !== cluster?.clusterName || removeMutation.isPending}
            loading={removeMutation.isPending}
            onClick={() => cluster && removeMutation.mutate(cluster.clusterName)}
          >
            {msg('移除平台记录')}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
