import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Form, Input, Modal, Select, Space, Table, Tag, Typography, message } from 'antd'
import { Plus, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import type { ResourceGroup } from '@/types/agent'
import type { AgentApi } from '@/api/agent'
import type { AgentScope } from '../AgentConsole'
import { userFacingError } from '../../shared'
import { formatDate } from '@/utils/format'

const groupPhaseColor: Record<string, string> = { Ready: 'green', Pending: 'gold', Degraded: 'red' }
const environmentLabel: Record<string, string> = { prod: '生产', staging: '预发', dev: '开发' }

interface GroupForm {
  name: string
  displayName?: string
  description?: string
  cluster: string
  defaultMode?: 'readonly' | 'sandbox'
}

/** 资源组：一个空间内被声明为 AI 会话作用范围的对象集合。 */
export function ResourceGroupsView({
  api,
  scope,
  onOpenGroup,
}: {
  api: AgentApi
  scope: AgentScope
  onOpenGroup: (group: ResourceGroup) => void
}) {
  const queryClient = useQueryClient()
  const [createOpen, setCreateOpen] = useState(false)
  const [form] = Form.useForm<GroupForm>()

  const groups = useQuery({
    queryKey: ['agent', 'groups', scope.namespace],
    queryFn: () => api.listResourceGroups(scope.namespace),
  })

  const refresh = () => void groups.refetch()

  const submit = async () => {
    try {
      const values = await form.validateFields()
      await api.createResourceGroup({
        namespace: scope.namespace,
        name: values.name,
        displayName: values.displayName,
        description: values.description,
        cluster: values.cluster || scope.cluster,
        defaultMode: values.defaultMode,
      })
      void message.success(`资源组 ${values.name} 已创建`)
      setCreateOpen(false)
      form.resetFields()
      void queryClient.invalidateQueries({ queryKey: ['agent', 'groups'] })
    } catch (error) {
      if (error && typeof error === 'object' && 'errorFields' in error) return
      void message.error(userFacingError(error))
    }
  }

  return (
    <div>
      <Space className="mb-3 w-full justify-between">
        <Typography.Text type="secondary">AI 会话只在资源组的授权范围内读取或沙箱验证；一个对象最多属于一个资源组。</Typography.Text>
        <Space>
          <Button icon={<RefreshCw size={14} />} onClick={refresh} loading={groups.isFetching}>
            刷新
          </Button>
          <Button type="primary" icon={<Plus size={14} />} data-test="create-resource-group" onClick={() => setCreateOpen(true)}>
            新建资源组
          </Button>
        </Space>
      </Space>
      {groups.isError ? (
        <Alert type="error" showIcon title="资源组列表加载失败" description={userFacingError(groups.error)} className="mb-3" />
      ) : null}
      <Table<ResourceGroup>
        rowKey={(group) => group.metadata.uid || group.metadata.name}
        loading={groups.isLoading}
        dataSource={groups.data?.items}
        pagination={false}
        size="small"
        locale={{ emptyText: '暂无资源组' }}
        onRow={(record) => ({ onClick: () => onOpenGroup(record), style: { cursor: 'pointer' } })}
        columns={[
          {
            title: '资源组',
            dataIndex: ['metadata', 'name'],
            render: (_, record) => (
              <div>
                <Button
                  type="link"
                  size="small"
                  className="!px-0"
                  data-test={`group-${record.metadata.name}`}
                  onClick={() => onOpenGroup(record)}
                >
                  {record.metadata.name}
                </Button>
                <div className="text-xs text-gray-500">{record.spec.displayName || record.spec.description || '—'}</div>
              </div>
            ),
          },
          {
            title: '集群 / 命名空间',
            key: 'location',
            render: (_, record) => (
              <span>
                <Typography.Text code>{record.spec.cluster}</Typography.Text>
                <span className="text-gray-500"> / {record.metadata.namespace}</span>
              </span>
            ),
          },
          {
            title: '阶段',
            key: 'phase',
            width: 100,
            render: (_, record) => (
              <Tag color={groupPhaseColor[record.status?.phase || ''] || 'default'}>{record.status?.phase || 'Pending'}</Tag>
            ),
          },
          { title: '环境', key: 'env', width: 90, render: (_, record) => environmentLabel[record.status?.environment || ''] || '—' },
          {
            title: '成员',
            key: 'members',
            render: (_, record) => (
              <span>
                声明 {record.status?.members?.declared ?? 0}
                <span className="text-gray-500"> · 派生 {record.status?.members?.derived ?? 0}</span>
                {record.status?.members?.unlabelledWarnings ? (
                  <Tag color="warning" className="ml-1">
                    {record.status.members.unlabelledWarnings} 个标签丢失
                  </Tag>
                ) : null}
              </span>
            ),
          },
          { title: '创建时间', key: 'created', width: 170, render: (_, record) => formatDate(record.metadata.creationTimestamp) },
        ]}
      />
      <Modal
        title="新建资源组"
        open={createOpen}
        onOk={submit}
        onCancel={() => setCreateOpen(false)}
        okText="创建"
        cancelText="取消"
        destroyOnHidden
        data-test="create-resource-group-modal"
      >
        <Alert
          type="info"
          showIcon
          className="mb-3"
          title="在当前工作空间创建"
          description={`资源组将创建于 ${scope.cluster} / ${scope.namespace}；要换位置请先用页面顶部的范围选择器切换工作空间。`}
        />
        <Form form={form} layout="vertical" initialValues={{ cluster: scope.cluster, defaultMode: 'readonly' }}>
          <Form.Item name="name" label="名称" rules={[{ required: true, message: '资源组名称不能为空' }]}>
            <Input placeholder="如 shop-web" />
          </Form.Item>
          <Form.Item name="displayName" label="显示名">
            <Input placeholder="如 在线商城" />
          </Form.Item>
          <Form.Item name="description" label="描述">
            <Input.TextArea rows={2} placeholder="这个资源组供什么会话使用" />
          </Form.Item>
          <Form.Item name="cluster" label="集群" rules={[{ required: true }]}>
            <Select options={scope.clusters} placeholder="选择集群" />
          </Form.Item>
          <Form.Item name="defaultMode" label="默认会话模式">
            <Select
              options={[
                { value: 'readonly', label: '只读（readonly）' },
                { value: 'sandbox', label: '沙箱（sandbox）' },
              ]}
            />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  )
}
