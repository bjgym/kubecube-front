import type { Context } from '@deepseek-ai/cordis'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Form, Input, InputNumber, Modal, Select, Space, Switch, Table, Tag, Typography, message } from 'antd'
import type { TableColumnsType } from 'antd'
import { Bell, Plus, RefreshCw, Search, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { clusterApi } from '@/api/cluster'
import { resourceApi } from '@/api/resource'
import { PageHeader } from '@/shell/components/PageHeader'
import { useScopeState } from '@/shell/scope-service'
import type { KubeResource } from '@/types/api'
import { newAlertReceiver, buildAlertReceiver, type AlertReceiverForm } from '@/domain/alertmanager'
import { alertmanagerConfigDefinition } from './AlertRulePage'
import { record, userFacingError } from '../shared'

interface ConfigFormValues {
  name: string
  receiverName: string
  routeReceiver: string
  channels: AlertReceiverForm[]
}

export function AlertmanagerConfigPage({ ctx: _ctx, platform }: { ctx: Context; platform: boolean }) {
  const scope = useScopeState()
  const queryClient = useQueryClient()
  const [cluster, setCluster] = useState(platform ? scope.cluster : scope.cluster)
  const [keyword, setKeyword] = useState('')
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<KubeResource>()
  const [form] = Form.useForm<ConfigFormValues>()
  const clustersQuery = useQuery({
    queryKey: ['alertmanager-clusters'],
    queryFn: () => clusterApi.list({ prune: true }),
    enabled: platform,
  })
  const clusters = clustersQuery.data?.items || []
  const platformControlCluster = scope.clusters.find((item) => !item.isMemberCluster)?.clusterName || ''
  const targetCluster = cluster || (platform ? platformControlCluster : scope.cluster)
  const namespace = platform ? 'kubecube-monitoring' : scope.namespace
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
  const configs = (configsQuery.data?.items || []).filter((item) => item.metadata.name.toLowerCase().includes(keyword.trim().toLowerCase()))
  const saveMutation = useMutation({
    mutationFn: async (values: ConfigFormValues) => {
      const receiver = buildAlertReceiver(values.channels, values.receiverName)
      const spec = {
        route: { receiver: values.routeReceiver || values.receiverName },
        receivers: [receiver],
      }
      if (editing)
        return resourceApi.patch(
          alertmanagerConfigDefinition,
          { cluster: targetCluster, namespace, name: editing.metadata.name },
          { spec },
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
    const receiver = record(Array.isArray(record(item.spec).receivers) ? record(item.spec).receivers[0] : undefined)
    form.setFieldsValue({
      name: item.metadata.name,
      receiverName: String(receiver.name || 'platform-default'),
      routeReceiver: String(record(record(item.spec).route).receiver || receiver.name || ''),
      channels: [newAlertReceiver('webhook')],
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
    })
    setOpen(true)
  }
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
        description={`管理 ${namespace || '当前空间'} 中的 AlertmanagerConfig 路由与接收人。`}
        actions={
          <>
            {platform ? (
              <Select
                className="min-w-[190px]"
                value={targetCluster || undefined}
                placeholder="选择集群"
                options={clusters.map((item) => ({ label: item.clusterDisplayName || item.clusterName, value: item.clusterName }))}
                onChange={setCluster}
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
      {configsQuery.isError ? <Alert className="mb-3" type="error" showIcon message={userFacingError(configsQuery.error)} /> : null}
      <section className="console-panel">
        <div className="console-toolbar">
          <Input
            className="console-search"
            prefix={<Search size={14} />}
            placeholder="搜索配置名称"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
          />
          <Space>
            <Bell size={14} />
            <Typography.Text type="secondary">{configs.length} 个告警配置</Typography.Text>
          </Space>
        </div>
        <Table
          rowKey={(item) => item.metadata.uid || item.metadata.name}
          loading={configsQuery.isLoading}
          columns={columns}
          dataSource={configs}
          scroll={{ x: 820 }}
          pagination={{ pageSize: 10, hideOnSinglePage: true }}
          locale={{ emptyText: keyword ? '没有匹配的告警配置' : '暂无告警配置' }}
        />
      </section>
      <Modal
        open={open}
        title={editing ? '编辑告警配置' : '新增告警配置'}
        width="min(860px, 96vw)"
        okText="保存配置"
        cancelText="取消"
        confirmLoading={saveMutation.isPending}
        destroyOnHidden
        onCancel={() => setOpen(false)}
        onOk={() => form.submit()}
      >
        <Form form={form} layout="vertical" onFinish={(values) => saveMutation.mutate(values)}>
          <div className="console-form-grid">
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
              <Input />
            </Form.Item>
            <Form.Item name="routeReceiver" label="默认路由接收人" rules={[{ required: true, message: '请选择路由接收人' }]}>
              <Input />
            </Form.Item>
          </div>
          <Form.List name="channels">
            {(fields, { add, remove }) => (
              <Space orientation="vertical" className="w-full">
                {fields.map((field, index) => (
                  <div key={field.key} className="console-panel console-panel-body">
                    <div className="mb-3 flex items-center justify-between">
                      <Typography.Text strong>通知渠道 {index + 1}</Typography.Text>
                      <Button type="text" danger icon={<Trash2 size={13} />} onClick={() => remove(field.name)}>
                        移除
                      </Button>
                    </div>
                    <div className="console-form-grid">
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
                      <Form.Item name={[field.name, 'toUser']} label="企业微信成员">
                        <Input />
                      </Form.Item>
                      <Form.Item name={[field.name, 'to']} label="邮件收件人">
                        <Input />
                      </Form.Item>
                      <Form.Item name={[field.name, 'url']} label="Webhook URL" className="console-form-field-full">
                        <Input />
                      </Form.Item>
                      <Form.Item name={[field.name, 'maxAlerts']} label="最大告警数">
                        <InputNumber min={0} className="w-full" />
                      </Form.Item>
                    </div>
                  </div>
                ))}
                <Button type="dashed" icon={<Plus size={13} />} onClick={() => add(newAlertReceiver('webhook'))}>
                  添加通知渠道
                </Button>
              </Space>
            )}
          </Form.List>
        </Form>
      </Modal>
    </div>
  )
}
