import type { Context, Plugin } from '@deepseek-ai/cordis'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Dropdown, Input, Modal, Segmented, Space, Table, Tag, Typography, message } from 'antd'
import type { MenuProps, TableColumnsType } from 'antd'
import { Boxes, FileCode2, MoreHorizontal, Plus, RefreshCw, Search } from 'lucide-react'
import { useState } from 'react'
import { resourceApi, type ResourceDefinition } from '@/api/resource'
import { PageHeader } from '@/shell/components/PageHeader'
import { toneTagColor } from '@/shell/components/feedback.tsx'
import { Field, FieldGrid, Panel, PanelBody, PanelToolbar, Section, SectionTitle } from '@/shell/components/primitives.tsx'
import { useScopeState } from '@/shell/scope-service'
import type { PageProps } from '@/shell/ui-service'
import type { KubeResource } from '@/types/api'
import { instanceContext, instanceNamespace } from '@/domain/crd-instance'
import { formatDate } from '@/utils/format'
import { fromYAML, toYAML, validateYAML } from '@/utils/yaml'
import { crdDefinition, NavItem, resourceContext, scopedPath, userFacingError, YamlEditorModal } from '../shared'

interface CrdVersion {
  name: string
  served?: boolean
  storage?: boolean
}

interface CrdSpec {
  group?: string
  scope?: string
  version?: string
  versions?: CrdVersion[]
  names?: { kind?: string; plural?: string; singular?: string }
  [key: string]: unknown
}

type CrdResource = KubeResource<CrdSpec>

function versionsOf(crd: CrdResource): CrdVersion[] {
  if (Array.isArray(crd.spec?.versions) && crd.spec.versions.length) return crd.spec.versions
  return crd.spec?.version ? [{ name: crd.spec.version }] : []
}

function preferredVersion(crd: CrdResource): string {
  const versions = versionsOf(crd)
  return (
    versions.find((version) => version.storage)?.name ||
    versions.find((version) => version.served !== false)?.name ||
    versions[0]?.name ||
    'v1'
  )
}

function defaultCrdYaml(scope: 'Cluster' | 'Namespaced'): string {
  return toYAML({
    apiVersion: 'apiextensions.k8s.io/v1',
    kind: 'CustomResourceDefinition',
    metadata: { name: 'widgets.example.com' },
    spec: {
      group: 'example.com',
      scope,
      names: { plural: 'widgets', singular: 'widget', kind: 'Widget', shortNames: ['wd'] },
      versions: [
        {
          name: 'v1',
          served: true,
          storage: true,
          schema: { openAPIV3Schema: { type: 'object', 'x-kubernetes-preserve-unknown-fields': true } },
        },
      ],
    },
  })
}

function navigateLevel(ctx: Context, level: 'Cluster' | 'Namespaced') {
  void ctx.router.navigate(scopedPath(ctx, `/control/crd/${level}`))
}

function CrdListPage({ ctx, level }: { ctx: Context; level: 'Cluster' | 'Namespaced' }) {
  const scope = useScopeState()
  const queryClient = useQueryClient()
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [pagination, setPagination] = useState({ pageNum: 1, pageSize: 10 })
  // The Vue list sorted on the server; the rewrite sent one fixed order, so the
  // column headers did nothing and a second page could contradict the first.
  const [sort, setSort] = useState<{ sortName: string; sortOrder: 'asc' | 'desc' }>({
    sortName: 'metadata.creationTimestamp',
    sortOrder: 'desc',
  })
  const [yamlOpen, setYamlOpen] = useState(false)
  const [yamlReadOnly, setYamlReadOnly] = useState(false)
  const [yamlTitle, setYamlTitle] = useState('')
  const [yamlContent, setYamlContent] = useState('')
  const [yamlSaving, setYamlSaving] = useState(false)

  const listQuery = useQuery({
    queryKey: ['crd-list', scope.cluster, level, search, pagination.pageNum, pagination.pageSize, sort],
    queryFn: () =>
      resourceApi.list(
        crdDefinition,
        { cluster: scope.cluster },
        {
          ...pagination,
          selector: [`spec.scope=${level}`, search ? `metadata.name~${search}` : ''].filter(Boolean).join(','),
          ...sort,
          sortFunc: sort.sortName === 'metadata.creationTimestamp' ? 'time' : undefined,
        },
        { silent: true },
      ),
    enabled: Boolean(scope.cluster),
  })
  const rows = (listQuery.data?.items || []) as CrdResource[]
  const total = listQuery.data?.total ?? rows.length

  const createMutation = useMutation({
    mutationFn: (content: string) => {
      const resource = fromYAML<CrdResource>(content)
      if (resource.apiVersion !== 'apiextensions.k8s.io/v1' || resource.kind !== 'CustomResourceDefinition') {
        throw new Error('请输入 apiextensions.k8s.io/v1 的 CustomResourceDefinition')
      }
      return resourceApi.create(crdDefinition, { cluster: scope.cluster }, resource)
    },
    onSuccess: async () => {
      void message.success('CRD 创建成功')
      setYamlOpen(false)
      await queryClient.invalidateQueries({ queryKey: ['crd-list'] })
    },
  })
  const deleteMutation = useMutation({
    mutationFn: (crd: CrdResource) => resourceApi.delete(crdDefinition, { cluster: scope.cluster, name: crd.metadata.name }),
    onSuccess: async (_result, crd) => {
      void message.success(`${crd.metadata.name} 已删除`)
      await queryClient.invalidateQueries({ queryKey: ['crd-list'] })
    },
  })

  const openInstances = (crd: CrdResource, version: string) => {
    void ctx.router.navigate(
      scopedPath(
        ctx,
        `/control/crd/${crd.spec?.scope === 'Namespaced' ? 'Namespaced' : 'Cluster'}/${encodeURIComponent(crd.metadata.name)}/${encodeURIComponent(version)}`,
      ),
    )
  }
  const inspect = (crd: CrdResource) => {
    setYamlTitle(`${crd.metadata.name} · CRD YAML`)
    setYamlContent(toYAML(crd))
    setYamlReadOnly(true)
    setYamlOpen(true)
  }
  const create = () => {
    setYamlTitle('创建 CustomResourceDefinition')
    setYamlContent(defaultCrdYaml(level))
    setYamlReadOnly(false)
    setYamlOpen(true)
  }
  const moreActions = (crd: CrdResource): MenuProps['items'] => [
    { key: 'yaml', label: '查看 YAML', onClick: () => inspect(crd) },
    {
      key: 'delete',
      label: <span className="text-danger">删除 CRD</span>,
      onClick: () =>
        Modal.confirm({
          title: '删除 CustomResourceDefinition',
          content: `删除 CRD 将同时删除其全部自定义资源实例，且无法恢复。确定删除 “${crd.metadata.name}” 吗？`,
          okText: '确认删除',
          okButtonProps: { danger: true },
          onOk: () => deleteMutation.mutateAsync(crd),
        }),
    },
  ]
  const columns: TableColumnsType<CrdResource> = [
    {
      title: '名称',
      minWidth: 260,
      sorter: true,
      render: (_value, crd) => (
        <Button type="link" className="!px-0" onClick={() => openInstances(crd, preferredVersion(crd))}>
          <Space>
            <Boxes size={14} />
            <span>
              <strong>{crd.metadata.name}</strong>
              <Typography.Text type="secondary" className="ml-2">
                {crd.spec?.names?.kind || 'CustomResource'}
              </Typography.Text>
            </span>
          </Space>
        </Button>
      ),
    },
    { title: 'API 组', sorter: true, render: (_value, crd) => <code>{crd.spec?.group || '—'}</code>, ellipsis: true },
    {
      title: '版本',
      minWidth: 220,
      render: (_value, crd) => (
        <Space wrap>
          {versionsOf(crd).map((version) => (
            <Button key={version.name} type="link" size="small" className="!px-0" onClick={() => openInstances(crd, version.name)}>
              {version.name}
              {version.storage ? <Tag className="ml-1">存储</Tag> : null}
            </Button>
          ))}
        </Space>
      ),
    },
    {
      title: '作用域',
      width: 130,
      render: (_value, crd) => (
        <Tag color={toneTagColor(crd.spec?.scope === 'Cluster' ? 'warning' : 'success')}>{crd.spec?.scope || 'Unknown'}</Tag>
      ),
    },
    {
      title: '创建时间',
      width: 176,
      sorter: true,
      defaultSortOrder: 'descend' as const,
      render: (_value, crd) => formatDate(crd.metadata.creationTimestamp),
    },
    {
      title: '操作',
      fixed: 'right',
      width: 160,
      align: 'right',
      render: (_value, crd) => (
        <Space size={2}>
          <Button type="link" size="small" onClick={() => openInstances(crd, preferredVersion(crd))}>
            实例
          </Button>
          <Dropdown trigger={['click']} menu={{ items: moreActions(crd) }}>
            <Button type="text" size="small" aria-label={`${crd.metadata.name} 更多操作`}>
              <MoreHorizontal size={15} />
            </Button>
          </Dropdown>
        </Space>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        breadcrumbs={['资源控制台', '自定义资源']}
        title="自定义资源"
        description="查看集群中注册的 CRD，并通过版本进入对应的自定义资源实例。"
        actions={
          <>
            <Button icon={<RefreshCw size={14} />} loading={listQuery.isFetching} onClick={() => void listQuery.refetch()}>
              刷新
            </Button>
            <Button type="primary" icon={<Plus size={14} />} disabled={!scope.cluster} onClick={create}>
              创建 CRD
            </Button>
          </>
        }
      />
      {!scope.cluster ? <Alert className="mb-4" type="warning" showIcon message="请先选择集群" /> : null}
      {listQuery.isError ? (
        <Alert className="mb-4" type="error" showIcon message="CRD 列表刷新失败" description={userFacingError(listQuery.error)} />
      ) : null}
      <Panel>
        <PanelToolbar
          start={
            <Segmented
              value={level}
              options={[
                { label: '集群级别 Cluster', value: 'Cluster' },
                { label: '空间级别 Namespaced', value: 'Namespaced' },
              ]}
              onChange={(value) => navigateLevel(ctx, value as 'Cluster' | 'Namespaced')}
            />
          }
          end={
            <>
              <div className="w-[min(320px,48vw)]">
                <Input
                  allowClear
                  value={searchInput}
                  prefix={<Search size={14} />}
                  placeholder="按 CRD 名称搜索…"
                  onChange={(event) => setSearchInput(event.target.value)}
                  onPressEnter={() => {
                    setSearch(searchInput.trim())
                    setPagination((current) => ({ ...current, pageNum: 1 }))
                  }}
                />
              </div>
              <Button
                onClick={() => {
                  setSearch(searchInput.trim())
                  setPagination((current) => ({ ...current, pageNum: 1 }))
                }}
              >
                搜索
              </Button>
            </>
          }
        />
        <Table
          rowKey={(crd) => crd.metadata.name}
          loading={listQuery.isLoading}
          dataSource={rows}
          columns={columns}
          scroll={{ x: 980 }}
          onChange={(_pagination, _filters, sorter) => {
            const active = Array.isArray(sorter) ? sorter[0] : sorter
            const field = active?.field
            // A sorter without an onChange reorders the page it is looking at
            // and the next page disagrees with it; the order goes to the API.
            setSort({
              sortName: field ? String(field) : 'metadata.creationTimestamp',
              sortOrder: active?.order === 'ascend' ? 'asc' : 'desc',
            })
            setPagination((current) => ({ ...current, pageNum: 1 }))
          }}
          pagination={{
            current: pagination.pageNum,
            pageSize: pagination.pageSize,
            total,
            showSizeChanger: true,
            pageSizeOptions: [10, 20, 50, 100],
            onChange: (pageNum, pageSize) => setPagination({ pageNum, pageSize }),
          }}
          locale={{ emptyText: search ? '没有匹配的 CRD' : `暂无${level === 'Cluster' ? '集群级' : '空间级'} CRD` }}
        />
      </Panel>
      <YamlEditorModal
        ctx={ctx}
        open={yamlOpen}
        title={yamlTitle}
        value={yamlContent}
        readOnly={yamlReadOnly}
        submitting={yamlSaving}
        onChange={setYamlContent}
        onCancel={() => setYamlOpen(false)}
        onSubmit={async () => {
          const issue = validateYAML(yamlContent)
          if (issue) {
            void message.warning(issue)
            return
          }
          setYamlSaving(true)
          try {
            await createMutation.mutateAsync(yamlContent)
          } catch (error) {
            void message.error(userFacingError(error))
          } finally {
            setYamlSaving(false)
          }
        }}
      />
    </div>
  )
}

function instanceDefinition(crd: CrdResource | undefined, version: string): ResourceDefinition | null {
  if (!crd?.spec?.group || !crd.spec.names?.plural || !crd.spec.names.kind || !version) return null
  return {
    group: crd.spec.group,
    version,
    plural: crd.spec.names.plural,
    kind: crd.spec.names.kind,
    namespaced: crd.spec.scope === 'Namespaced',
  }
}

function CrdInstancesPage({ ctx, name, version }: { ctx: Context; name: string; version: string }) {
  const scope = useScopeState()
  const queryClient = useQueryClient()
  const [yamlOpen, setYamlOpen] = useState(false)
  const [yamlMode, setYamlMode] = useState<'create' | 'edit' | 'view' | 'crd'>('view')
  const [yamlTitle, setYamlTitle] = useState('')
  const [yamlContent, setYamlContent] = useState('')
  const [yamlSaving, setYamlSaving] = useState(false)
  const [pagination, setPagination] = useState({ pageNum: 1, pageSize: 10 })
  const [sort, setSort] = useState<{ sortName: string; sortOrder: 'asc' | 'desc' }>({
    sortName: 'metadata.creationTimestamp',
    sortOrder: 'desc',
  })

  const crdQuery = useQuery({
    queryKey: ['crd-detail', scope.cluster, name],
    queryFn: () => resourceApi.get(crdDefinition, { cluster: scope.cluster, name }) as Promise<CrdResource>,
    enabled: Boolean(scope.cluster && name),
  })
  const crd = crdQuery.data
  const definition = instanceDefinition(crd, version)
  const ready = Boolean(scope.cluster && definition && (!definition.namespaced || scope.namespace))
  const openCrdYaml = () => {
    if (!crd) return
    setYamlMode('crd')
    setYamlTitle(`${crd.metadata.name} · CRD 定义 YAML`)
    setYamlContent(toYAML(crd))
    setYamlOpen(true)
  }
  const editCrdDefinition = () => {
    if (!crd) return
    Modal.confirm({
      title: '编辑 CRD 定义',
      content: 'CRD 是集群级定义；修改会影响该类型的所有实例，并可能导致现有实例失效。',
      okText: '继续编辑',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: openCrdYaml,
    })
  }
  const instanceQuery = useQuery({
    queryKey: ['crd-instances', scope.cluster, scope.namespace, name, version, pagination.pageNum, pagination.pageSize, sort],
    queryFn: () =>
      resourceApi.list(
        definition!,
        resourceContext(scope),
        {
          ...pagination,
          ...sort,
          sortFunc: sort.sortName === 'metadata.creationTimestamp' ? 'time' : undefined,
        },
        { silent: true },
      ),
    enabled: ready,
  })
  const rows = instanceQuery.data?.items || []
  const total = instanceQuery.data?.total ?? rows.length

  const crdMutation = useMutation({
    mutationFn: (content: string) => resourceApi.replace(crdDefinition, { cluster: scope.cluster, name: name }, fromYAML(content)),
    onSuccess: async () => {
      void message.success('CRD 定义已保存并应用')
      setYamlOpen(false)
      await queryClient.invalidateQueries({ queryKey: ['crd-detail'] })
      await queryClient.invalidateQueries({ queryKey: ['crd-instances'] })
    },
  })

  const createMutation = useMutation({
    mutationFn: (content: string) => {
      // The document's own namespace is where the object goes; the scope is only
      // the fallback when the YAML does not name one.
      const resource = fromYAML<KubeResource>(content)
      const namespace = instanceNamespace(resource, Boolean(definition!.namespaced), scope)
      return resourceApi.create(definition!, instanceContext(scope.cluster, namespace, resource.metadata?.name), resource)
    },
    onSuccess: async (_result, content) => {
      const created = fromYAML<KubeResource>(content)
      const namespace = instanceNamespace(created, Boolean(definition!.namespaced), scope)
      // The list is the selected space's; an instance the YAML put somewhere
      // else would otherwise be created and then not appear.
      void message.success(
        namespace && namespace !== scope.namespace ? `自定义资源创建成功，已写入空间 ${namespace}` : '自定义资源创建成功',
      )
      setYamlOpen(false)
      await queryClient.invalidateQueries({ queryKey: ['crd-instances'] })
    },
  })
  const replaceMutation = useMutation({
    mutationFn: ({ content, resourceName }: { content: string; resourceName: string }) => {
      const resource = fromYAML<KubeResource>(content)
      const namespace = instanceNamespace(resource, Boolean(definition!.namespaced), scope) || scope.namespace
      return resourceApi.replace(definition!, instanceContext(scope.cluster, namespace, resourceName), resource)
    },
    onSuccess: async () => {
      void message.success('YAML 已保存并应用')
      setYamlOpen(false)
      await queryClient.invalidateQueries({ queryKey: ['crd-instances'] })
    },
  })
  const deleteMutation = useMutation({
    mutationFn: (resource: KubeResource) => resourceApi.delete(definition!, resourceContext(scope, resource.metadata.name)),
    onSuccess: async (_result, resource) => {
      void message.success(`${resource.metadata.name} 已删除`)
      await queryClient.invalidateQueries({ queryKey: ['crd-instances'] })
    },
  })

  const createInstance = () => {
    if (!definition) return
    setYamlMode('create')
    setYamlTitle(`创建 ${definition.kind}`)
    setYamlContent(
      toYAML({
        apiVersion: `${definition.group}/${definition.version}`,
        kind: definition.kind,
        metadata: { name: 'example', namespace: definition.namespaced ? scope.namespace : undefined },
        spec: {},
      }),
    )
    setYamlOpen(true)
  }

  const openInstanceYaml = async (resource: KubeResource, mode: 'view' | 'edit') => {
    if (!definition) return
    try {
      const loaded = mode === 'edit' ? await resourceApi.get(definition, resourceContext(scope, resource.metadata.name)) : resource
      setYamlMode(mode)
      setYamlTitle(`${resource.metadata.name} · ${mode === 'edit' ? '编辑 YAML' : 'YAML'}`)
      setYamlContent(toYAML(loaded))
      setYamlOpen(true)
    } catch (error) {
      void message.error(userFacingError(error))
    }
  }

  const submitYaml = async () => {
    const issue = validateYAML(yamlContent)
    if (issue) {
      void message.warning(issue)
      return
    }
    setYamlSaving(true)
    try {
      if (yamlMode === 'create') await createMutation.mutateAsync(yamlContent)
    } catch (error) {
      void message.error(userFacingError(error))
    } finally {
      setYamlSaving(false)
    }
  }

  return (
    <div>
      <PageHeader
        breadcrumbs={['资源控制台', '自定义资源', name]}
        title={name || '自定义资源详情'}
        description={crd ? `${crd.spec?.names?.kind || 'CustomResource'} · ${version}` : '加载 CRD 定义'}
        actions={
          <>
            <Button
              onClick={() =>
                void ctx.router.navigate(scopedPath(ctx, `/control/crd/${crd?.spec?.scope === 'Namespaced' ? 'Namespaced' : 'Cluster'}`))
              }
            >
              返回列表
            </Button>
            <Button
              icon={<RefreshCw size={14} />}
              loading={crdQuery.isFetching || instanceQuery.isFetching}
              onClick={() => {
                void crdQuery.refetch()
                void instanceQuery.refetch()
              }}
            >
              刷新
            </Button>
            <Button type="primary" icon={<Plus size={14} />} disabled={!ready} onClick={createInstance}>
              创建 {definition?.kind || '实例'}
            </Button>
          </>
        }
      />
      {crdQuery.isError ? (
        <Alert className="mb-4" type="error" showIcon message="CRD 定义加载失败" description={userFacingError(crdQuery.error)} />
      ) : null}
      {definition?.namespaced && !scope.namespace ? (
        <Alert className="mb-4" type="warning" showIcon message="命名空间级自定义资源需要先选择空间" />
      ) : null}
      {!definition && crd ? <Alert className="mb-4" type="error" showIcon message="CRD 定义不完整，无法构造实例 API" /> : null}
      {instanceQuery.isError ? (
        <Alert className="mb-4" type="error" showIcon message="实例列表刷新失败" description={userFacingError(instanceQuery.error)} />
      ) : null}
      {crd ? (
        <Panel className="mb-4">
          <PanelBody>
            <Section
              title="定义信息"
              extra={
                <Button size="small" icon={<FileCode2 size={13} />} disabled={!crd} onClick={editCrdDefinition}>
                  编辑 CRD 定义
                </Button>
              }
            >
              <FieldGrid>
                {[
                  ['API 组', crd.spec?.group || '—'],
                  ['Kind', crd.spec?.names?.kind || '—'],
                  ['复数名称', crd.spec?.names?.plural || '—'],
                  ['作用域', crd.spec?.scope || '—'],
                  ['当前版本', version || '—'],
                  ['创建时间', formatDate(crd.metadata.creationTimestamp, true) || '—'],
                ].map(([label, value]) => (
                  <Field key={label} label={label}>
                    <Typography.Text className="font-mono">{value}</Typography.Text>
                  </Field>
                ))}
              </FieldGrid>
            </Section>
            <SectionTitle className="mt-4 mb-2">可用版本</SectionTitle>
            <Space wrap>
              {versionsOf(crd).map((entry) => (
                <Tag
                  key={entry.name}
                  color={entry.name === version ? toneTagColor('info') : entry.storage ? toneTagColor('warning') : undefined}
                >
                  {entry.name}
                  {entry.storage ? ' · 存储版本' : ''}
                  {entry.name === version ? ' · 当前' : ''}
                </Tag>
              ))}
              {!versionsOf(crd).length ? <Typography.Text type="secondary">CRD 未声明版本列表</Typography.Text> : null}
            </Space>
          </PanelBody>
        </Panel>
      ) : null}
      <Panel>
        <PanelToolbar
          start={
            <Space wrap>
              <Tag color={toneTagColor(crd?.spec?.scope === 'Namespaced' ? 'success' : 'warning')}>{crd?.spec?.scope || '—'}</Tag>
              <Typography.Text type="secondary">
                {definition?.group}/{version}
              </Typography.Text>
              <Typography.Text type="secondary">{scope.namespace || '集群范围'}</Typography.Text>
            </Space>
          }
          end={<Typography.Text type="secondary">共 {total} 个实例</Typography.Text>}
        />
        <Table
          rowKey={(resource) => resource.metadata.uid || resource.metadata.name}
          loading={instanceQuery.isLoading}
          dataSource={rows}
          onChange={(_pagination, _filters, sorter) => {
            const active = Array.isArray(sorter) ? sorter[0] : sorter
            const field = active?.field
            setSort({
              sortName: field ? String(field) : 'metadata.creationTimestamp',
              sortOrder: active?.order === 'ascend' ? 'asc' : 'desc',
            })
            setPagination((current) => ({ ...current, pageNum: 1 }))
          }}
          columns={[
            {
              title: '名称',
              sorter: true,
              render: (_value, resource) => (
                <Space>
                  <Boxes size={14} />
                  <strong>{resource.metadata.name}</strong>
                </Space>
              ),
            },
            definition?.namespaced
              ? { title: '命名空间', render: (_value, resource) => resource.metadata.namespace || '—' }
              : { title: '作用域', render: () => 'Cluster' },
            { title: 'API 版本', render: (_value, resource) => resource.apiVersion || `${definition?.group}/${version}` },
            { title: '创建时间', width: 176, render: (_value, resource) => formatDate(resource.metadata.creationTimestamp) },
            {
              title: '操作',
              width: 210,
              align: 'right',
              render: (_value, resource) => (
                <Space size={2}>
                  <Button type="link" size="small" onClick={() => void openInstanceYaml(resource, 'view')}>
                    YAML
                  </Button>
                  <Button type="link" size="small" onClick={() => void openInstanceYaml(resource, 'edit')}>
                    编辑
                  </Button>
                  <Button
                    type="link"
                    size="small"
                    danger
                    onClick={() =>
                      Modal.confirm({
                        title: '删除自定义资源实例',
                        content: `删除后无法恢复，确定删除 ${definition?.kind || '资源'} “${resource.metadata.name}” 吗？`,
                        okText: '确认删除',
                        okButtonProps: { danger: true },
                        onOk: () => deleteMutation.mutateAsync(resource),
                      })
                    }
                  >
                    删除
                  </Button>
                </Space>
              ),
            },
          ]}
          pagination={{
            current: pagination.pageNum,
            pageSize: pagination.pageSize,
            total,
            showSizeChanger: true,
            pageSizeOptions: [10, 20, 50, 100],
            onChange: (pageNum, pageSize) => setPagination({ pageNum, pageSize }),
          }}
          locale={{ emptyText: ready ? `暂无 ${definition?.kind || '自定义资源'} 实例` : '等待集群与空间信息' }}
        />
      </Panel>
      <YamlEditorModal
        ctx={ctx}
        open={yamlOpen}
        title={yamlTitle}
        value={yamlContent}
        readOnly={yamlMode === 'view'}
        submitting={yamlSaving}
        onChange={setYamlContent}
        onCancel={() => setYamlOpen(false)}
        onSubmit={async () => {
          if (yamlMode === 'create') {
            await submitYaml()
            return
          }
          if (yamlMode === 'crd') {
            setYamlSaving(true)
            try {
              await crdMutation.mutateAsync(yamlContent)
            } catch (error) {
              void message.error(userFacingError(error))
            } finally {
              setYamlSaving(false)
            }
            return
          }
          if (yamlMode === 'edit') {
            const currentName = fromYAML<KubeResource>(yamlContent).metadata?.name
            if (!currentName) {
              void message.warning('资源必须包含 metadata.name')
              return
            }
            setYamlSaving(true)
            try {
              await replaceMutation.mutateAsync({ content: yamlContent, resourceName: currentName })
            } catch (error) {
              void message.error(userFacingError(error))
            } finally {
              setYamlSaving(false)
            }
          }
        }}
      />
    </div>
  )
}

export const crdPlugin: Plugin.Object<void> = {
  name: 'kubecube-crd',
  inject: ['ui', 'scope', 'router', 'theme'],
  apply(ctx: Context) {
    ctx.ui.place('nav.menu', {
      id: 'ctrl-crd',
      order: 65,
      area: 'control',
      parentId: 'ctrl-cloud-env',
      path: '/control/crd/Cluster',
      label: '自定义资源',
      component: (navProps) => <NavItem navProps={navProps} path="/control/crd/Cluster" label="自定义资源" icon={FileCode2} />,
    })
    ctx.router.registerRedirect('/control/crd', '/control/crd/Cluster')
    ctx.ui.place('page', {
      id: 'crd-list',
      order: 50,
      path: '/control/crd/:level',
      area: 'control',
      label: '自定义资源',
      showScope: true,
      component: (props: PageProps) => <CrdListPage ctx={ctx} level={props.params.level === 'Namespaced' ? 'Namespaced' : 'Cluster'} />,
    })
    ctx.ui.place('page', {
      id: 'crd-instances',
      order: 51,
      path: '/control/crd/:level/:name/:version',
      area: 'control',
      label: '自定义资源详情',
      showScope: true,
      component: (props: PageProps) => <CrdInstancesPage ctx={ctx} name={props.params.name || ''} version={props.params.version || ''} />,
    })
  },
}
