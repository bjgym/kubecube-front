import type { Context } from '@deepseek-ai/cordis'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Collapse, Form, Input, InputNumber, Modal, Select, Space, Switch, Table, Tag, Typography, message } from 'antd'
import type { TableColumnsType } from 'antd'
import { Bell, Plus, RefreshCw, Search, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { resourceApi, resourcePath } from '@/api/resource'
import { request } from '@/api/http'
import { formatDate } from '@/utils/format'
import { PageHeader } from '@/shell/components/PageHeader'
import { EmptyState, ErrorState } from '@/shell/components/feedback.tsx'
import { FieldGrid, Panel, PanelBody, PanelToolbar } from '@/shell/components/primitives.tsx'
import { useCompactLayout } from '@/shell/use-media-query'
import type { KubeResource } from '@/types/api'
import {
  alertReceiversToForm,
  buildAlertmanagerSpec,
  newAlertReceiver,
  type AlertReceiverForm,
  type AlertRouteForm,
  channelProblem,
  channelPreview,
  checkChannelReferences,
  channelSummary,
  receiverProblem,
} from '@/domain/alertmanager'
import { alertmanagerConfigDefinition } from './AlertRulePage'
import { AlertScope, AlertDeleteDialog, AlertListFailure, CompactAlertRow, type AlertTarget } from './AlertScope'
import { SavedChannelTest } from './SavedChannelTest'
import { record, userFacingError } from '../shared'

interface ConfigFormValues {
  name: string
  receiverName: string
  routeReceiver: string
  channels: AlertReceiverForm[]
  route: AlertRouteForm
}

export function AlertmanagerConfigPage({ ctx: _ctx, platform }: { ctx: Context; platform: boolean }) {
  return <AlertScope platform={platform}>{(target) => <AlertmanagerList platform={platform} target={target} />}</AlertScope>
}

function defaultReceiver(item: KubeResource) {
  return String(record(record(item.spec).route).receiver || '—')
}

function ReceiverTags({ item, compact = false }: { item: KubeResource; compact?: boolean }) {
  const receivers = record(item.spec).receivers
  if (!Array.isArray(receivers) || !receivers.length) return compact ? null : '—'
  const tags = (
    <div className="flex min-w-0 flex-wrap gap-1">
      {receivers.map((receiver: unknown) => (
        <Tag key={String(record(receiver).name)} className="max-w-full !whitespace-normal [overflow-wrap:anywhere]">
          {String(record(receiver).name || '—')}
        </Tag>
      ))}
    </div>
  )
  if (!compact) return tags
  if (receivers.length === 1 && record(receivers[0]).name === defaultReceiver(item)) return null
  return (
    <details>
      <summary className="cursor-pointer py-1 text-ink-weak">查看全部接收人（{receivers.length}）</summary>
      {tags}
    </details>
  )
}

function ChannelCheck({ target, channel, source }: { target: AlertTarget; channel: AlertReceiverForm; source?: Record<string, unknown> }) {
  const [checking, setChecking] = useState(false)
  const [result, setResult] = useState<{ message: string; ok: boolean; at: string }>()
  const check = async () => {
    if (checking || target.refreshing) return
    const { cluster, namespace } = target
    const complete = (message: string, ok = false) => setResult({ message, ok, at: formatDate(new Date().toISOString(), true) })
    const invalid = channelProblem(channel)
    if (invalid) return complete(invalid)
    setChecking(true)
    try {
      const issue = await checkChannelReferences(channel, async (name) => {
        const secret = await request<KubeResource>({
          url: resourcePath({ kind: 'Secret', plural: 'secrets', version: 'v1', namespaced: true }, { cluster, namespace, name }, true),
          silent: true,
        })
        const data = record(secret.data)
        return new Set(Object.keys(data).filter((key) => Boolean(data[key])))
      })
      if (issue) return complete(issue)
      // Server-side admission only. Never contact endpoints or publish a synthetic alert.
      const spec = channelPreview(channel, source)
      await request({
        url: resourcePath(alertmanagerConfigDefinition, { cluster, namespace }),
        method: 'POST',
        params: { dryRun: 'All', fieldValidation: 'Strict' },
        silent: true,
        data: {
          apiVersion: 'monitoring.coreos.com/v1alpha1',
          kind: 'AlertmanagerConfig',
          metadata: { name: 'channel-preview-' + Date.now().toString(36), namespace },
          spec,
        },
      })
      complete('服务端配置校验通过 · ' + (channel.sendResolved ? '发送告警和恢复通知' : '仅发送告警'), true)
    } catch (error) {
      complete('服务端未通过预检，检查渠道字段、引用和创建权限。' + (record(error).status ? ' HTTP ' + record(error).status : ''))
    } finally {
      setChecking(false)
    }
  }
  return (
    <div className="mt-3 grid gap-2">
      <div>
        <Button size="small" disabled={target.refreshing} loading={checking} onClick={() => void check()}>
          预检此渠道
        </Button>
        <Typography.Text type="secondary"> 检查格式、凭据引用与集群接纳规则。不会保存或试发，无法验证实际投递。</Typography.Text>
      </div>
      {result && <Alert type={result.ok ? 'success' : 'error'} message={result.message} description={'最近验证 ' + result.at} />}
    </div>
  )
}

function AlertmanagerList({ platform, target }: { platform: boolean; target: AlertTarget }) {
  const { cluster: targetCluster, namespace, refreshing } = target
  const compact = useCompactLayout(800)
  const label = platform ? '配置' : '策略组'
  const resourceLabel = `告警${label}`
  const queryClient = useQueryClient()
  const [deleting, setDeleting] = useState<KubeResource>()
  const [keyword, setKeyword] = useState('')
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<KubeResource>()
  const [form] = Form.useForm<ConfigFormValues>()
  const receiverNameValue = Form.useWatch('receiverName', form) || ''
  const routeName = Form.useWatch('routeReceiver', form) || ''
  const draftChannels = Form.useWatch('channels', { form, preserve: true }) as AlertReceiverForm[] | undefined
  const source = (Array.isArray(editing?.spec?.receivers) ? editing.spec.receivers : []).find(
    (entry: Record<string, unknown>) => entry.name === receiverNameValue,
  )
  const [matchersEdited, setMatchersEdited] = useState(false)
  const [revision, setRevision] = useState(0)
  const routed =
    routeName === receiverNameValue
      ? draftChannels
      : alertReceiversToForm(
          (Array.isArray(editing?.spec?.receivers) ? editing.spec.receivers : []).find(
            (entry: Record<string, unknown>) => entry.name === routeName,
          ),
        )

  const configsQuery = useQuery({
    queryKey: ['alertmanager-configs', targetCluster, namespace],
    queryFn: () =>
      resourceApi.list(
        alertmanagerConfigDefinition,
        { cluster: targetCluster, namespace },
        { pageNum: 1, pageSize: 1000 },
        { silent: true },
      ),
    enabled: Boolean(targetCluster && namespace) && !refreshing,
  })
  const term = keyword.trim()
  const configs = (configsQuery.data?.items || []).filter((item) => item.metadata.name.toLowerCase().includes(term.toLowerCase()))
  const failedWithoutData = configsQuery.isError && !configsQuery.data
  const saveMutation = useMutation({
    mutationFn: async (values: ConfigFormValues) => {
      const problem = receiverProblem(values.channels || [])
      if (problem) throw new Error(problem)
      // Both edits and creates land on the spec the config already has: an
      // unedited open-then-save must not drop the receiver's other channels,
      // its sibling receivers, or a route field the form never showed.
      const spec = buildAlertmanagerSpec({
        existingSpec: editing ? record(editing.spec) : undefined,
        receiverName: values.receiverName,
        routeReceiver: values.routeReceiver,
        channels: values.channels || [],
        route: values.route || {},
      })
      if (editing)
        return resourceApi.patch(
          alertmanagerConfigDefinition,
          { cluster: targetCluster, namespace, name: editing.metadata.name },
          {
            ...(editing.metadata.resourceVersion ? { metadata: { resourceVersion: editing.metadata.resourceVersion } } : {}),
            spec: { route: spec.route, receivers: spec.receivers },
          },
          'merge',
        )
      return resourceApi.create(
        alertmanagerConfigDefinition,
        { cluster: targetCluster, namespace },
        {
          apiVersion: 'monitoring.coreos.com/v1alpha1',
          kind: 'AlertmanagerConfig',
          metadata: { name: values.name.trim(), namespace, labels: { 'kubecube.io/owner': 'platform' } },
          spec,
        },
      )
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['alertmanager-configs', targetCluster, namespace] }),
  })
  const deleteMutation = useMutation({
    mutationFn: (item: KubeResource) =>
      resourceApi.delete(alertmanagerConfigDefinition, { cluster: targetCluster, namespace, name: item.metadata.name }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['alertmanager-configs', targetCluster, namespace] }),
  })
  const edit = (item: KubeResource) => {
    form.resetFields()
    setMatchersEdited(false)
    setEditing(item)
    setRevision((value) => value + 1)
    const spec = record(item.spec)
    const receivers = Array.isArray(spec.receivers) ? (spec.receivers as Record<string, any>[]) : []
    const route = record(spec.route)
    const routeReceiver = String(route.receiver || record(receivers[0]).name || '')
    const receiver = receivers.find((entry) => entry.name === routeReceiver) || receivers[0] || {}
    form.setFieldsValue({
      name: item.metadata.name,
      receiverName: String(receiver.name || 'platform-default'),
      routeReceiver,
      channels: alertReceiversToForm(receiver),
      route: {
        groupBy: Array.isArray(route.groupBy) ? route.groupBy.map(String) : [],
        groupWait: String(route.groupWait || ''),
        groupInterval: String(route.groupInterval || ''),
        repeatInterval: String(route.repeatInterval || ''),
        matchers: Array.isArray(route.matchers)
          ? route.matchers.map((m) =>
              typeof m === 'string' ? m : String(record(m).name) + (record(m).regex ? '=~' : '=') + String(record(m).value ?? ''),
            )
          : [],
      },
    })
    setOpen(true)
  }
  const create = () => {
    setEditing(undefined)
    form.resetFields()
    setMatchersEdited(false)
    form.setFieldsValue({
      name: 'platform-alerts',
      receiverName: 'platform-default',
      routeReceiver: 'platform-default',
      channels: [newAlertReceiver('webhook')],
      route: { groupBy: [], groupWait: '', groupInterval: '', repeatInterval: '', matchers: [] },
    })
    setOpen(true)
  }
  const existingReceivers = editing
    ? (Array.isArray(record(editing.spec).receivers) ? (record(editing.spec).receivers as Record<string, unknown>[]) : [])
        .map((receiver) => String(receiver.name || ''))
        .filter(Boolean)
    : []
  const routeReceiverOptions = Array.from(new Set([receiverNameValue, ...existingReceivers].filter(Boolean)))
  const testButton = (item: KubeResource) => (
    <SavedChannelTest
      key={item.metadata.resourceVersion}
      scope={target}
      item={item}
      disabled={refreshing || configsQuery.isFetching || configsQuery.isError}
    />
  )
  const columns: TableColumnsType<KubeResource> = compact
    ? [
        {
          key: 'summary',
          render: (_value, item) => (
            <CompactAlertRow name={item.metadata.name} disabled={refreshing} onEdit={() => edit(item)} onDelete={() => setDeleting(item)}>
              <div>默认接收人 · {defaultReceiver(item)}</div>
              <ReceiverTags item={item} compact />
              {testButton(item)}
            </CompactAlertRow>
          ),
        },
      ]
    : [
        {
          title: `${label}名称`,
          key: 'name',
          className: '[overflow-wrap:anywhere]',
          render: (_value, item) => <strong>{item.metadata.name}</strong>,
        },
        { title: '默认接收人', key: 'receiver', className: '[overflow-wrap:anywhere]', render: (_value, item) => defaultReceiver(item) },
        { title: '接收人', key: 'receivers', render: (_value, item) => <ReceiverTags item={item} /> },
        { title: '集群', key: 'cluster', className: '[overflow-wrap:anywhere]', render: () => targetCluster },
        {
          title: '操作',
          key: 'actions',
          width: 208,
          render: (_value, item) => (
            <Space size={0}>
              <Button type="link" size="small" disabled={refreshing} onClick={() => edit(item)}>
                编辑
              </Button>
              {testButton(item)}
              <Button type="link" danger size="small" disabled={refreshing} onClick={() => setDeleting(item)}>
                删除
              </Button>
            </Space>
          ),
        },
      ]

  return (
    <div>
      <PageHeader
        breadcrumbs={platform ? ['平台治理', '告警管理'] : ['资源控制台', '告警管理']}
        title={platform ? '全局告警配置' : '告警策略组'}
        description={target.description}
        actions={
          <>
            {target.clusterSelector}
            <Button
              icon={<RefreshCw size={14} />}
              disabled={!targetCluster || refreshing}
              loading={configsQuery.isFetching}
              onClick={() => void configsQuery.refetch()}
            >
              刷新
            </Button>
            <Button
              type="primary"
              className="max-sm:!px-2.5"
              icon={<Plus size={14} />}
              disabled={!targetCluster || refreshing || configsQuery.isLoading}
              onClick={create}
            >
              新增{resourceLabel}
            </Button>
          </>
        }
      />
      {configsQuery.isError && configsQuery.data ? (
        <div className="mb-3">
          <ErrorState
            title={`${resourceLabel}读取失败`}
            description={userFacingError(configsQuery.error)}
            onRetry={() => void configsQuery.refetch()}
          />
        </div>
      ) : null}
      <Panel>
        <PanelToolbar
          start={
            <div className="w-80 max-w-full">
              <Input
                prefix={<Search size={14} />}
                placeholder={`搜索${label}名称`}
                value={keyword}
                onChange={(event) => setKeyword(event.target.value)}
              />
            </div>
          }
          end={
            failedWithoutData ? null : (
              <>
                <Bell size={14} />
                <Typography.Text type="secondary">
                  {configs.length} 个{resourceLabel}
                </Typography.Text>
              </>
            )
          }
        />
        <Table
          rowKey={(item) => item.metadata.uid || item.metadata.name}
          loading={configsQuery.isLoading}
          columns={columns}
          dataSource={configs}
          tableLayout="fixed"
          showHeader={!compact && configs.length > 0}
          pagination={{ pageSize: 10, hideOnSinglePage: true, simple: compact, showSizeChanger: false }}
          locale={{
            emptyText: failedWithoutData ? (
              <AlertListFailure
                title={`${resourceLabel}加载失败`}
                description={
                  record(configsQuery.error).status === 403
                    ? '无权查看此范围，请联系管理员授予查看通知配置的权限，或切换有权限的集群。'
                    : userFacingError(configsQuery.error)
                }
                onRetry={() => void configsQuery.refetch()}
              />
            ) : term ? (
              <EmptyState
                text={`没有匹配的${resourceLabel}`}
                hint={`未找到与“${term}”匹配的${label}名称。`}
                action={<Button onClick={() => setKeyword('')}>清空筛选</Button>}
              />
            ) : (
              <EmptyState
                text={`暂无${resourceLabel}`}
                hint={targetCluster ? `新增${resourceLabel}后，可在此管理路由与接收人。` : '请先选择集群。'}
                action={
                  targetCluster && !configsQuery.isLoading ? (
                    <Button onClick={create} disabled={refreshing}>
                      新增第一个{label}
                    </Button>
                  ) : null
                }
              />
            ),
          }}
        />
      </Panel>
      <AlertDeleteDialog
        title={`删除${resourceLabel}`}
        target={target}
        name={deleting?.metadata.name}
        pending={deleteMutation.isPending}
        onCancel={() => setDeleting(undefined)}
        onConfirm={() => {
          if (deleting)
            deleteMutation.mutate(deleting, {
              onSuccess: () => {
                void message.success(`${resourceLabel}已删除`)
                setDeleting(undefined)
              },
            })
        }}
      />
      <Modal
        open={open}
        title={`${editing ? '编辑' : '新增'}${resourceLabel}`}
        width="min(860px, 96vw)"
        okText={`保存${label}`}
        okButtonProps={{ disabled: refreshing }}
        cancelText="取消"
        confirmLoading={saveMutation.isPending}
        destroyOnHidden
        onCancel={() => setOpen(false)}
        onOk={async () => {
          // A configuration with no reachable channel is created successfully
          // and then never notifies; the Vue editor refused that save.
          const channels = (form.getFieldValue('channels') as AlertReceiverForm[] | undefined) || []
          const problem = receiverProblem(channels)
          if (problem) {
            void message.warning(problem)
            return
          }
          form.submit()
        }}
      >
        <div className="mb-3 text-ink-weak">{target.description}</div>
        <Form
          form={form}
          layout="vertical"
          className="grid min-w-0 grid-cols-1 gap-4 [&_.ant-form-item]:!mb-0"
          onFinish={(values) => {
            if (refreshing) return
            // Form's submitted fields omit out-of-view values, including the stable source index.
            const channels = (form.getFieldValue('channels') as AlertReceiverForm[] | undefined) || []
            const problem = receiverProblem(channels)
            if (problem) {
              void message.warning(problem)
              return
            }
            const route = { ...values.route }
            if (editing && !matchersEdited) delete route.matchers
            saveMutation.mutate(
              { ...values, route, channels },
              {
                onSuccess: () => {
                  void message.success(`${resourceLabel}${editing ? '已更新' : '已创建'}`)
                  setOpen(false)
                  form.resetFields()
                },
              },
            )
          }}
          onValuesChange={(changed) => {
            if (changed.route?.matchers !== undefined) setMatchersEdited(true)
            if (changed.channels) setRevision((value) => value + 1)
            if (changed.receiverName !== undefined) form.setFieldsValue({ routeReceiver: changed.receiverName })
          }}
        >
          <FieldGrid>
            <Form.Item
              name="name"
              label={`${label}名称`}
              rules={[
                { required: true, message: `请输入${label}名称` },
                { pattern: /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/, message: '请使用小写字母、数字或中划线' },
              ]}
            >
              <Input disabled={Boolean(editing)} />
            </Form.Item>
            <Form.Item name="receiverName" label="接收人名称" rules={[{ required: true, message: '请输入接收人名称' }]}>
              <Input disabled={Boolean(editing)} />
            </Form.Item>
            <Form.Item name="routeReceiver" label="默认路由接收人" rules={[{ required: true, message: '请选择路由接收人' }]}>
              <Select
                showSearch
                optionFilterProp="label"
                placeholder="选择接收人"
                options={routeReceiverOptions.map((name) => ({ label: name, value: name }))}
              />
            </Form.Item>
          </FieldGrid>
          <Alert
            type={routeName !== receiverNameValue ? 'warning' : 'info'}
            message={'正在编辑接收人 ' + receiverNameValue + ' · ' + channelSummary(draftChannels || [])}
            description={
              <div>
                <div>
                  默认路由发往 {routeName || '未指定'} · {channelSummary(routed || [])}
                </div>
                {routeName !== receiverNameValue && (
                  <div>
                    切换默认路由不会切换下方编辑对象。保存只更新 {receiverNameValue} 的渠道，保留 {routeName} 原有渠道。
                  </div>
                )}
              </div>
            }
          />
          {saveMutation.isError && <Alert type="error" message="保存通知配置失败" description={userFacingError(saveMutation.error)} />}

          <Collapse
            size="small"
            items={[
              {
                key: 'route',
                label: '路由分组与时间（可选）',
                children: (
                  <FieldGrid>
                    <Form.Item name={['route', 'groupBy']} label="分组键 groupBy">
                      <Select mode="tags" tokenSeparators={[',', '，', '\n']} placeholder="输入后回车，如 alertname" />
                    </Form.Item>
                    <Form.Item name={['route', 'matchers']} label="匹配条件 matchers">
                      <Select mode="tags" tokenSeparators={[',', '，', '\n']} placeholder="输入后回车，如 kube_io_owner=platform" />
                    </Form.Item>
                    <Form.Item name={['route', 'groupWait']} label="首次等待 groupWait">
                      <Input placeholder="30s" />
                    </Form.Item>
                    <Form.Item name={['route', 'groupInterval']} label="分组间隔 groupInterval">
                      <Input placeholder="5m" />
                    </Form.Item>
                    <Form.Item name={['route', 'repeatInterval']} label="重复间隔 repeatInterval">
                      <Input placeholder="4h" />
                    </Form.Item>
                  </FieldGrid>
                ),
              },
            ]}
          />
          <Form.List name="channels">
            {(fields, { add, remove }) => (
              <div className="grid min-w-0 grid-cols-1 gap-3">
                {fields.map((field, index) => (
                  <Panel key={field.key}>
                    <PanelToolbar
                      start={
                        <Typography.Text strong>
                          {receiverNameValue} · 通知渠道 {index + 1}
                        </Typography.Text>
                      }
                      end={
                        <Button type="text" danger icon={<Trash2 size={13} />} onClick={() => remove(field.name)}>
                          移除
                        </Button>
                      }
                    />
                    <PanelBody>
                      <FieldGrid>
                        {draftChannels?.[index]?.origin?.invalid.length ? (
                          <Alert
                            className="col-span-full"
                            type="warning"
                            message="原凭据不是有效的 Secret 引用，已隐藏原值。请补全名称和键后再保存。"
                          />
                        ) : null}
                        <Form.Item name={[field.name, 'type']} label="渠道类型">
                          <Select
                            options={[
                              { label: '企业微信', value: 'wechat' },
                              { label: '邮件', value: 'email' },
                              { label: 'Webhook', value: 'webhook' },
                            ]}
                          />
                        </Form.Item>
                        <Form.Item name={[field.name, 'sendResolved']} label="发送恢复通知" valuePropName="checked">
                          <Switch />
                        </Form.Item>
                        <Form.Item noStyle shouldUpdate>
                          {() => {
                            const channel = form.getFieldValue(['channels', field.name]) as AlertReceiverForm | undefined
                            const type = channel?.type || 'webhook'
                            if (type === 'wechat')
                              return (
                                <>
                                  <Form.Item name={[field.name, 'toUser']} label="企业微信成员（toUser）">
                                    <Input placeholder="多个成员用 | 分隔" />
                                  </Form.Item>
                                  <Form.Item name={[field.name, 'toParty']} label="部门（toParty）">
                                    <Input />
                                  </Form.Item>
                                  <Form.Item name={[field.name, 'toTag']} label="标签（toTag）">
                                    <Input />
                                  </Form.Item>
                                  <Form.Item name={[field.name, 'apiURL']} label="API URL">
                                    <Input placeholder="https://qyapi.weixin.qq.com" />
                                  </Form.Item>
                                  <Form.Item name={[field.name, 'corpID']} label="CorpID">
                                    <Input />
                                  </Form.Item>
                                  <Form.Item name={[field.name, 'agentID']} label="AgentID">
                                    <Input />
                                  </Form.Item>
                                  <Form.Item name={[field.name, 'apiSecret', 'name']} label="凭据 Secret 名称（apiSecret）">
                                    <Input />
                                  </Form.Item>
                                  <Form.Item name={[field.name, 'apiSecret', 'key']} label="凭据 Secret 键">
                                    <Input />
                                  </Form.Item>
                                </>
                              )
                            if (type === 'email')
                              return (
                                <>
                                  <Form.Item name={[field.name, 'to']} label="收件人（to）">
                                    <Input placeholder="ops@example.com" />
                                  </Form.Item>
                                  <Form.Item name={[field.name, 'from']} label="发件人（from）">
                                    <Input placeholder="alert@example.com" />
                                  </Form.Item>
                                  <Form.Item name={[field.name, 'smarthost']} label="SMTP 服务器（smarthost）">
                                    <Input placeholder="smtp.example.com:465" />
                                  </Form.Item>
                                  <Form.Item name={[field.name, 'authUsername']} label="SMTP 用户名">
                                    <Input />
                                  </Form.Item>
                                  <p className="col-span-full">
                                    请引用当前命名空间已有的 Secret。密码和 CRAM-MD5 凭据分别设置，不要输入密码原文。
                                  </p>
                                  <Form.Item name={[field.name, 'authPassword', 'name']} label="SMTP 密码 Secret 名称（authPassword）">
                                    <Input />
                                  </Form.Item>
                                  <Form.Item name={[field.name, 'authPassword', 'key']} label="SMTP 密码 Secret 键">
                                    <Input />
                                  </Form.Item>
                                  <Form.Item name={[field.name, 'authSecret', 'name']} label="CRAM-MD5 凭据 Secret 名称（authSecret）">
                                    <Input />
                                  </Form.Item>
                                  <Form.Item name={[field.name, 'authSecret', 'key']} label="凭据 Secret 键">
                                    <Input />
                                  </Form.Item>
                                </>
                              )
                            return (
                              <>
                                <Form.Item name={[field.name, 'urlSource']} label="Webhook 地址来源">
                                  <Select
                                    options={[
                                      { label: '直接输入 URL', value: 'url' },
                                      { label: '引用 Secret', value: 'urlSecret' },
                                    ]}
                                  />
                                </Form.Item>
                                {channel?.urlSource === 'urlSecret' ? (
                                  <>
                                    <Form.Item name={[field.name, 'urlSecret', 'name']} label="Webhook Secret 名称（urlSecret）">
                                      <Input />
                                    </Form.Item>
                                    <Form.Item name={[field.name, 'urlSecret', 'key']} label="Webhook Secret 键">
                                      <Input />
                                    </Form.Item>
                                  </>
                                ) : (
                                  <Form.Item name={[field.name, 'url']} label="Webhook URL" className="col-span-full">
                                    <Input.Password
                                      visibilityToggle={false}
                                      autoComplete="new-password"
                                      placeholder="https://hooks.example.com/alert"
                                    />
                                  </Form.Item>
                                )}
                                <Form.Item name={[field.name, 'maxAlerts']} label="最大告警数">
                                  <InputNumber min={0} className="!w-full" />
                                </Form.Item>
                              </>
                            )
                          }}
                        </Form.Item>
                      </FieldGrid>
                      {draftChannels?.[index] && (
                        <ChannelCheck key={revision + '-' + index} channel={draftChannels[index]} target={target} source={source} />
                      )}
                    </PanelBody>
                  </Panel>
                ))}
                <Button type="dashed" icon={<Plus size={13} />} onClick={() => add(newAlertReceiver('webhook'))}>
                  添加通知渠道
                </Button>
                {fields.length ? null : (
                  <Alert
                    type="warning"
                    showIcon
                    title="至少添加一个通知渠道"
                    description={`添加渠道后才能保存${resourceLabel}并发送通知。`}
                  />
                )}
              </div>
            )}
          </Form.List>
        </Form>
      </Modal>
    </div>
  )
}
