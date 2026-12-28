import { useMessage } from '@/shell/i18n/messages'
import { quotaSummaryText } from '@/domain/governance'
import type { Context } from '@deepseek-ai/cordis'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Form, Input, InputNumber, Modal, Select, Table, Typography, message } from 'antd'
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
import { useCompactLayout } from '@/shell/use-media-query'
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
  return quota ? quotaSummaryText(hard) : '—'
}

function QuotaName({ name, id }: { name: string; id: string }) {
  return (
    <div className="min-w-0 [overflow-wrap:anywhere]">
      <strong className="block">{name}</strong>
      {name !== id ? <Typography.Text type="secondary">{id}</Typography.Text> : null}
    </div>
  )
}

function QuotaUsage({ quota }: { quota?: KubeResource }) {
  const msg = useMessage()

  const usage = quotaUsageRows(quota)
  if (!usage.length) return <Typography.Text type="secondary">{quota ? msg('控制器还没有写入用量') : '—'}</Typography.Text>
  const tight = usage.filter((entry) => quotaTight(entry))
  return (
    <div className="grid gap-1">
      {usage.map((entry) => (
        <span key={entry.key}>
          <Typography.Text type="secondary">
            {entry.label}
            {msg('：')}
          </Typography.Text>
          <Typography.Text className="font-mono" type={quotaTight(entry) ? 'danger' : undefined}>
            {entry.used === null ? msg('上限 {{0}} · 用量尚未上报', record(record(quota?.spec).hard)[entry.key]) : entry.text}
          </Typography.Text>
        </span>
      ))}
      {tight.length ? (
        <Typography.Text type="danger" className="text-xs">
          {msg('{{0}} 已接近上限，再扩容前先调整配额。', tight.map((entry) => entry.label).join(msg('、')))}
        </Typography.Text>
      ) : null}
    </div>
  )
}

export function QuotaManagePage({ ctx }: { ctx: Context }) {
  const msg = useMessage()

  const compact = useCompactLayout(900)
  const stacked = useCompactLayout(280)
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
      if (!editing) throw new Error(msg('未选择配额'))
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
      void message.success(msg('租户配额已保存'))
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
  const state = (row: QuotaRow) => (
    <StatusBadge tone={row.quota ? 'success' : 'neutral'}>{row.quota ? msg('已配置') : msg('未配置')}</StatusBadge>
  )
  const action = (row: QuotaRow) => (
    <Button type="link" className="!px-0" icon={<Pencil size={13} />} onClick={() => edit(row)}>
      {row.quota ? msg('调整配额') : msg('配置配额')}
    </Button>
  )
  const columns: TableColumnsType<QuotaRow> = compact
    ? [
        {
          key: 'quota',
          render: (_, row) => (
            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 [overflow-wrap:anywhere]">
              <QuotaName name={row.tenantName} id={row.tenant} />
              <div className="justify-self-end">{state(row)}</div>
              <div className="text-ink-weak">
                {msg('集群')} {row.clusterName}
                {row.clusterName !== row.cluster && <span className="block">{row.cluster}</span>}
              </div>
              {action(row)}
              {row.quota ? (
                <div className="col-span-full grid gap-1">
                  <div className="text-xs text-ink-weak">{quotaSummary(row.quota)}</div>
                  <QuotaUsage quota={row.quota} />
                </div>
              ) : null}
            </div>
          ),
        },
      ]
    : [
        { title: msg('租户'), key: 'tenant', width: '16%', render: (_, row) => <QuotaName name={row.tenantName} id={row.tenant} /> },
        { title: msg('集群'), key: 'cluster', width: '16%', render: (_, row) => <QuotaName name={row.clusterName} id={row.cluster} /> },
        { title: msg('状态'), key: 'state', width: 100, render: (_, row) => state(row) },
        { title: msg('配额摘要'), key: 'summary', width: '23%', render: (_, row) => quotaSummary(row.quota) },
        { title: msg('用量'), key: 'usage', render: (_, row) => <QuotaUsage quota={row.quota} /> },
        { title: msg('操作'), key: 'actions', width: 112, render: (_, row) => action(row) },
      ]

  return (
    <div>
      <PageHeader
        breadcrumbs={[msg('平台治理'), msg('资源管理')]}
        title={msg('租户配额')}
        description={msg('查看并调整各租户在业务集群中的 CPU、内存、GPU 与存储配额。')}
        actions={
          <Button
            icon={<RefreshCw size={14} />}
            loading={quotasQuery.isFetching || clustersQuery.isFetching}
            onClick={() => void Promise.all([quotasQuery.refetch(), clustersQuery.refetch()])}
          >
            {msg('刷新')}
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
          className={compact ? '!grid grid-cols-1' : undefined}
          start={
            <div
              className={
                stacked
                  ? 'grid w-full min-w-0 grid-cols-1 gap-2'
                  : compact
                    ? 'grid w-full min-w-0 grid-cols-2 gap-2'
                    : 'grid grid-cols-[160px_160px_320px] gap-2'
              }
            >
              <Select
                aria-label={msg('按租户筛选')}
                className="min-w-0"
                allowClear
                value={tenantFilter || undefined}
                placeholder={msg('全部租户')}
                options={tenants.map((tenant) => ({
                  label: String(record(tenant.spec).displayName || tenant.metadata.name),
                  value: tenant.metadata.name,
                }))}
                onChange={(value) => setTenantFilter(value || '')}
              />
              <Select
                aria-label={msg('按集群筛选')}
                className="min-w-0"
                allowClear
                value={clusterFilter || undefined}
                placeholder={msg('全部集群')}
                options={clusters.map((cluster) => clusterTargetOption(cluster, clusterName(cluster)))}
                onChange={(value) => setClusterFilter(value || '')}
                popupMatchSelectWidth={false}
              />
              <div className={compact ? 'col-span-full' : undefined}>
                <Input
                  prefix={<Search size={14} />}
                  placeholder={msg('搜索租户或集群')}
                  value={keyword}
                  onChange={(event) => setKeyword(event.target.value)}
                />
              </div>
            </div>
          }
          end={
            <Typography.Text type="secondary">
              {filtered.filter((row) => row.quota).length} / {filtered.length} {msg('已配置')}
            </Typography.Text>
          }
        />
        <Table
          rowKey="key"
          loading={quotasQuery.isLoading || tenantsQuery.isLoading}
          columns={columns}
          dataSource={filtered}
          tableLayout="fixed"
          className="[overflow-wrap:anywhere]"
          showHeader={!compact}
          pagination={{ pageSize: 10, hideOnSinglePage: true, simple: compact, showSizeChanger: false }}
        />
      </Panel>
      <Modal
        open={open}
        title={editing?.quota ? msg('调整租户配额') : msg('配置租户配额')}
        width="min(720px, 95vw)"
        okText={msg('保存配额')}
        cancelText={msg('取消')}
        confirmLoading={saveMutation.isPending}
        destroyOnHidden
        onCancel={() => setOpen(false)}
        onOk={() => form.submit()}
      >
        {editing?.quota && (
          <div className="mb-3">
            <div>
              {msg('期望值 ·')} {quotaSummary(editing.quota)}
            </div>
            <div>
              {msg('控制器生效值 ·')}{' '}
              {record(editing.quota.status).hard ? quotaSummaryText(record(record(editing.quota.status).hard)) : msg('尚未上报')}
            </div>
            <Typography.Text type="secondary">{msg('表单以期望值为准。生效值不同表示仍待同步，请在保存后刷新核对。')}</Typography.Text>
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
              ['requestsMemory', msg('内存 Request（GiB）')],
              ['limitsMemory', msg('内存 Limit（GiB）')],
              ['requestsGpu', msg('GPU Request（卡）')],
              ['limitsGpu', msg('GPU Limit（卡）')],
              ['requestsStorage', msg('存储 Request（GiB）')],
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
