import { msg, useMessage } from '@/shell/i18n/messages'
import {
  checkCrd,
  checkInstance,
  crdError,
  instanceDefinition,
  instancePath,
  preferredVersion,
  requiredFields,
  versionsOf,
  type CrdResource,
} from '@/domain/crd-editor'
import { DeleteCrd, useCrdRights } from './CrdControls'
import type { Context, Plugin } from '@deepseek-ai/cordis'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Dropdown, Input, Modal, Segmented, Space, Table, Tag, Typography, message } from 'antd'
import type { MenuProps, TableColumnsType } from 'antd'
import { Boxes, FileCode2, MoreHorizontal, Plus, RefreshCw, Search } from 'lucide-react'
import { useState } from 'react'
import { resourceApi } from '@/api/resource'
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
  const msg = useMessage()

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
  const rights = useCrdRights(crdDefinition)
  const [modal, holder] = Modal.useModal()
  const [initial, setInitial] = useState('')
  const [problem, setProblem] = useState('')
  const [editing, setEditing] = useState<CrdResource>()
  const [deleting, setDeleting] = useState<CrdResource>()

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
          sortFunc: sort.sortName === 'metadata.creationTimestamp' ? 'time' : 'string',
        },
        { silent: true },
      ),
    enabled: Boolean(scope.cluster),
  })
  const rows = (listQuery.data?.items || []) as CrdResource[]
  const total = listQuery.data?.total ?? rows.length

  const saveDefinition = async () => {
    setProblem('')
    setYamlSaving(true)
    try {
      if (yamlReadOnly || !(editing ? rights.update : rights.create)) throw new Error(msg('无相应操作权限'))
      const next = checkCrd(fromYAML<CrdResource>(yamlContent), editing)
      const version = preferredVersion(next)
      const confirmed = await modal.confirm({
        title: editing ? msg('应用定义变更？') : msg('创建自定义资源定义？'),
        content:
          scope.cluster +
          ' · ' +
          next.spec?.scope +
          ' · ' +
          next.metadata.name +
          ' · ' +
          version +
          (editing ? msg('。变更会影响此类型的所有实例。') : ''),
        okText: msg('确认'),
        cancelText: msg('返回编辑'),
      })
      if (!confirmed) return
      if (editing) await resourceApi.replace(crdDefinition, { cluster: scope.cluster, name: editing.metadata.name }, next)
      else await resourceApi.create(crdDefinition, { cluster: scope.cluster }, next)
      setYamlOpen(false)
      void message.success(editing ? msg('CRD 修改已保存') : msg('CRD 创建成功'))
      await Promise.all(['crd-list', 'crd-detail', 'crd-instances'].map((key) => queryClient.invalidateQueries({ queryKey: [key] })))
      openInstances(next, version)
    } catch (reason) {
      setProblem(crdError(reason))
    } finally {
      setYamlSaving(false)
    }
  }
  const deleteMutation = useMutation({
    mutationFn: (crd: CrdResource) => resourceApi.delete(crdDefinition, { cluster: scope.cluster, name: crd.metadata.name }),
    onSuccess: async (_result, crd) => {
      void message.success(msg('{{0}} 已删除', crd.metadata.name))
      if (rows.length === 1 && pagination.pageNum > 1) setPagination((p) => ({ ...p, pageNum: p.pageNum - 1 }))
      await queryClient.invalidateQueries({ queryKey: ['crd-list'] })
    },
  })

  const openInstances = (crd: CrdResource, version: string) => {
    if (version) void ctx.router.navigate(scopedPath(ctx, instancePath(crd, version)))
  }
  const inspect = (crd: CrdResource, edit = false) => {
    setProblem('')
    setEditing(edit ? crd : undefined)
    setInitial(toYAML(crd))
    setYamlTitle(crd.metadata.name + (edit ? ' ' + msg('· 编辑定义') : ' · CRD YAML'))
    setYamlContent(toYAML(crd))
    setYamlReadOnly(!edit)
    setYamlOpen(true)
  }
  const create = () => {
    setEditing(undefined)
    setProblem('')
    setInitial(defaultCrdYaml(level))
    setYamlTitle(msg('创建 CustomResourceDefinition'))
    setYamlContent(defaultCrdYaml(level))
    setYamlReadOnly(false)
    setYamlOpen(true)
  }
  const moreActions = (crd: CrdResource): MenuProps['items'] => [
    { key: 'yaml', label: msg('查看 YAML'), onClick: () => inspect(crd) },
    { key: 'edit', label: msg('编辑定义'), disabled: !rights.update, onClick: () => inspect(crd, true) },
    {
      key: 'delete',
      label: <span className="text-danger">{msg('删除 CRD')}</span>,
      disabled: !rights.delete,
      onClick: () => setDeleting(crd),
    },
  ]
  const columns: TableColumnsType<CrdResource> = [
    {
      title: msg('名称'),
      key: 'metadata.name',
      minWidth: 260,
      sorter: true,
      render: (_value, crd) => (
        <Button type="link" disabled={!preferredVersion(crd)} className="!px-0" onClick={() => openInstances(crd, preferredVersion(crd))}>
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
    { title: msg('API 组'), key: 'spec.group', sorter: true, render: (_, crd) => <code>{crd.spec?.group || '—'}</code>, ellipsis: true },
    {
      title: msg('版本'),
      minWidth: 220,
      render: (_value, crd) => (
        <Space wrap>
          {versionsOf(crd).map((version) => (
            <Button
              key={version.name}
              disabled={version.served === false}
              type="link"
              size="small"
              className="!px-0"
              onClick={() => openInstances(crd, version.name)}
            >
              {version.name}
              {version.served === false ? msg('（已停用）') : ''}
              {version.storage ? <Tag className="ml-1">{msg('存储')}</Tag> : null}
            </Button>
          ))}
        </Space>
      ),
    },
    {
      title: msg('作用域'),
      width: 130,
      render: (_value, crd) => (
        <Tag color={toneTagColor(crd.spec?.scope === 'Cluster' ? 'warning' : 'success')}>{crd.spec?.scope || 'Unknown'}</Tag>
      ),
    },
    {
      title: msg('创建时间'),
      key: 'metadata.creationTimestamp',
      width: 176,
      sorter: true,
      defaultSortOrder: 'descend' as const,
      render: (_value, crd) => formatDate(crd.metadata.creationTimestamp),
    },
    {
      title: msg('操作'),
      fixed: 'right',
      width: 160,
      align: 'right',
      render: (_value, crd) => (
        <Space size={2}>
          <Button type="link" size="small" disabled={!preferredVersion(crd)} onClick={() => openInstances(crd, preferredVersion(crd))}>
            {msg('实例')}
          </Button>
          <Dropdown trigger={['click']} menu={{ items: moreActions(crd) }}>
            <Button type="text" size="small" aria-label={msg('{{0}} 更多操作', crd.metadata.name)}>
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
        breadcrumbs={[msg('资源控制台'), msg('自定义资源')]}
        title={msg('自定义资源')}
        description={msg('查看集群中注册的 CRD，并通过版本进入对应的自定义资源实例。')}
        actions={
          <>
            <Button icon={<RefreshCw size={14} />} loading={listQuery.isFetching} onClick={() => void listQuery.refetch()}>
              {msg('刷新')}
            </Button>
            <Button type="primary" icon={<Plus size={14} />} disabled={!scope.cluster || !rights.create} onClick={create}>
              {msg('创建 CRD')}
            </Button>
          </>
        }
      />
      {holder}
      {rights.notice}
      {deleting && (
        <DeleteCrd
          crd={deleting}
          cluster={scope.cluster}
          cancel={() => setDeleting(undefined)}
          remove={() => deleteMutation.mutateAsync(deleting)}
        />
      )}
      {!scope.cluster ? <Alert className="mb-4" type="warning" showIcon message={msg('请先选择集群')} /> : null}
      {listQuery.isError ? (
        <Alert className="mb-4" type="error" showIcon message={msg('CRD 列表刷新失败')} description={userFacingError(listQuery.error)} />
      ) : null}
      <Panel>
        <PanelToolbar
          start={
            <Segmented
              value={level}
              options={[
                { label: msg('集群级别 Cluster'), value: 'Cluster' },
                { label: msg('空间级别 Namespaced'), value: 'Namespaced' },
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
                  placeholder={msg('按 CRD 名称搜索…')}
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
                {msg('搜索')}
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
          onChange={(_pagination, _filters, sorter, extra) => {
            if (extra.action !== 'sort') return
            const active = Array.isArray(sorter) ? sorter[0] : sorter
            setSort({
              sortName: active?.order && active.columnKey ? String(active.columnKey) : 'metadata.creationTimestamp',
              sortOrder: active?.order === 'ascend' ? 'asc' : 'desc',
            })
            setPagination((previous) => ({ ...previous, pageNum: 1 }))
          }}
          pagination={{
            current: pagination.pageNum,
            pageSize: pagination.pageSize,
            total,
            showSizeChanger: true,
            pageSizeOptions: [10, 20, 50, 100],
            onChange: (pageNum, pageSize) => setPagination({ pageNum: pageSize === pagination.pageSize ? pageNum : 1, pageSize }),
          }}
          locale={{ emptyText: search ? msg('没有匹配的 CRD') : msg('暂无{{0}} CRD', level === 'Cluster' ? msg('集群级') : msg('空间级')) }}
        />
      </Panel>
      <YamlEditorModal
        ctx={ctx}
        open={yamlOpen}
        title={yamlTitle}
        value={yamlContent}
        initialValue={initial}
        error={problem}
        readOnly={yamlReadOnly}
        submitting={yamlSaving}
        onChange={setYamlContent}
        onCancel={() => setYamlOpen(false)}
        onSubmit={saveDefinition}
      />
    </div>
  )
}

function CrdInstancesPage({ ctx, name, version }: { ctx: Context; name: string; version: string }) {
  const msg = useMessage()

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
  const [search, setSearch] = useState(() => new URLSearchParams(ctx.router.search).get('instance') || '')
  const [modal, holder] = Modal.useModal()
  const [original, setOriginal] = useState<KubeResource>()
  const [initial, setInitial] = useState('')
  const [problem, setProblem] = useState('')
  const definitionRights = useCrdRights(crdDefinition)

  const crdQuery = useQuery({
    queryKey: ['crd-detail', scope.cluster, name],
    queryFn: () => resourceApi.get(crdDefinition, { cluster: scope.cluster, name }) as Promise<CrdResource>,
    enabled: Boolean(scope.cluster && name),
  })
  const crd = crdQuery.data
  const definition = instanceDefinition(crd, version)
  const rights = useCrdRights(definition)
  const ready = Boolean(scope.cluster && definition && (!definition.namespaced || scope.namespace))
  const openCrdYaml = () => {
    if (!crd) return
    setOriginal(crd)
    setInitial(toYAML(crd))
    setProblem('')
    setYamlMode('crd')
    setYamlTitle(msg('{{0}} · CRD 定义 YAML', crd.metadata.name))
    setYamlContent(toYAML(crd))
    setYamlOpen(true)
  }
  const editCrdDefinition = () => {
    if (!crd) return
    modal.confirm({
      title: msg('编辑 CRD 定义'),
      content: msg('CRD 是集群级定义；修改会影响该类型的所有实例，并可能导致现有实例失效。'),
      okText: msg('继续编辑'),
      okButtonProps: { danger: true },
      cancelText: msg('取消'),
      onOk: openCrdYaml,
    })
  }
  const instanceQuery = useQuery({
    queryKey: ['crd-instances', scope.cluster, scope.namespace, name, version, pagination.pageNum, pagination.pageSize, sort, search],
    queryFn: () =>
      resourceApi.list(
        definition!,
        resourceContext(scope),
        {
          ...pagination,
          ...sort,
          selector: search ? 'metadata.name~' + search : undefined,
          sortFunc: sort.sortName === 'metadata.creationTimestamp' ? 'time' : 'string',
        },
        { silent: true },
      ),
    enabled: ready,
  })
  const rows = instanceQuery.data?.items || []
  const total = instanceQuery.data?.total ?? rows.length

  const saveInstance = async () => {
    setProblem('')
    setYamlSaving(true)
    try {
      const issue = validateYAML(yamlContent)
      if (issue) throw new Error(issue)
      const parsed = fromYAML<KubeResource>(yamlContent)
      if (yamlMode === 'crd') {
        if (!definitionRights.update || !original) throw new Error(msg('无定义编辑权限'))
        const next = checkCrd(parsed, original)
        await resourceApi.replace(crdDefinition, { cluster: scope.cluster, name: original.metadata.name }, next)
        await Promise.all(['crd-list', 'crd-detail', 'crd-instances'].map((key) => queryClient.invalidateQueries({ queryKey: [key] })))
        setYamlOpen(false)
        void message.success(msg('CRD 定义已保存并应用'))
        if (!instanceDefinition(next, version)) void ctx.router.navigate(scopedPath(ctx, instancePath(next, preferredVersion(next))))
        return
      }
      if (!definition || !ready) throw new Error(msg('请核对当前目标与可用版本'))
      const resource = checkInstance(parsed, definition, yamlMode === 'edit' ? original : undefined)
      const namespace = instanceNamespace(resource, definition.namespaced, scope)
      const context = instanceContext(scope.cluster, namespace, resource.metadata.name)
      if (yamlMode === 'create' && rights.create) {
        if (definition.namespaced) resource.metadata.namespace = namespace
        const accepted = await modal.confirm({
          title: namespace && namespace !== scope.namespace ? msg('创建到其他空间？') : msg('确认创建实例？'),
          content: scope.cluster + ' · ' + (namespace || msg('集群范围')) + ' · ' + definition.kind + ' · ' + resource.metadata.name,
          okText: msg('确认创建'),
          cancelText: msg('返回编辑'),
        })
        if (!accepted) return
        await resourceApi.create(definition, context, resource)
      } else if (yamlMode === 'edit' && rights.update && original)
        await resourceApi.replace(definition, { ...context, name: original.metadata.name }, resource)
      else throw new Error(msg('无相应操作权限'))
      await queryClient.invalidateQueries({ queryKey: ['crd-instances'] })
      setYamlOpen(false)
      void message.success(yamlMode === 'create' ? msg('实例已创建') : msg('修改已保存'))
      if (yamlMode === 'create') {
        const params = new URLSearchParams(ctx.router.search)
        if (namespace) params.set('namespace', namespace)
        params.set('instance', resource.metadata.name)
        setSearch(resource.metadata.name)
        setPagination((p) => ({ ...p, pageNum: 1 }))
        await ctx.router.navigate(instancePath(crd!, version) + '?' + params.toString())
      }
    } catch (reason) {
      setProblem(crdError(reason))
    } finally {
      setYamlSaving(false)
    }
  }
  const deleteMutation = useMutation({
    mutationFn: (resource: KubeResource) => resourceApi.delete(definition!, resourceContext(scope, resource.metadata.name)),
    onSuccess: async (_result, resource) => {
      void message.success(msg('{{0}} 已删除', resource.metadata.name))
      if (rows.length === 1 && pagination.pageNum > 1) setPagination((p) => ({ ...p, pageNum: p.pageNum - 1 }))
      await queryClient.invalidateQueries({ queryKey: ['crd-instances'] })
    },
  })

  const createInstance = () => {
    if (!definition) return
    setProblem('')
    setOriginal(undefined)
    const required = crd ? requiredFields(crd, version) : []
    const content =
      (required.length ? msg('# 定义声明的必填字段（子项仅在上层存在时适用）') + ' ' + required.join(msg('、')) + '\n' : '') +
      toYAML({
        apiVersion: definition.group + '/' + definition.version,
        kind: definition.kind,
        metadata: { name: 'example', namespace: definition.namespaced ? scope.namespace : undefined },
        spec: {},
      })
    setYamlMode('create')
    setYamlTitle(msg('创建') + ' ' + definition.kind)
    setInitial(content)
    setYamlContent(content)
    setYamlOpen(true)
  }

  const openInstanceYaml = async (resource: KubeResource, mode: 'view' | 'edit') => {
    if (!definition) return
    try {
      const loaded = mode === 'edit' ? await resourceApi.get(definition, resourceContext(scope, resource.metadata.name)) : resource
      setProblem('')
      setInitial(toYAML(loaded))
      setOriginal(loaded)
      setYamlMode(mode)
      setYamlTitle(`${resource.metadata.name} · ${mode === 'edit' ? msg('编辑 YAML') : 'YAML'}`)
      setYamlContent(toYAML(loaded))
      setYamlOpen(true)
    } catch (error) {
      void message.error(userFacingError(error))
    }
  }

  return (
    <div>
      {holder}
      <PageHeader
        breadcrumbs={[msg('资源控制台'), msg('自定义资源'), name]}
        title={name || msg('自定义资源详情')}
        description={crd ? `${crd.spec?.names?.kind || 'CustomResource'} · ${version}` : msg('加载 CRD 定义')}
        actions={
          <>
            <Button
              onClick={() =>
                void ctx.router.navigate(scopedPath(ctx, `/control/crd/${crd?.spec?.scope === 'Namespaced' ? 'Namespaced' : 'Cluster'}`))
              }
            >
              {msg('返回列表')}
            </Button>
            <Button
              icon={<RefreshCw size={14} />}
              loading={crdQuery.isFetching || instanceQuery.isFetching}
              onClick={() => {
                void crdQuery.refetch()
                if (ready) void instanceQuery.refetch()
              }}
            >
              {msg('刷新')}
            </Button>
            <Button type="primary" icon={<Plus size={14} />} disabled={!ready || !rights.create} onClick={createInstance}>
              {msg('创建')} {definition?.kind || msg('实例')}
            </Button>
          </>
        }
      />
      {rights.notice}
      {crdQuery.isError ? (
        <Alert className="mb-4" type="error" showIcon message={msg('CRD 定义加载失败')} description={userFacingError(crdQuery.error)} />
      ) : null}
      {definition?.namespaced && !scope.namespace ? (
        <Alert className="mb-4" type="warning" showIcon message={msg('命名空间级自定义资源需要先选择空间')} />
      ) : null}
      {!definition && crd ? (
        <Alert className="mb-4" type="warning" showIcon message={msg('此版本已停用或定义不完整，请选择可用版本。')} />
      ) : null}
      {instanceQuery.isError ? (
        <Alert
          className="mb-4"
          type="error"
          showIcon
          message={msg('实例列表刷新失败')}
          description={userFacingError(instanceQuery.error)}
        />
      ) : null}
      {crd ? (
        <Panel className="mb-4">
          <PanelBody>
            <Section
              title={msg('定义信息')}
              extra={
                <Button
                  size="small"
                  icon={<FileCode2 size={13} />}
                  disabled={!crd || !definitionRights.update}
                  title={!definitionRights.update ? msg('当前账号不可编辑 CRD 定义') : undefined}
                  onClick={editCrdDefinition}
                >
                  {msg('编辑 CRD 定义')}
                </Button>
              }
            >
              <FieldGrid>
                {[
                  [msg('API 组'), crd.spec?.group || '—'],
                  ['Kind', crd.spec?.names?.kind || '—'],
                  [msg('复数名称'), crd.spec?.names?.plural || '—'],
                  [msg('作用域'), crd.spec?.scope || '—'],
                  [msg('当前版本'), version || '—'],
                  [msg('创建时间'), formatDate(crd.metadata.creationTimestamp, true) || '—'],
                ].map(([label, value]) => (
                  <Field key={label} label={label}>
                    <Typography.Text className="font-mono">{value}</Typography.Text>
                  </Field>
                ))}
              </FieldGrid>
            </Section>
            <SectionTitle className="mt-4 mb-2">{msg('可用版本')}</SectionTitle>
            <Space wrap>
              {versionsOf(crd).map((entry) => (
                <Button
                  size="small"
                  key={entry.name}
                  disabled={entry.served === false}
                  type={entry.name === version ? 'primary' : 'default'}
                  onClick={() => void ctx.router.navigate(scopedPath(ctx, instancePath(crd, entry.name)))}
                >
                  {entry.name}
                  {entry.storage ? ' ' + msg('· 存储版本') : ''}
                  {entry.served === false ? ' ' + msg('· 已停用') : entry.name === version ? ' ' + msg('· 当前') : ''}
                </Button>
              ))}
              {!versionsOf(crd).length ? <Typography.Text type="secondary">{msg('CRD 未声明版本列表')}</Typography.Text> : null}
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
              <Typography.Text type="secondary">
                {definition?.namespaced ? scope.namespace || msg('未选择空间') : msg('集群范围')}
              </Typography.Text>
              <Input.Search
                allowClear
                placeholder={msg('筛选实例名称')}
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value)
                  setPagination((p) => ({ ...p, pageNum: 1 }))
                }}
              />
              <span>
                {msg('共')} {total} {msg('项')}
              </span>
            </Space>
          }
          end={
            <Typography.Text type="secondary">
              {msg('共')} {total} {msg('个实例')}
            </Typography.Text>
          }
        />
        <Table
          rowKey={(resource) => resource.metadata.uid || resource.metadata.name}
          loading={instanceQuery.isLoading}
          dataSource={rows}
          onChange={(_pagination, _filters, sorter, extra) => {
            if (extra.action !== 'sort') return
            const active = Array.isArray(sorter) ? sorter[0] : sorter
            setSort({
              sortName: active?.order && active.columnKey ? String(active.columnKey) : 'metadata.creationTimestamp',
              sortOrder: active?.order === 'ascend' ? 'asc' : 'desc',
            })
            setPagination((previous) => ({ ...previous, pageNum: 1 }))
          }}
          columns={[
            {
              title: msg('名称'),
              key: 'metadata.name',
              sorter: true,
              render: (_value, resource) => (
                <Space>
                  <Boxes size={14} />
                  <strong>{resource.metadata.name}</strong>
                </Space>
              ),
            },
            definition?.namespaced
              ? { title: msg('命名空间'), render: (_value, resource) => resource.metadata.namespace || '—' }
              : { title: msg('作用域'), render: () => msg('集群范围') },
            { title: msg('API 版本'), render: (_value, resource) => resource.apiVersion || `${definition?.group}/${version}` },
            {
              title: msg('创建时间'),
              width: 176,
              key: 'metadata.creationTimestamp',
              sorter: true,
              render: (_, resource) => formatDate(resource.metadata.creationTimestamp),
            },
            {
              title: msg('操作'),
              width: 210,
              align: 'right',
              render: (_value, resource) => (
                <Space size={2}>
                  <Button type="link" size="small" onClick={() => void openInstanceYaml(resource, 'view')}>
                    YAML
                  </Button>
                  <Button type="link" size="small" disabled={!rights.update} onClick={() => void openInstanceYaml(resource, 'edit')}>
                    {msg('编辑')}
                  </Button>
                  <Button
                    disabled={!rights.delete}
                    type="link"
                    size="small"
                    danger
                    onClick={() =>
                      modal.confirm({
                        title: msg('删除自定义资源实例'),
                        content:
                          scope.cluster +
                          ' · ' +
                          (definition?.namespaced ? resource.metadata.namespace || scope.namespace : msg('集群范围')) +
                          ' · ' +
                          definition?.kind +
                          ' · ' +
                          resource.metadata.name +
                          msg('，删除后无法恢复。'),
                        okText: msg('确认删除'),
                        okButtonProps: { danger: true },
                        onOk: () => deleteMutation.mutateAsync(resource),
                      })
                    }
                  >
                    {msg('删除')}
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
            onChange: (pageNum, pageSize) => setPagination({ pageNum: pageSize === pagination.pageSize ? pageNum : 1, pageSize }),
          }}
          locale={{ emptyText: ready ? msg('暂无 {{0}} 实例', definition?.kind || msg('自定义资源')) : msg('等待集群与空间信息') }}
        />
      </Panel>
      <YamlEditorModal
        ctx={ctx}
        open={yamlOpen}
        title={yamlTitle}
        value={yamlContent}
        initialValue={initial}
        error={problem}
        readOnly={yamlMode === 'view'}
        submitting={yamlSaving}
        onChange={setYamlContent}
        onCancel={() => setYamlOpen(false)}
        onSubmit={saveInstance}
      />
    </div>
  )
}

function CrdRoute({ ctx, params, instances = false }: { ctx: Context; params: PageProps['params']; instances?: boolean }) {
  const scope = useScopeState()
  const key = [scope.cluster, scope.namespace, params.level, params.name, params.version].join(':')
  return instances ? (
    <CrdInstancesPage key={key} ctx={ctx} name={params.name || ''} version={params.version || ''} />
  ) : (
    <CrdListPage key={key} ctx={ctx} level={params.level === 'Namespaced' ? 'Namespaced' : 'Cluster'} />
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
      component: (navProps) => <NavItem navProps={navProps} path="/control/crd/Cluster" label={msg('自定义资源')} icon={FileCode2} />,
    })
    ctx.router.registerRedirect('/control/crd', '/control/crd/Cluster')
    ctx.ui.place('page', {
      id: 'crd-list',
      order: 50,
      path: '/control/crd/:level',
      area: 'control',
      label: '自定义资源',
      showScope: true,
      component: (props: PageProps) => <CrdRoute ctx={ctx} params={props.params} />,
    })
    ctx.ui.place('page', {
      id: 'crd-instances',
      order: 51,
      path: '/control/crd/:level/:name/:version',
      area: 'control',
      label: '自定义资源详情',
      showScope: true,
      component: (props: PageProps) => <CrdRoute ctx={ctx} params={props.params} instances />,
    })
  },
}
