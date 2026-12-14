import type { Context } from '@deepseek-ai/cordis'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Form, Input, InputNumber, Modal, Select, Space, Table, Tag, Typography, message } from 'antd'
import type { TableColumnsType } from 'antd'
import { Pencil, RefreshCw, Search } from 'lucide-react'
import { useState } from 'react'
import { clusterApi } from '@/api/cluster'
import { scopeApi } from '@/api/scope'
import { PageHeader } from '@/shell/components/PageHeader'
import { ErrorState } from '@/shell/components/feedback.tsx'
import { FieldGrid, Panel, PanelToolbar } from '@/shell/components/primitives.tsx'
import type { ClusterInfo, KubeResource } from '@/types/api'
import { record, userFacingError } from '../shared'

interface QuotaForm {
  requestsCpu: number
  limitsCpu: number
  requestsMemory: number
  limitsMemory: number
  requestsGpu: number
  limitsGpu: number
  requestsStorage: number
}

interface QuotaRow {
  key: string
  tenant: string
  tenantName: string
  cluster: string
  clusterName: string
  quota?: KubeResource
}

function controlCluster(clusters: ClusterInfo[]): string {
  return clusters.find((cluster) => !cluster.isMemberCluster)?.clusterName || clusters[0]?.clusterName || ''
}

function clusterName(cluster: ClusterInfo): string {
  return cluster.clusterDisplayName || cluster.annotations?.['cluster.kubecube.io/cn-name'] || cluster.clusterName
}

function quantity(value: unknown): number {
  return Math.max(0, Number(String(value || '0').replace(/[^\d.]/g, '')) || 0)
}

function hardValues(form: QuotaForm): Record<string, string> {
  return {
    'requests.cpu': String(form.requestsCpu || 0),
    'limits.cpu': String(form.limitsCpu || 0),
    'requests.memory': `${form.requestsMemory || 0}Gi`,
    'limits.memory': `${form.limitsMemory || 0}Gi`,
    'requests.nvidia.com/gpu': String(form.requestsGpu || 0),
    'limits.nvidia.com/gpu': String(form.limitsGpu || 0),
    'requests.storage': `${form.requestsStorage || 0}Gi`,
  }
}

function quotaSummary(quota?: KubeResource): string {
  const hard = record(record(quota?.spec).hard)
  return `CPU ${hard['requests.cpu'] || '0'} / ${hard['limits.cpu'] || '0'} · 内存 ${hard['requests.memory'] || '0'} / ${hard['limits.memory'] || '0'}`
}

export function QuotaManagePage({ ctx }: { ctx: Context }) {
  const queryClient = useQueryClient()
  const [keyword, setKeyword] = useState('')
  const [tenantFilter, setTenantFilter] = useState('')
  const [clusterFilter, setClusterFilter] = useState('')
  const [editing, setEditing] = useState<QuotaRow>()
  const [open, setOpen] = useState(false)
  const [form] = Form.useForm<QuotaForm>()
  const clustersQuery = useQuery({ queryKey: ['quota-clusters'], queryFn: () => clusterApi.list({ prune: true }) })
  const clusters = clustersQuery.data?.items || []
  const control = controlCluster(clusters) || ctx.scope.controlCluster
  const tenantsQuery = useQuery({
    queryKey: ['quota-tenants', control],
    queryFn: () => scopeApi.list(control, 'tenants', { pageNum: 1, pageSize: 1000 }),
    enabled: Boolean(control),
  })
  const quotasQuery = useQuery({
    queryKey: ['quota-resources', control],
    queryFn: () => scopeApi.quotas(control),
    enabled: Boolean(control),
  })
  const tenants = tenantsQuery.data?.items || []
  const quotas = quotasQuery.data?.items || []
  const quotaMap = new Map(quotas.map((quota) => [quota.metadata.name, quota]))
  const rows: QuotaRow[] = tenants.flatMap((tenant) =>
    clusters.map((cluster) => {
      const key = `${cluster.clusterName}.${tenant.metadata.name}`
      return {
        key,
        tenant: tenant.metadata.name,
        tenantName: String(record(tenant.spec).displayName || tenant.metadata.name),
        cluster: cluster.clusterName,
        clusterName: clusterName(cluster),
        quota: quotaMap.get(key),
      }
    }),
  )
  const filtered = rows.filter(
    (row) =>
      (!tenantFilter || row.tenant === tenantFilter) &&
      (!clusterFilter || row.cluster === clusterFilter) &&
      `${row.tenantName} ${row.tenant} ${row.clusterName} ${row.cluster}`.toLowerCase().includes(keyword.trim().toLowerCase()),
  )
  const saveMutation = useMutation({
    mutationFn: async (values: QuotaForm) => {
      if (!editing) throw new Error('未选择配额')
      const hard = hardValues(values)
      if (editing.quota) return scopeApi.patchQuota(control, editing.quota.metadata.name, { spec: { hard } })
      return scopeApi.createQuota(control, {
        apiVersion: 'quota.kubecube.io/v1',
        kind: 'CubeResourceQuota',
        metadata: {
          name: editing.key,
          labels: { 'kubecube.io/cluster': editing.cluster, 'kubecube.io/tenant': editing.tenant },
          annotations: { 'kubecube.io/sync': 'true' },
        },
        spec: { hard, target: { name: editing.tenant, kind: 'Tenant' } },
      })
    },
    onSuccess: async () => {
      void message.success('租户配额已保存')
      setOpen(false)
      await queryClient.invalidateQueries({ queryKey: ['quota-resources', control] })
    },
  })
  const edit = (row: QuotaRow) => {
    setEditing(row)
    const hard = { ...record(record(row.quota?.spec).hard), ...record(record(row.quota?.status).hard) }
    form.setFieldsValue({
      requestsCpu: quantity(hard['requests.cpu']),
      limitsCpu: quantity(hard['limits.cpu']),
      requestsMemory: quantity(hard['requests.memory']),
      limitsMemory: quantity(hard['limits.memory']),
      requestsGpu: quantity(hard['requests.nvidia.com/gpu']),
      limitsGpu: quantity(hard['limits.nvidia.com/gpu']),
      requestsStorage: quantity(hard['requests.storage']),
    })
    setOpen(true)
  }
  const columns: TableColumnsType<QuotaRow> = [
    {
      title: '租户',
      key: 'tenant',
      minWidth: 180,
      render: (_value, row) => (
        <span>
          <strong className="block">{row.tenantName}</strong>
          <Typography.Text type="secondary">{row.tenant}</Typography.Text>
        </span>
      ),
    },
    {
      title: '集群',
      key: 'cluster',
      minWidth: 180,
      render: (_value, row) => (
        <span>
          <strong className="block">{row.clusterName}</strong>
          <Typography.Text type="secondary">{row.cluster}</Typography.Text>
        </span>
      ),
    },
    {
      title: '状态',
      key: 'state',
      width: 100,
      render: (_value, row) => <Tag color={row.quota ? 'green' : 'default'}>{row.quota ? '已配置' : '未配置'}</Tag>,
    },
    { title: '配额摘要', key: 'summary', minWidth: 300, render: (_value, row) => quotaSummary(row.quota) },
    {
      title: '操作',
      key: 'actions',
      width: 120,
      render: (_value, row) => (
        <Button type="link" icon={<Pencil size={13} />} onClick={() => edit(row)}>
          {row.quota ? '调整配额' : '配置配额'}
        </Button>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        breadcrumbs={['平台治理', '资源管理']}
        title="租户配额"
        description="查看并调整各租户在业务集群中的 CPU、内存、GPU 与存储配额。"
        actions={
          <Button
            icon={<RefreshCw size={14} />}
            loading={quotasQuery.isFetching || clustersQuery.isFetching}
            onClick={() => void Promise.all([quotasQuery.refetch(), clustersQuery.refetch()])}
          >
            刷新
          </Button>
        }
      />
      {quotasQuery.isError || clustersQuery.isError || tenantsQuery.isError ? (
        <div className="mb-3">
          <ErrorState
            description={userFacingError(quotasQuery.error || clustersQuery.error || tenantsQuery.error)}
            onRetry={() => void Promise.all([quotasQuery.refetch(), clustersQuery.refetch(), tenantsQuery.refetch()])}
          />
        </div>
      ) : null}
      <Panel>
        <PanelToolbar
          start={
            <Space wrap>
              <Select
                allowClear
                value={tenantFilter || undefined}
                placeholder="全部租户"
                options={tenants.map((tenant) => ({
                  label: String(record(tenant.spec).displayName || tenant.metadata.name),
                  value: tenant.metadata.name,
                }))}
                onChange={(value) => setTenantFilter(value || '')}
              />
              <Select
                allowClear
                value={clusterFilter || undefined}
                placeholder="全部集群"
                options={clusters.map((cluster) => ({ label: clusterName(cluster), value: cluster.clusterName }))}
                onChange={(value) => setClusterFilter(value || '')}
              />
              <div className="w-[min(320px,48vw)]">
                <Input
                  prefix={<Search size={14} />}
                  placeholder="搜索租户或集群"
                  value={keyword}
                  onChange={(event) => setKeyword(event.target.value)}
                />
              </div>
            </Space>
          }
          end={
            <Typography.Text type="secondary">
              {filtered.filter((row) => row.quota).length} / {filtered.length} 已配置
            </Typography.Text>
          }
        />
        <Table
          rowKey="key"
          loading={quotasQuery.isLoading || tenantsQuery.isLoading}
          columns={columns}
          dataSource={filtered}
          scroll={{ x: 900 }}
          pagination={{ pageSize: 10, hideOnSinglePage: true }}
        />
      </Panel>
      <Modal
        open={open}
        title={editing?.quota ? '调整租户配额' : '配置租户配额'}
        width="min(720px, 95vw)"
        okText="保存配额"
        cancelText="取消"
        confirmLoading={saveMutation.isPending}
        destroyOnHidden
        onCancel={() => setOpen(false)}
        onOk={() => form.submit()}
      >
        {editing ? (
          <Typography.Paragraph>
            {editing.tenantName} · {editing.clusterName}
          </Typography.Paragraph>
        ) : null}
        <Form form={form} layout="vertical" onFinish={(values) => saveMutation.mutate(values)}>
          <FieldGrid>
            {[
              ['requestsCpu', 'CPU Request（Cores）'],
              ['limitsCpu', 'CPU Limit（Cores）'],
              ['requestsMemory', '内存 Request（GiB）'],
              ['limitsMemory', '内存 Limit（GiB）'],
              ['requestsGpu', 'GPU Request（卡）'],
              ['limitsGpu', 'GPU Limit（卡）'],
              ['requestsStorage', '存储 Request（GiB）'],
            ].map(([key, label]) => (
              <Form.Item key={key} name={key} label={label}>
                <InputNumber min={0} precision={key.includes('Gpu') ? 0 : 2} className="w-full" />
              </Form.Item>
            ))}
          </FieldGrid>
        </Form>
      </Modal>
    </div>
  )
}
