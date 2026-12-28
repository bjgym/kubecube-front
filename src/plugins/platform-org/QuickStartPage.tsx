import { useMessage } from '@/shell/i18n/messages'
import type { Context } from '@deepseek-ai/cordis'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Form, Input, InputNumber, Select, Space, Steps, Typography, message } from 'antd'
import { Check, ChevronLeft, ChevronRight, ExternalLink } from 'lucide-react'
import { scopeStep } from '@/domain/governance'
import { useEffect, useMemo, useState } from 'react'
import { userApi } from '@/api/auth'
import { clusterApi, namespaceApi } from '@/api/cluster'
import { scopeApi } from '@/api/scope'
import { name as resourceName, userOptions } from './member-row'
import { clusterTargetOption, clusterTargetUnavailable } from '@/domain/cluster-target'
import { PageHeader } from '@/shell/components/PageHeader'
import { ErrorState } from '@/shell/components/feedback.tsx'
import { FieldGrid, Panel, PanelBody, Section } from '@/shell/components/primitives.tsx'
import type { KubeResource } from '@/types/api'
import {
  mergeTenantQuotaHard,
  TENANT_QUOTA_FIELDS,
  tenantQuotaFormFromHard,
  tenantQuotaHelmName,
  tenantQuotaResource,
  type TenantQuotaForm,
} from '@/domain/tenant-quota'
import { record, userFacingError } from '../shared'
import { QUICK_START_QUOTA_DEFAULTS, quickStartQuotaProblem, quickStartQuotaResource } from '@/domain/quick-start-quota'

type StepKey = 'tenant' | 'tenantQuota' | 'project' | 'namespaceQuota' | 'member'

interface NamespaceQuotaForm {
  cpu: number
  memory: number
  storage: number
  /** GPU cards; a space that asks for none is not given a GPU limit at all. */
  gpu?: number
}

function displayName(resource: KubeResource | undefined): string {
  return String(record(resource?.spec).displayName || resourceName(resource))
}

function projectTenant(project: KubeResource): string {
  return String(project.metadata.labels?.['kubecube.io/tenant'] || record(project.spec).tenant || '')
}

export function QuickStartPage({ ctx }: { ctx: Context }) {
  const msg = useMessage()

  const queryClient = useQueryClient()
  const [active, setActive] = useState(0)
  const [completed, setCompleted] = useState<Record<string, boolean>>({})
  const [selectedTenant, setSelectedTenant] = useState('')
  const [selectedProject, setSelectedProject] = useState('')
  const [selectedCluster, setSelectedCluster] = useState('')
  const [tenantForm] = Form.useForm<{ name: string; displayName: string }>()
  const [tenantQuotaForm] = Form.useForm<TenantQuotaForm>()
  const [projectForm] = Form.useForm<{ tenant: string; name: string; displayName: string; description?: string }>()
  const [namespaceForm] = Form.useForm<{ cluster: string; namespace: string } & NamespaceQuotaForm>()
  const [memberForm] = Form.useForm<{ user: string; role: string }>()

  const clustersQuery = useQuery({ queryKey: ['quick-clusters'], queryFn: () => clusterApi.list({ prune: true }) })
  const clusters = clustersQuery.data?.items || []
  const control = ctx.scope.controlCluster || clusters.find((cluster) => !cluster.isMemberCluster)?.clusterName || ''
  const tenantsQuery = useQuery({
    queryKey: ['quick-tenants', control],
    queryFn: () => scopeApi.list(control, 'tenants', { pageNum: 1, pageSize: 1000 }),
    enabled: Boolean(control),
  })
  const projectsQuery = useQuery({
    queryKey: ['quick-projects', control],
    queryFn: () => scopeApi.list(control, 'projects', { pageNum: 1, pageSize: 1000 }),
    enabled: Boolean(control),
  })
  const usersQuery = useQuery({ queryKey: ['quick-users'], queryFn: () => userApi.list({ pageNum: 1, pageSize: 1000 }) })
  const rolesQuery = useQuery({ queryKey: ['quick-roles'], queryFn: () => userApi.clusterRoles('project') })

  const tenants = tenantsQuery.data?.items || []
  const projects = projectsQuery.data?.items || []
  const users = usersQuery.data?.items || []
  const roles = rolesQuery.data?.items || []
  const selectedTenantName = tenants.some((t) => resourceName(t) === selectedTenant) ? selectedTenant : ''
  const projectsInTenant = projects.filter((project) => projectTenant(project) === selectedTenantName)
  const selectedProjectName = projectsInTenant.some((p) => resourceName(p) === selectedProject) ? selectedProject : ''
  const memberClusters = clusters.filter((cluster) => cluster.isMemberCluster)
  const selectableMemberClusters = memberClusters.filter((cluster) => !clusterTargetUnavailable(cluster))
  const currentCluster = selectableMemberClusters.some((c) => c.clusterName === selectedCluster) ? selectedCluster : ''
  const pickTenant = (next: string) => {
    setSelectedTenant(next)
    setSelectedProject('')
    projectForm.setFieldValue('tenant', next)
    tenantQuotaForm.resetFields()
    memberForm.resetFields()
  }
  const targetKey = (key: StepKey, t = selectedTenantName, p = selectedProjectName, c = currentCluster) => scopeStep(key, t, p, c)
  const steps = useMemo(
    () => [
      { key: 'tenant' as const, title: msg('创建租户'), description: msg('建立组织与资源边界') },
      { key: 'tenantQuota' as const, title: msg('分配租户配额'), description: msg('为租户分配集群资源') },
      { key: 'project' as const, title: msg('创建项目'), description: msg('组织业务与研发团队') },
      { key: 'namespaceQuota' as const, title: msg('创建空间配额'), description: msg('创建空间与 ResourceQuota') },
      { key: 'member' as const, title: msg('绑定项目成员'), description: msg('授予项目角色') },
    ],
    [msg],
  )
  const current = steps[active]!

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['quick-tenants'] }),
      queryClient.invalidateQueries({ queryKey: ['quick-projects'] }),
      queryClient.invalidateQueries({ queryKey: ['quick-users'] }),
    ])
  }

  const complete = (key: StepKey, text: string, target = targetKey(key)) => {
    setCompleted((value) => ({ ...value, [target]: true }))
    void message.success(text)
  }

  const createTenant = async (values: { name: string; displayName: string }) => {
    try {
      await scopeApi.create(control, 'tenants', {
        apiVersion: 'tenant.kubecube.io/v1',
        kind: 'Tenant',
        metadata: { name: values.name.trim() },
        spec: { displayName: values.displayName.trim() },
      })
      pickTenant(values.name.trim())
      complete('tenant', msg('租户创建成功'), targetKey('tenant', values.name.trim()))
      setActive(1)
      tenantForm.resetFields()
      await refresh()
    } catch (error) {
      void message.error(userFacingError(error))
    }
  }

  const saveTenantQuota = async (values: TenantQuotaForm) => {
    try {
      if (!selectedTenantName || !currentCluster || !quotaQuery.isSuccess || quotaQuery.isFetching)
        throw new Error(msg('请先成功读取当前目标配额'))
      const name = tenantQuotaHelmName(currentCluster, selectedTenantName)
      // The patch lands on the object the form was opened on, not on the five
      // keys this form happens to show: a merge patch replaces `hard` whole, so
      // sending only those keys would drop every other limit the tenant has.
      const existing = (await scopeApi.quotas(control)).items.find((quota) => quota.metadata.name === name)
      if (existing) await scopeApi.patchQuota(control, name, { spec: { hard: mergeTenantQuotaHard(existing, values) } })
      else await scopeApi.createQuota(control, tenantQuotaResource(currentCluster, selectedTenantName, values))
      complete('tenantQuota', msg('租户配额已保存'))
    } catch (error) {
      void message.error(userFacingError(error))
    }
  }

  // The step edits an existing object, so it opens on what that object holds.
  // Backfilling is what makes the difference between "edit a quota" and "reset
  // every number to zero, which is what the empty form used to submit."
  const quotaQuery = useQuery({
    queryKey: ['quick-tenant-quota', control, currentCluster, selectedTenantName],
    queryFn: () => scopeApi.quotas(control),
    enabled: Boolean(control && currentCluster && selectedTenantName && current.key === 'tenantQuota'),
  })

  useEffect(() => {
    if (current.key !== 'tenantQuota' || !quotaQuery.data) return
    const existing = (quotaQuery.data.items || []).find(
      (quota) => quota.metadata.name === tenantQuotaHelmName(currentCluster, selectedTenantName),
    )
    tenantQuotaForm.setFieldsValue(tenantQuotaFormFromHard(record(record(existing?.spec).hard)))
  }, [current.key, currentCluster, quotaQuery.data, selectedTenantName, tenantQuotaForm])

  const createProject = async (values: { tenant: string; name: string; displayName: string; description?: string }) => {
    try {
      await scopeApi.create(control, 'projects', {
        apiVersion: 'tenant.kubecube.io/v1',
        kind: 'Project',
        metadata: { name: values.name.trim(), labels: { 'kubecube.io/tenant': values.tenant } },
        spec: { displayName: values.displayName.trim(), description: values.description || '' },
      })
      setSelectedTenant(values.tenant)
      setSelectedProject(values.name.trim())
      complete('project', msg('项目创建成功'), targetKey('project', values.tenant, values.name.trim()))
      projectForm.resetFields()
      await refresh()
    } catch (error) {
      void message.error(userFacingError(error))
    }
  }

  const createNamespace = async (values: { cluster: string; namespace: string } & NamespaceQuotaForm) => {
    // A space whose quota carries no CPU keys reads as "unlimited" to every
    // reader of the quota; the wizard asks for a number instead.
    const quotaProblem = quickStartQuotaProblem(values)
    if (quotaProblem) {
      void message.error(quotaProblem)
      return
    }
    try {
      const project = projectsInTenant.find((item) => resourceName(item) === selectedProjectName)
      if (!project) throw new Error(msg('请先选择项目'))
      const quotaName = `${values.cluster}.${selectedTenantName}.${selectedProjectName}.${values.namespace.trim()}`
      await namespaceApi.createQuota({
        cluster: values.cluster,
        space: {
          metadata: {
            name: values.namespace.trim(),
            namespace: String(record(project.spec).namespace || values.namespace.trim()),
            labels: { 'kubecube.io/tenant': selectedTenantName, 'kubecube.io/project': selectedProjectName },
          },
        },
        resourceQuota: quickStartQuotaResource({
          name: quotaName,
          namespace: values.namespace.trim(),
          cluster: values.cluster,
          tenant: selectedTenantName,
          project: selectedProjectName,
          form: { cpu: values.cpu, memory: values.memory, storage: values.storage, gpu: values.gpu },
        }),
      })
      setSelectedCluster(values.cluster)
      complete('namespaceQuota', msg('空间与配额创建成功'))
      namespaceForm.setFieldValue('namespace', '')
    } catch (error) {
      void message.error(userFacingError(error))
    }
  }

  const bindMember = async (values: { user: string; role: string }) => {
    try {
      const project = projectsInTenant.find((item) => resourceName(item) === selectedProjectName)
      if (!project) throw new Error(msg('请先选择项目'))
      const namespace = String(record(project.spec).namespace || `kubecube-project-${selectedProjectName}`)
      await userApi.createBinding({
        apiVersion: 'rbac.authorization.k8s.io/v1',
        kind: 'RoleBinding',
        metadata: {
          name: `${values.user}-in-${namespace}`,
          namespace,
          labels: { 'kubecube.io/rbac': 'true', 'kubecube.io/tenant': selectedTenantName, 'kubecube.io/project': selectedProjectName },
          annotations: { 'kubecube.io/sync': 'true' },
        },
        roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'ClusterRole', name: values.role },
        subjects: [{ kind: 'User', name: values.user }],
      })
      complete('member', msg('项目成员绑定成功'))
    } catch (error) {
      void message.error(userFacingError(error))
    }
  }

  const managementPath = () => {
    if (current.key === 'tenant') return '/platform/tenant/tenant'
    if (current.key === 'tenantQuota') return '/platform/quota'
    if (current.key === 'project') return '/platform/tenant/project'
    if (current.key === 'namespaceQuota') return '/platform/nsquota'
    return '/platform/member'
  }

  return (
    <div>
      <PageHeader
        breadcrumbs={[msg('平台治理'), msg('组织管理')]}
        title={msg('快速向导')}
        description={msg('按步骤完成租户、配额、项目、空间和项目成员配置。')}
        actions={
          <Button icon={<ExternalLink size={14} />} onClick={() => void ctx.router.navigate(managementPath())}>
            {msg('前往管理页')}
          </Button>
        }
      />
      {clustersQuery.isError || tenantsQuery.isError || projectsQuery.isError ? (
        <div className="mb-3">
          <ErrorState
            description={userFacingError(clustersQuery.error || tenantsQuery.error || projectsQuery.error)}
            onRetry={() => void Promise.all([clustersQuery.refetch(), tenantsQuery.refetch(), projectsQuery.refetch()])}
          />
        </div>
      ) : null}
      <Panel>
        <PanelBody>
          <Steps
            current={active}
            items={steps.map((step) => ({
              title: step.title,
              description: completed[targetKey(step.key)] ? msg('已完成') : step.description,
              status: completed[targetKey(step.key)] ? 'finish' : undefined,
            }))}
            onChange={(next) => {
              if (next > 0 && !selectedTenantName) {
                void message.warning(msg('请先创建或明确选择租户'))
                return
              }
              setActive(next)
            }}
          />
        </PanelBody>
      </Panel>
      <Panel className="mt-4">
        <PanelBody>
          <Alert
            className="!mb-3 [overflow-wrap:anywhere]"
            type="info"
            showIcon
            message={
              <div className="flex flex-wrap gap-x-4 max-sm:flex-col">
                <span>
                  {msg('租户')} {selectedTenantName || msg('未选择')}
                </span>
                <span>
                  {msg('集群')} {currentCluster || msg('未选择')}
                </span>
                <span>
                  {msg('项目')} {selectedProjectName || msg('未选择')}
                </span>
              </div>
            }
          />
          <Section title={current.title} description={current.description}>
            {current.key === 'tenant' ? (
              <Form form={tenantForm} layout="vertical" className="max-w-[680px]" onFinish={(values) => void createTenant(values)}>
                <Form.Item label={msg('使用已有租户')}>
                  <Select
                    showSearch
                    allowClear
                    value={selectedTenantName || undefined}
                    placeholder={msg('明确选择要继续配置的租户')}
                    options={tenants.map((t) => ({ label: displayName(t) + ' / ' + resourceName(t), value: resourceName(t) }))}
                    onChange={(t) => pickTenant(t || '')}
                  />
                </Form.Item>
                <Form.Item name="displayName" label={msg('租户名称')} rules={[{ required: true, message: msg('请输入租户名称') }]}>
                  <Input maxLength={63} placeholder={msg('例如：数字零售事业部')} />
                </Form.Item>
                <Form.Item
                  name="name"
                  label={msg('租户标识')}
                  rules={[
                    { required: true, message: msg('请输入租户标识') },
                    { pattern: /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/, message: msg('请使用小写字母、数字或中划线') },
                  ]}
                >
                  <Input maxLength={63} placeholder={msg('例如：digital-retail')} />
                </Form.Item>
                <Button type="primary" htmlType="submit" disabled={!control}>
                  {msg('创建租户并继续')}
                </Button>
              </Form>
            ) : null}

            {current.key === 'tenantQuota' ? (
              <Form form={tenantQuotaForm} layout="vertical" onFinish={(values) => void saveTenantQuota(values)}>
                <Space wrap className="mb-4">
                  <Select
                    showSearch
                    value={selectedTenantName || undefined}
                    placeholder={msg('选择租户')}
                    options={tenants.map((tenant) => ({ label: displayName(tenant), value: resourceName(tenant) }))}
                    onChange={pickTenant}
                  />
                  <Select
                    showSearch
                    value={currentCluster || undefined}
                    placeholder={msg('选择成员集群')}
                    options={memberClusters.map((cluster) =>
                      clusterTargetOption(cluster, cluster.clusterDisplayName || cluster.clusterName),
                    )}
                    onChange={(value) => {
                      setSelectedCluster(value)
                      namespaceForm.setFieldValue('cluster', value)
                      tenantQuotaForm.resetFields()
                    }}
                    popupMatchSelectWidth={false}
                  />
                </Space>
                {quotaQuery.isLoading ? (
                  <Typography.Text type="secondary" className="mb-3 block">
                    {msg('正在读取该租户已有的配额…')}
                  </Typography.Text>
                ) : null}
                {quotaQuery.isError ? (
                  <Alert
                    className="mb-3"
                    type="error"
                    showIcon
                    message={msg('租户配额读取失败：{{0}}', userFacingError(quotaQuery.error))}
                  />
                ) : null}
                <FieldGrid>
                  {TENANT_QUOTA_FIELDS.map((entry) => (
                    <Form.Item key={entry.field} name={entry.field} label={entry.label} initialValue={0}>
                      <InputNumber min={0} precision={entry.precision} className="w-full" />
                    </Form.Item>
                  ))}
                </FieldGrid>
                <Space>
                  <Button
                    type="primary"
                    htmlType="submit"
                    loading={quotaQuery.isFetching}
                    disabled={!selectedTenantName || !currentCluster || !quotaQuery.isSuccess || quotaQuery.isFetching}
                  >
                    {msg('保存租户配额')}
                  </Button>
                  <Button disabled={!selectedTenantName || !currentCluster} onClick={() => void quotaQuery.refetch()}>
                    {msg('重新读取')}
                  </Button>
                </Space>
              </Form>
            ) : null}

            {current.key === 'project' ? (
              <Form
                form={projectForm}
                initialValues={{ tenant: selectedTenantName }}
                layout="vertical"
                onFinish={(values) => void createProject(values)}
              >
                <Form.Item name="tenant" label={msg('所属租户')} rules={[{ required: true, message: msg('请选择租户') }]}>
                  <Select
                    showSearch
                    onChange={pickTenant}
                    options={tenants.map((tenant) => ({ label: displayName(tenant), value: resourceName(tenant) }))}
                  />
                </Form.Item>
                <FieldGrid>
                  <Form.Item name="displayName" label={msg('项目名称')} rules={[{ required: true, message: msg('请输入项目名称') }]}>
                    <Input maxLength={63} />
                  </Form.Item>
                  <Form.Item
                    name="name"
                    label={msg('项目标识')}
                    rules={[
                      { required: true, message: msg('请输入项目标识') },
                      { pattern: /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/, message: msg('请使用小写字母、数字或中划线') },
                    ]}
                  >
                    <Input maxLength={63} />
                  </Form.Item>
                </FieldGrid>
                <Form.Item name="description" label={msg('项目描述')}>
                  <Input.TextArea rows={3} maxLength={128} showCount />
                </Form.Item>
                <Button type="primary" htmlType="submit" disabled={!tenants.length}>
                  {msg('创建项目')}
                </Button>
              </Form>
            ) : null}

            {current.key === 'namespaceQuota' ? (
              <Form
                form={namespaceForm}
                initialValues={{ cluster: currentCluster || undefined }}
                layout="vertical"
                onFinish={(values) => void createNamespace(values)}
              >
                <FieldGrid>
                  <Form.Item name="cluster" label={msg('目标集群')} rules={[{ required: true, message: msg('请选择目标集群') }]}>
                    <Select
                      showSearch
                      options={memberClusters.map((cluster) =>
                        clusterTargetOption(cluster, cluster.clusterDisplayName || cluster.clusterName),
                      )}
                      onChange={(value) => {
                        setSelectedCluster(value)
                        namespaceForm.setFieldValue('cluster', value)
                        tenantQuotaForm.resetFields()
                      }}
                      popupMatchSelectWidth={false}
                    />
                  </Form.Item>
                  <Form.Item
                    name="namespace"
                    label={msg('空间名称')}
                    rules={[
                      { required: true, message: msg('请输入空间名称') },
                      { pattern: /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/, message: msg('请使用小写字母、数字或中划线') },
                    ]}
                  >
                    <Input maxLength={63} />
                  </Form.Item>
                  <Form.Item name="cpu" label="CPU Request（Cores）" initialValue={QUICK_START_QUOTA_DEFAULTS.cpu}>
                    <InputNumber min={0} className="w-full" />
                  </Form.Item>
                  <Form.Item name="memory" label={msg('内存 Request（GiB）')} initialValue={QUICK_START_QUOTA_DEFAULTS.memory}>
                    <InputNumber min={0} className="w-full" />
                  </Form.Item>
                  <Form.Item name="storage" label={msg('存储 Request（GiB）')} initialValue={QUICK_START_QUOTA_DEFAULTS.storage}>
                    <InputNumber min={0} className="w-full" />
                  </Form.Item>
                  <Form.Item name="gpu" label={msg('GPU（卡，留空表示不申请）')} initialValue={0}>
                    <InputNumber min={0} className="w-full" />
                  </Form.Item>
                </FieldGrid>
                <Space className="mb-4" wrap>
                  <Select
                    value={selectedTenantName || undefined}
                    placeholder={msg('选择租户')}
                    options={tenants.map((tenant) => ({ label: displayName(tenant), value: resourceName(tenant) }))}
                    onChange={pickTenant}
                  />
                  <Select
                    value={selectedProjectName || undefined}
                    placeholder={msg('选择项目')}
                    options={projectsInTenant.map((project) => ({ label: displayName(project), value: resourceName(project) }))}
                    onChange={setSelectedProject}
                  />
                </Space>
                <Button
                  type="primary"
                  htmlType="submit"
                  disabled={!selectedTenantName || !selectedProjectName || !selectableMemberClusters.length}
                >
                  {msg('创建空间与配额')}
                </Button>
              </Form>
            ) : null}

            {current.key === 'member' ? (
              <Form form={memberForm} layout="vertical" onFinish={(values) => void bindMember(values)}>
                <Space wrap className="mb-4">
                  <Select
                    value={selectedTenantName || undefined}
                    placeholder={msg('选择租户')}
                    options={tenants.map((tenant) => ({ label: displayName(tenant), value: resourceName(tenant) }))}
                    onChange={pickTenant}
                  />
                  <Select
                    value={selectedProjectName || undefined}
                    placeholder={msg('选择项目')}
                    options={projectsInTenant.map((project) => ({ label: displayName(project), value: resourceName(project) }))}
                    onChange={setSelectedProject}
                  />
                </Space>
                <FieldGrid>
                  <Form.Item name="user" label={msg('账号')} rules={[{ required: true, message: msg('请选择账号') }]}>
                    <Select showSearch options={userOptions(users)} />
                  </Form.Item>
                  <Form.Item name="role" label={msg('角色')} rules={[{ required: true, message: msg('请选择角色') }]}>
                    <Select showSearch options={roles.map((role) => ({ label: displayName(role), value: resourceName(role) }))} />
                  </Form.Item>
                </FieldGrid>
                <Button type="primary" htmlType="submit" disabled={!selectedTenantName || !selectedProjectName}>
                  {msg('绑定项目成员')}
                </Button>
              </Form>
            ) : null}
          </Section>
        </PanelBody>
      </Panel>
      <footer className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <Button icon={<ChevronLeft size={14} />} disabled={active === 0} onClick={() => setActive((value) => Math.max(0, value - 1))}>
          {msg('上一步')}
        </Button>
        <Typography.Text type="secondary" className="max-sm:order-last max-sm:w-full max-sm:text-center">
          {msg('选定租户后可点击步骤切换。')}
        </Typography.Text>
        {active < steps.length - 1 ? (
          <Button
            type="primary"
            disabled={active === 0 && !selectedTenantName}
            onClick={() => setActive((value) => Math.min(steps.length - 1, value + 1))}
          >
            {msg('下一步')} <ChevronRight size={14} />
          </Button>
        ) : (
          <Button type="primary" icon={<Check size={14} />} onClick={() => void ctx.router.navigate('/platform/member')}>
            {msg('查看成员')}
          </Button>
        )}
      </footer>
    </div>
  )
}
