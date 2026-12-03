import type { Context } from '@deepseek-ai/cordis'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Form, Input, Modal, Select, Table, Tag, Typography, Upload as AntdUpload, message } from 'antd'
import type { TableColumnsType } from 'antd'
import { Network, Plus, RefreshCw, Search, Server, Upload as UploadIcon } from 'lucide-react'
import { useState } from 'react'
import { clusterApi } from '@/api/cluster'
import { PageHeader } from '@/shell/components/PageHeader'
import { StatusBadge } from '@/shell/components/StatusBadge'
import type { ClusterInfo } from '@/types/api'
import { record, userFacingError } from '../shared'

interface ClusterForm {
  clusterDisplayName: string
  clusterName: string
  description?: string
  networkType: string
  kubeConfig: string
}

function clusterTitle(cluster: ClusterInfo): string {
  return cluster.clusterDisplayName || cluster.annotations?.['cluster.kubecube.io/cn-name'] || cluster.clusterName
}

function statusLabel(status?: string): string {
  return (
    ({ normal: '正常', abnormal: '异常', processing: '接入中', deleting: '删除中' } as Record<string, string>)[status || ''] ||
    status ||
    '未知'
  )
}

function networkType(cluster: ClusterInfo): string {
  return String(record(cluster).networkType || record(record(cluster.spec).network).type || '—')
}

function kubernetesVersion(cluster: ClusterInfo): string {
  return String(record(cluster).kubernetesVersion || record(cluster).version || record(record(cluster.spec).version).kubernetes || '—')
}

function roleLabel(cluster: ClusterInfo): string {
  return cluster.isMemberCluster ? '业务集群' : '管控集群'
}

function harbor(cluster: ClusterInfo): string {
  return String(record(cluster).harborAddress || record(record(cluster.spec).harbor).address || '—')
}

function encodeBase64(value: string): string {
  const bytes = new TextEncoder().encode(value)
  let binary = ''
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte)
  })
  return btoa(binary)
}

export function ClusterListPage({ ctx }: { ctx: Context }) {
  const queryClient = useQueryClient()
  const [keyword, setKeyword] = useState('')
  const [open, setOpen] = useState(false)
  const [form] = Form.useForm<ClusterForm>()
  const query = useQuery({ queryKey: ['platform-clusters'], queryFn: () => clusterApi.list(), placeholderData: keepPreviousData })
  const addMutation = useMutation({
    mutationFn: (values: ClusterForm) =>
      clusterApi.add({
        clusterDisplayName: values.clusterDisplayName.trim(),
        clusterName: values.clusterName.trim(),
        description: values.description || '',
        networkType: values.networkType,
        kubeConfig: encodeBase64(values.kubeConfig),
      }),
    onSuccess: async () => {
      void message.success('集群接入请求已提交')
      setOpen(false)
      form.resetFields()
      await queryClient.invalidateQueries({ queryKey: ['platform-clusters'] })
    },
  })
  const clusters = (query.data?.items || []).filter((cluster) =>
    `${cluster.clusterName} ${clusterTitle(cluster)} ${cluster.clusterDescription || ''}`
      .toLowerCase()
      .includes(keyword.trim().toLowerCase()),
  )
  const columns: TableColumnsType<ClusterInfo> = [
    {
      title: '集群名称',
      key: 'name',
      minWidth: 200,
      fixed: 'left',
      render: (_value, cluster) => (
        <Button
          type="link"
          className="!h-auto !p-0"
          onClick={() => void ctx.router.navigate(`/platform/cluster/${encodeURIComponent(cluster.clusterName)}/info${ctx.router.search}`)}
        >
          <span className="text-left">
            <strong className="block">{clusterTitle(cluster)}</strong>
            <Typography.Text type="secondary">{cluster.clusterName}</Typography.Text>
          </span>
        </Button>
      ),
    },
    {
      title: '状态',
      key: 'status',
      width: 100,
      render: (_value, cluster) => <StatusBadge status={cluster.status}>{statusLabel(cluster.status)}</StatusBadge>,
    },
    { title: '角色', key: 'role', width: 100, render: (_value, cluster) => <Tag>{roleLabel(cluster)}</Tag> },
    { title: '版本', key: 'version', width: 130, render: (_value, cluster) => kubernetesVersion(cluster) },
    { title: '网络', key: 'network', minWidth: 120, render: (_value, cluster) => networkType(cluster) },
    { title: 'Harbor', key: 'harbor', minWidth: 180, render: (_value, cluster) => harbor(cluster) },
    {
      title: '节点 / 空间',
      key: 'resources',
      width: 130,
      render: (_value, cluster) => `${cluster.nodeCount ?? '—'} / ${cluster.namespaceCount ?? '—'}`,
    },
  ]

  return (
    <div>
      <PageHeader
        breadcrumbs={['平台治理', '资源管理']}
        title="集群管理"
        description="查看已接入集群的状态、角色、版本与网络信息。"
        actions={
          <>
            <Button icon={<RefreshCw size={14} />} loading={query.isFetching} onClick={() => void query.refetch()}>
              刷新
            </Button>
            <Button type="primary" icon={<Plus size={14} />} onClick={() => setOpen(true)}>
              接入集群
            </Button>
          </>
        }
      />
      {query.isError ? (
        <Alert
          className="mb-3"
          type="error"
          showIcon
          message="集群列表刷新失败，当前仍显示上次成功加载的数据。"
          description={userFacingError(query.error)}
        />
      ) : null}
      <section className="console-panel">
        <div className="console-toolbar">
          <Input
            allowClear
            className="console-search"
            prefix={<Search size={14} />}
            placeholder="搜索集群名称或标识"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
          />
          <Typography.Text type="secondary">共 {clusters.length} 个集群</Typography.Text>
        </div>
        <Table
          rowKey="clusterName"
          loading={query.isLoading}
          columns={columns}
          dataSource={clusters}
          scroll={{ x: 1050 }}
          pagination={{ pageSize: 10, hideOnSinglePage: true }}
          locale={{ emptyText: keyword ? '没有匹配的集群' : '暂无集群' }}
        />
      </section>
      <Modal
        open={open}
        title="接入集群"
        width="min(680px, 94vw)"
        okText="提交接入"
        cancelText="取消"
        confirmLoading={addMutation.isPending}
        destroyOnHidden
        onCancel={() => setOpen(false)}
        onOk={() => form.submit()}
      >
        <Alert className="mb-4" type="info" showIcon message="添加前请确认目标集群网络可达，并准备具有集群管理权限的 KubeConfig。" />
        <Form form={form} layout="vertical" initialValues={{ networkType: 'cilium' }} onFinish={(values) => addMutation.mutate(values)}>
          <div className="console-form-grid">
            <Form.Item name="clusterDisplayName" label="集群名称" rules={[{ required: true, message: '请输入集群名称' }]}>
              <Input maxLength={100} prefix={<Server size={13} />} />
            </Form.Item>
            <Form.Item
              name="clusterName"
              label="集群标识"
              rules={[
                { required: true, message: '请输入集群标识' },
                { pattern: /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/, message: '请使用小写字母、数字或中划线' },
              ]}
            >
              <Input />
            </Form.Item>
          </div>
          <Form.Item name="description" label="描述">
            <Input maxLength={128} showCount />
          </Form.Item>
          <Form.Item name="networkType" label="网络类型" rules={[{ required: true, message: '请选择网络类型' }]}>
            <Select
              showSearch
              options={['cilium', 'calico', 'flannel', 'kube-ovn'].map((value) => ({ label: value, value }))}
              prefix={<Network size={13} />}
            />
          </Form.Item>
          <Form.Item name="kubeConfig" label="KubeConfig" rules={[{ required: true, message: '请输入 KubeConfig' }]}>
            <Input.TextArea rows={8} className="!font-[var(--font-num)]" placeholder="粘贴 KubeConfig 内容" />
          </Form.Item>
          <AntdUpload
            accept=".yaml,.yml,.conf,.config"
            showUploadList={false}
            beforeUpload={async (file) => {
              try {
                form.setFieldValue('kubeConfig', await file.text())
                void message.success('KubeConfig 已读取')
              } catch {
                void message.error('配置文件读取失败')
              }
              return false
            }}
          >
            <Button icon={<UploadIcon size={14} />}>选择配置文件</Button>
          </AntdUpload>
        </Form>
      </Modal>
    </div>
  )
}
