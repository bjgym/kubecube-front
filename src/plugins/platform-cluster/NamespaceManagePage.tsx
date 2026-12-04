import type { Context } from '@deepseek-ai/cordis'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Form, Input, InputNumber, Modal, Select, Table, Tag, Typography, message } from 'antd'
import type { TableColumnsType } from 'antd'
import { Plus, RefreshCw, Search, Upload } from 'lucide-react'
import { useState } from 'react'
import { clusterApi, namespaceApi } from '@/api/cluster'
import { scopeApi } from '@/api/scope'
import { PageHeader } from '@/shell/components/PageHeader'
import type { ClusterInfo, KubeResource } from '@/types/api'
import { formatDate } from '@/utils/format'
import { record, userFacingError } from '../shared'
import { spaceRow, type SpaceRow } from './space-row'

interface SpaceForm {
  mode: 'create' | 'onboard'
  cluster: string
  namespace: string
  tenant: string
  project: string
  requestsCpu: number
  limitsCpu: number
  requestsMemory: number
  limitsMemory: number
  requestsStorage: number
}

function controlCluster(clusters: ClusterInfo[]): string {
  return clusters.find((cluster) => !cluster.isMemberCluster)?.clusterName || clusters[0]?.clusterName || ''
}

function clusterTitle(cluster: ClusterInfo): string {
  return cluster.clusterDisplayName || cluster.clusterName
}

function projectTenant(project: KubeResource): string {
  return String(project.metadata.labels?.['kubecube.io/tenant'] || record(project.spec).tenant || '')
}

function projectNamespace(project: KubeResource | undefined): string {
  return String(record(project?.spec).namespace || `kubecube-project-${project?.metadata.name || ''}`)
}

function quotaResource(cluster: string, namespace: string, tenant: string, project: string, values: SpaceForm) {
  return {
    apiVersion: 'v1',
    kind: 'ResourceQuota',
    metadata: {
      name: `${cluster}.${tenant}.${project}.${namespace}`,
      namespace,
      labels: {
        'kubecube.io/quota': `${cluster}.${tenant}`,
        'kubecube.io/cluster': cluster,
        'kubecube.io/tenant': tenant,
        'kubecube.io/project': project,
      },
    },
    spec: {
      hard: {
        'requests.cpu': String(values.requestsCpu || 0),
        'limits.cpu': String(values.limitsCpu || 0),
        'requests.memory': `${values.requestsMemory || 0}Gi`,
        'limits.memory': `${values.limitsMemory || 0}Gi`,
        'requests.storage': `${values.requestsStorage || 0}Gi`,
      },
    },
  }
}

export function NamespaceManagePage({ ctx }: { ctx: Context }) {
  const queryClient = useQueryClient()
  const [keyword, setKeyword] = useState('')
  const [selectedCluster, setSelectedCluster] = useState('')
  const [open, setOpen] = useState(false)
  const [form] = Form.useForm<SpaceForm>()
  const [formMode, setFormMode] = useState<'create' | 'onboard'>('create')
  const clustersQuery = useQuery({ queryKey: ['namespace-clusters'], queryFn: () => clusterApi.list({ prune: true }) })
  const clusters = clustersQuery.data?.items || []
  const control = controlCluster(clusters) || ctx.scope.controlCluster
  const tenantsQuery = useQuery({
    queryKey: ['namespace-tenants', control],
    queryFn: () => scopeApi.list(control, 'tenants', { pageNum: 1, pageSize: 1000 }),
    enabled: Boolean(control),
  })
  const projectsQuery = useQuery({
    queryKey: ['namespace-projects', control],
    queryFn: () => scopeApi.list(control, 'projects', { pageNum: 1, pageSize: 1000 }),
    enabled: Boolean(control),
  })
  const spacesQuery = useQuery({
    queryKey: ['managed-spaces', selectedCluster],
    queryFn: () => clusterApi.subnamespaces({ cluster: selectedCluster, pageNum: 1, pageSize: 10000 }),
    enabled: Boolean(selectedCluster),
  })
  const tenants = tenantsQuery.data?.items || []
  const projects = projectsQuery.data?.items || []
  const rows: SpaceRow[] = (spacesQuery.data?.items || [])
    .map(spaceRow)
    .filter((row) => Boolean(selectedCluster) && row.cluster === selectedCluster)
  const filtered = rows.filter((row) =>
    `${row.cluster} ${row.namespace} ${row.tenant} ${row.project}`.toLowerCase().includes(keyword.trim().toLowerCase()),
  )
  const selectedTenant = Form.useWatch('tenant', form)
  const tenantProjects = projects.filter((project) => projectTenant(project) === selectedTenant)
  const saveMutation = useMutation({
    mutationFn: async (values: SpaceForm) => {
      const project = projects.find((item) => item.metadata.name === values.project)
      const payload = {
        cluster: values.cluster,
        space: {
          metadata: {
            name: values.namespace.trim(),
            namespace: projectNamespace(project),
            labels: { 'kubecube.io/tenant': values.tenant, 'kubecube.io/project': values.project },
          },
        },
        resourceQuota: quotaResource(values.cluster, values.namespace.trim(), values.tenant, values.project, values),
      }
      return values.mode === 'onboard' ? clusterApi.onboardNamespace(payload) : namespaceApi.createQuota(payload)
    },
    onSuccess: async (_result, values) => {
      void message.success(values.mode === 'onboard' ? '空间已纳管' : '空间已创建')
      setOpen(false)
      form.resetFields()
      await queryClient.invalidateQueries({ queryKey: ['managed-spaces'] })
    },
  })
  const openCreate = (mode: 'create' | 'onboard', row?: SpaceRow) => {
    setFormMode(mode)
    form.resetFields()
    form.setFieldsValue({
      mode,
      cluster: row?.cluster || selectedCluster || clusters[0]?.clusterName,
      namespace: row?.namespace,
      tenant: row?.tenant || tenants[0]?.metadata.name,
      project: row?.project || projects[0]?.metadata.name,
      requestsCpu: 1,
      limitsCpu: 2,
      requestsMemory: 2,
      limitsMemory: 4,
      requestsStorage: 10,
    })
    setOpen(true)
  }
  const columns: TableColumnsType<SpaceRow> = [
    { title: '空间', key: 'namespace', minWidth: 180, fixed: 'left', render: (_value, row) => <strong>{row.namespace}</strong> },
    {
      title: '集群',
      key: 'cluster',
      minWidth: 170,
      render: (_value, row) =>
        clusters.find((cluster) => cluster.clusterName === row.cluster)
          ? clusterTitle(clusters.find((cluster) => cluster.clusterName === row.cluster)!)
          : row.cluster,
    },
    { title: '租户', key: 'tenant', width: 150, dataIndex: 'tenant' },
    { title: '项目', key: 'project', width: 150, dataIndex: 'project' },
    {
      title: '纳管状态',
      key: 'unmanaged',
      width: 110,
      render: (_value, row) => <Tag color={row.unmanaged ? 'gold' : 'green'}>{row.unmanaged ? '待纳管' : '已纳管'}</Tag>,
    },
    { title: '状态', key: 'status', width: 100, render: (_value, row) => <Tag>{row.status}</Tag> },
    { title: '创建时间', key: 'created', width: 170, render: (_value, row) => formatDate(row.creationTimestamp) },
    {
      title: '操作',
      key: 'actions',
      width: 110,
      render: (_value, row) =>
        row.unmanaged ? (
          <Button type="link" size="small" onClick={() => openCreate('onboard', row)}>
            纳管
          </Button>
        ) : null,
    },
  ]

  return (
    <div>
      <PageHeader
        breadcrumbs={['平台治理', '资源管理']}
        title="空间管理"
        description="创建空间与 ResourceQuota，或将已有 Kubernetes Namespace 纳入项目治理。"
        actions={
          <>
            <Button
              disabled={!selectedCluster}
              icon={<RefreshCw size={14} />}
              loading={spacesQuery.isFetching}
              onClick={() => void spacesQuery.refetch()}
            >
              刷新
            </Button>
            <Button icon={<Upload size={14} />} onClick={() => openCreate('onboard')}>
              纳管空间
            </Button>
            <Button type="primary" icon={<Plus size={14} />} onClick={() => openCreate('create')}>
              创建空间
            </Button>
          </>
        }
      />
      {spacesQuery.isError || clustersQuery.isError ? (
        <Alert className="mb-3" type="error" showIcon message={userFacingError(spacesQuery.error || clustersQuery.error)} />
      ) : null}
      <section className="console-panel">
        <div className="console-toolbar">
          <Select
            allowClear
            className="w-56"
            loading={clustersQuery.isLoading}
            options={clusters.map((cluster) => ({ value: cluster.clusterName, label: clusterTitle(cluster) }))}
            placeholder="选择集群"
            showSearch
            optionFilterProp="label"
            value={selectedCluster || undefined}
            onChange={(value) => setSelectedCluster(value || '')}
          />
          <Input
            allowClear
            className="console-search"
            prefix={<Search size={14} />}
            placeholder="搜索空间、集群、租户或项目"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
          />
          <Typography.Text type="secondary">共 {filtered.length} 个空间</Typography.Text>
        </div>
        <Table
          rowKey="key"
          loading={spacesQuery.isLoading}
          columns={columns}
          dataSource={filtered}
          locale={{ emptyText: selectedCluster ? '暂无空间' : '请选择集群' }}
          scroll={{ x: 1050 }}
          pagination={{ pageSize: 10, hideOnSinglePage: true }}
        />
      </section>
      <Modal
        open={open}
        title={formMode === 'onboard' ? '纳管已有空间' : '创建空间'}
        width="min(760px, 95vw)"
        okText={formMode === 'onboard' ? '确认纳管' : '创建空间'}
        cancelText="取消"
        confirmLoading={saveMutation.isPending}
        destroyOnHidden
        onCancel={() => setOpen(false)}
        onOk={() => form.submit()}
      >
        {formMode === 'onboard' ? (
          <Alert className="mb-4" type="warning" showIcon message="纳管后，空间内已有资源将纳入所选项目的权限与配额管理。" />
        ) : null}
        <Form form={form} layout="vertical" onFinish={(values) => saveMutation.mutate({ ...values, mode: formMode })}>
          <Form.Item name="mode" hidden>
            <Input />
          </Form.Item>
          <div className="console-form-grid">
            <Form.Item name="cluster" label="集群" rules={[{ required: true, message: '请选择集群' }]}>
              <Select showSearch options={clusters.map((cluster) => ({ label: clusterTitle(cluster), value: cluster.clusterName }))} />
            </Form.Item>
            <Form.Item
              name="namespace"
              label="空间名称"
              rules={[
                { required: true, message: '请输入空间名称' },
                { pattern: /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/, message: '空间名称格式不正确' },
              ]}
            >
              <Input disabled={formMode === 'onboard'} />
            </Form.Item>
            <Form.Item name="tenant" label="租户" rules={[{ required: true, message: '请选择租户' }]}>
              <Select
                showSearch
                options={tenants.map((tenant) => ({
                  label: String(record(tenant.spec).displayName || tenant.metadata.name),
                  value: tenant.metadata.name,
                }))}
              />
            </Form.Item>
            <Form.Item name="project" label="关联项目" rules={[{ required: true, message: '请选择项目' }]}>
              <Select
                showSearch
                options={tenantProjects.map((project) => ({
                  label: String(record(project.spec).displayName || project.metadata.name),
                  value: project.metadata.name,
                }))}
              />
            </Form.Item>
          </div>
          <div className="console-form-grid">
            {[
              ['requestsCpu', 'CPU Request'],
              ['limitsCpu', 'CPU Limit'],
              ['requestsMemory', '内存 Request（GiB）'],
              ['limitsMemory', '内存 Limit（GiB）'],
              ['requestsStorage', '存储 Request（GiB）'],
            ].map(([key, label]) => (
              <Form.Item key={key} name={key} label={label}>
                <InputNumber min={0} precision={2} className="w-full" />
              </Form.Item>
            ))}
          </div>
        </Form>
      </Modal>
    </div>
  )
}
