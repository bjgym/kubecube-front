import { quotaSummaryText } from '@/domain/governance'
import type { Context } from '@deepseek-ai/cordis'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Form, Input, InputNumber, Modal, Select, Space, Table, Typography, message } from 'antd'
import type { TableColumnsType } from 'antd'
import { Pencil, RefreshCw, Search } from 'lucide-react'
import { useState } from 'react'
import { clusterApi } from '@/api/cluster'
import { scopeApi } from '@/api/scope'
import { clusterTargetOption } from '@/domain/cluster-target'
import { quantityForForm, quantityFromForm } from '@/domain/kube-quantity'
import { quotaTight, quotaUsageRows } from '@/domain/quota-usage'
import { PageHeader } from '@/shell/components/PageHeader'
import { ErrorState, StatusBadge } from '@/shell/components/feedback.tsx'
import { FieldGrid, Panel, PanelToolbar } from '@/shell/components/primitives.tsx'
import type { ClusterInfo, KubeResource } from '@/types/api'
import { record, userFacingError } from '../shared'

// A field is empty when the stored quantity could not be read; an empty field
// must not be turned into a zero limit on save.
interface QuotaForm {
  requestsCpu?: number
  limitsCpu?: number
  requestsMemory?: number
  limitsMemory?: number
  requestsGpu?: number
  limitsGpu?: number
  requestsStorage?: number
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

function hardValues(form: QuotaForm): Record<string, string> {
  // Each field keeps its own unit: CPU in cores, memory and storage in Gi, a
  // device count as a count. Writing the form's number into the wrong unit is
  // how a quota becomes a thousandfold grant or a thousandfold denial. A field
  // left empty is omitted, not written as a zero limit.
  const fields: Record<string, [number | string | undefined, 'cpu' | 'memory' | 'count']> = {
    'requests.cpu': [form.requestsCpu, 'cpu'],
    'limits.cpu': [form.limitsCpu, 'cpu'],
    'requests.memory': [form.requestsMemory, 'memory'],
    'limits.memory': [form.limitsMemory, 'memory'],
    'requests.nvidia.com/gpu': [form.requestsGpu, 'count'],
    'limits.nvidia.com/gpu': [form.limitsGpu, 'count'],
    'requests.storage': [form.requestsStorage, 'memory'],
  }
  const hard: Record<string, string> = {}
  for (const [key, [value, family]] of Object.entries(fields)) {
    const quantity = quantityFromForm(value, family)
    if (quantity !== null) hard[key] = quantity
  }
  return hard
}

function quotaSummary(quota?: KubeResource): string {
  const hard = record(record(quota?.spec).hard)
  return quota ? quotaSummaryText(hard) : '未设置配额'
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
    const hard = record(record(row.quota?.spec).hard)
    form.setFieldsValue({
      // A quantity the console cannot read stays empty rather than becoming a
      // zero limit the next save would write back.
      requestsCpu: quantityForForm(hard['requests.cpu'], 'cpu') ?? undefined,
      limitsCpu: quantityForForm(hard['limits.cpu'], 'cpu') ?? undefined,
      requestsMemory: quantityForForm(hard['requests.memory'], 'memory') ?? undefined,
      limitsMemory: quantityForForm(hard['limits.memory'], 'memory') ?? undefined,
      requestsGpu: quantityForForm(hard['requests.nvidia.com/gpu'], 'count') ?? undefined,
      limitsGpu: quantityForForm(hard['limits.nvidia.com/gpu'], 'count') ?? undefined,
      requestsStorage: quantityForForm(hard['requests.storage'], 'memory') ?? undefined,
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
      render: (_value, row) => <StatusBadge tone={row.quota ? 'success' : 'neutral'}>{row.quota ? '已配置' : '未配置'}</StatusBadge>,
    },
    { title: '配额摘要', key: 'summary', minWidth: 300, render: (_value, row) => quotaSummary(row.quota) },
    {
      title: '用量',
      key: 'usage',
      minWidth: 300,
      // The hard limits alone cannot answer "is this tenant about to run out",
      // which is the reason an operator opens this page.
      render: (_value, row) => {
        const usage = quotaUsageRows(row.quota)
        if (!usage.length) {
          return <Typography.Text type="secondary">{row.quota ? '控制器还没有写入用量' : '未配置配额'}</Typography.Text>
        }
        const tight = usage.filter((entry) => quotaTight(entry))
        return (
          <div className="grid gap-1">
            {usage.map((entry) => (
              <span key={entry.key}>
                <Typography.Text type="secondary">{entry.label}：</Typography.Text>
                <Typography.Text className="font-mono" type={quotaTight(entry) ? 'danger' : undefined}>
                  {entry.text}
                </Typography.Text>
              </span>
            ))}
            {tight.length ? (
              <Typography.Text type="danger" className="text-xs">
                {tight.map((entry) => entry.label).join('、')} 已接近上限，再扩容前先调整配额。
              </Typography.Text>
            ) : null}
          </div>
        )
      },
    },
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
                options={clusters.map((cluster) => clusterTargetOption(cluster, clusterName(cluster)))}
                onChange={(value) => setClusterFilter(value || '')}
                popupMatchSelectWidth={false}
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
        {editing?.quota && (
          <div className="mb-3">
            <div>期望值 · {quotaSummary(editing.quota)}</div>
            <div>
              控制器生效值 · {record(editing.quota.status).hard ? quotaSummaryText(record(record(editing.quota.status).hard)) : '尚未上报'}
            </div>
            <Typography.Text type="secondary">表单以期望值为准。生效值不同表示仍待同步，请在保存后刷新核对。</Typography.Text>
          </div>
        )}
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
