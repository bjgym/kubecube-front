import type { Context } from '@deepseek-ai/cordis'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Collapse, Form, Input, InputNumber, Modal, Select, Space, Switch, Table, Tag, Typography, message } from 'antd'
import type { TableColumnsType } from 'antd'
import { Bell, Plus, RefreshCw, Search, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { clusterApi } from '@/api/cluster'
import { resourceApi } from '@/api/resource'
import { alertNamespace, alertNamespaceHint, projectNamespaceOf } from '@/domain/alert-namespace'
import { clusterTargetOption } from '@/domain/cluster-target'
import { PageHeader } from '@/shell/components/PageHeader'
import { EmptyState, ErrorState } from '@/shell/components/feedback.tsx'
import { FieldGrid, Panel, PanelBody, PanelToolbar } from '@/shell/components/primitives.tsx'
import { useScopeState } from '@/shell/scope-service'
import type { KubeResource } from '@/types/api'
import {
  alertReceiversToForm,
  buildAlertmanagerSpec,
  newAlertReceiver,
  type AlertReceiverForm,
  type AlertRouteForm,
  receiverProblem,
} from '@/domain/alertmanager'
import { alertmanagerConfigDefinition } from './AlertRulePage'
import { record, userFacingError } from '../shared'

interface ConfigFormValues {
  name: string
  receiverName: string
  routeReceiver: string
  channels: AlertReceiverForm[]
  route: AlertRouteForm
}

export function AlertmanagerConfigPage({ ctx: _ctx, platform }: { ctx: Context; platform: boolean }) {
  const scope = useScopeState()
  const queryClient = useQueryClient()
  const [cluster, setCluster] = useState(platform ? scope.cluster : scope.cluster)
  const [keyword, setKeyword] = useState('')
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<KubeResource>()
  const [form] = Form.useForm<ConfigFormValues>()
  const receiverNameValue = Form.useWatch('receiverName', form) || ''
  const clustersQuery = useQuery({
    queryKey: ['alertmanager-clusters'],
    queryFn: () => clusterApi.list({ prune: true }),
    enabled: platform,
  })
  const clusters = clustersQuery.data?.items || []
  const platformControlCluster = scope.clusters.find((item) => !item.isMemberCluster)?.clusterName || ''
  const targetCluster = cluster || (platform ? platformControlCluster : scope.cluster)
  // A rule belongs to the project, not to the space being viewed: reading it
  // from the selected space showed an empty list from one space and the rules
  // from another, in the same project.
  const project = scope.projects.find((item) => item.metadata.name === scope.project)
  const namespace = alertNamespace({ platform, projectNamespace: projectNamespaceOf(project), namespace: scope.namespace })
  const configsQuery = useQuery({
    queryKey: ['alertmanager-configs', targetCluster, namespace],
    queryFn: () =>
      resourceApi.list(
        alertmanagerConfigDefinition,
        { cluster: targetCluster, namespace },
        { pageNum: 1, pageSize: 1000 },
        { silent: true },
      ),
    enabled: Boolean(targetCluster && namespace),
  })
  const term = keyword.trim()
  const configs = (configsQuery.data?.items || []).filter((item) => item.metadata.name.toLowerCase().includes(term.toLowerCase()))
  const failedWithoutData = configsQuery.isError && !configsQuery.data
  const saveMutation = useMutation({
    mutationFn: async (values: ConfigFormValues) => {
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
          { spec: { route: spec.route, receivers: spec.receivers } },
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
    onSuccess: async () => {
      void message.success(editing ? '告警配置已更新' : '告警配置已创建')
      setOpen(false)
      form.resetFields()
      await queryClient.invalidateQueries({ queryKey: ['alertmanager-configs', targetCluster, namespace] })
    },
  })
  const deleteMutation = useMutation({
    mutationFn: (item: KubeResource) =>
      resourceApi.delete(alertmanagerConfigDefinition, { cluster: targetCluster, namespace, name: item.metadata.name }),
    onSuccess: async () => {
      void message.success('告警配置已删除')
      await queryClient.invalidateQueries({ queryKey: ['alertmanager-configs', targetCluster, namespace] })
    },
  })
  const edit = (item: KubeResource) => {
    setEditing(item)
    const spec = record(item.spec)
    const receivers = Array.isArray(spec.receivers) ? (spec.receivers as Record<string, any>[]) : []
    const route = record(spec.route)
    const routeReceiver = String(route.receiver || record(receivers[0]).name || '')
    const receiver = receivers.find((entry) => entry.name === routeReceiver) || receivers[0]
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
        matchers: Array.isArray(route.matchers) ? route.matchers.map(String) : [],
      },
    })
    setOpen(true)
  }
  const create = () => {
    setEditing(undefined)
    form.resetFields()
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
  const columns: TableColumnsType<KubeResource> = [
    { title: '配置名称', key: 'name', minWidth: 200, render: (_value, item) => <strong>{item.metadata.name}</strong> },
    { title: '默认接收人', key: 'receiver', render: (_value, item) => String(record(record(item.spec).route).receiver || '—') },
    {
      title: '接收人',
      key: 'receivers',
      render: (_value, item) => (
        <Space wrap>
          {(Array.isArray(record(item.spec).receivers) ? record(item.spec).receivers : []).map((receiver: unknown) => (
            <Tag key={String(record(receiver).name)}>{String(record(receiver).name || '—')}</Tag>
          ))}
        </Space>
      ),
    },
    { title: '集群', key: 'cluster', render: () => targetCluster },
    {
      title: '操作',
      key: 'actions',
      width: 150,
      render: (_value, item) => (
        <Space size={0}>
          <Button type="link" size="small" onClick={() => edit(item)}>
            编辑
          </Button>
          <Button
            type="link"
            danger
            size="small"
            onClick={() =>
              Modal.confirm({
                title: '删除告警配置',
                content: `确认删除“${item.metadata.name}”吗？`,
                okText: '确认删除',
                okButtonProps: { danger: true },
                cancelText: '取消',
                onOk: () => deleteMutation.mutateAsync(item),
              })
            }
          >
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
        description={`${alertNamespaceHint(namespace || '当前空间', platform)}。管理其中的告警路由与接收人。`}
        actions={
          <>
            {platform ? (
              <Select
                className="min-w-[190px]"
                value={targetCluster || undefined}
                placeholder="选择集群"
                options={clusters.map((item) => clusterTargetOption(item, item.clusterDisplayName || item.clusterName))}
                onChange={setCluster}
                popupMatchSelectWidth={false}
              />
            ) : null}
            <Button icon={<RefreshCw size={14} />} loading={configsQuery.isFetching} onClick={() => void configsQuery.refetch()}>
              刷新
            </Button>
            <Button type="primary" icon={<Plus size={14} />} disabled={!targetCluster} onClick={create}>
              新增告警配置
            </Button>
          </>
        }
      />
      {configsQuery.isError && configsQuery.data ? (
        <div className="mb-3">
          <ErrorState
            title="告警配置读取失败"
            description={userFacingError(configsQuery.error)}
            onRetry={() => void configsQuery.refetch()}
          />
        </div>
      ) : null}
      <Panel>
        <PanelToolbar
          start={
            <div className="w-[min(320px,48vw)]">
              <Input
                prefix={<Search size={14} />}
                placeholder="搜索配置名称"
                value={keyword}
                onChange={(event) => setKeyword(event.target.value)}
              />
            </div>
          }
          end={
            <>
              <Bell size={14} />
              <Typography.Text type="secondary">{configs.length} 个告警配置</Typography.Text>
            </>
          }
        />
        <Table
          rowKey={(item) => item.metadata.uid || item.metadata.name}
          loading={configsQuery.isLoading}
          columns={columns}
          dataSource={configs}
          scroll={{ x: 820 }}
          pagination={{ pageSize: 10, hideOnSinglePage: true }}
          locale={{
            emptyText: failedWithoutData ? (
              <ErrorState
                title="告警配置加载失败"
                description={userFacingError(configsQuery.error)}
                onRetry={() => void configsQuery.refetch()}
              />
            ) : term ? (
              <EmptyState
                text="没有匹配的告警配置"
                hint={`未找到与“${term}”匹配的配置名称。`}
                action={<Button onClick={() => setKeyword('')}>清空筛选</Button>}
              />
            ) : (
              <EmptyState text="暂无告警配置" hint={targetCluster ? '新增告警配置后，可在此管理路由与接收人。' : '请先选择集群。'} />
            ),
          }}
        />
      </Panel>
      <Modal
        open={open}
        title={editing ? '编辑告警配置' : '新增告警配置'}
        width="min(860px, 96vw)"
        okText="保存配置"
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
        <Form
          form={form}
          layout="vertical"
          onFinish={(values) => saveMutation.mutate(values)}
          onValuesChange={(changed) => {
            if (changed.receiverName !== undefined) form.setFieldsValue({ routeReceiver: changed.receiverName })
          }}
        >
          <FieldGrid>
            <Form.Item
              name="name"
              label="配置名称"
              rules={[
                { required: true, message: '请输入配置名称' },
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
          <Collapse
            size="small"
            className="mb-3"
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
              <Space orientation="vertical" className="w-full">
                {fields.map((field, index) => (
                  <Panel key={field.key}>
                    <PanelToolbar
                      start={<Typography.Text strong>通知渠道 {index + 1}</Typography.Text>}
                      end={
                        <Button type="text" danger icon={<Trash2 size={13} />} onClick={() => remove(field.name)}>
                          移除
                        </Button>
                      }
                    />
                    <PanelBody>
                      <FieldGrid>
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
                                  <Form.Item name={[field.name, 'secretName']} label="凭据 Secret 名称（apiSecret）">
                                    <Input placeholder="留空则直接使用上面的字段" />
                                  </Form.Item>
                                  <Form.Item name={[field.name, 'secretKey']} label="凭据 Secret 键">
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
                                  <Form.Item name={[field.name, 'authPassword']} label="SMTP 密码">
                                    <Input.Password />
                                  </Form.Item>
                                  <Form.Item name={[field.name, 'secretName']} label="凭据 Secret 名称（authSecret）">
                                    <Input placeholder="留空则直接使用上面的字段" />
                                  </Form.Item>
                                  <Form.Item name={[field.name, 'secretKey']} label="凭据 Secret 键">
                                    <Input />
                                  </Form.Item>
                                </>
                              )
                            return (
                              <>
                                <Form.Item name={[field.name, 'url']} label="Webhook URL" className="col-span-full">
                                  <Input placeholder="https://hooks.example.com/alert" />
                                </Form.Item>
                                <Form.Item name={[field.name, 'maxAlerts']} label="最大告警数">
                                  <InputNumber min={0} className="w-full" />
                                </Form.Item>
                              </>
                            )
                          }}
                        </Form.Item>
                      </FieldGrid>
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
                    message="至少添加一个通知渠道"
                    description="没有渠道的告警配置不会发出任何通知；补全渠道后才能保存。"
                  />
                )}
              </Space>
            )}
          </Form.List>
        </Form>
      </Modal>
    </div>
  )
}
