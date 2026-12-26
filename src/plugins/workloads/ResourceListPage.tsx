import type { Context } from '@deepseek-ai/cordis'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Dropdown, Input, InputNumber, Modal, Select, Space, Table, Tag, Typography, message } from 'antd'
import type { MenuProps, TableColumnsType } from 'antd'
import { Box, FileCode2, MoreHorizontal, Plus, RefreshCw, Search, TerminalSquare } from 'lucide-react'
import { useEffect, useState } from 'react'
import { resourceApi } from '@/api/resource'
import { useResourceDefinition } from '@/api/resource-catalog'
import { getResourceConfig, valueForColumn, type ResourceColumn, type ResourceConfig } from '@/config/resources'
import {
  AUTO_REFRESH_MS,
  SEARCH_DEBOUNCE_MS,
  batchDeleteMessage,
  listStateKey,
  pageAfterSort,
  pruneSelection,
  readListState,
  searchSelector,
  selectableIds,
  type PersistedListState,
} from '@/domain/list-controls'
import { PageHeader } from '@/shell/components/PageHeader'
import { ErrorState, StatusBadge } from '@/shell/components/feedback.tsx'
import { Panel, PanelToolbar } from '@/shell/components/primitives.tsx'
import { statusLabel } from '@/domain/status-label'
import { useScopeState } from '@/shell/scope-service'
import { useMediaQuery } from '@/shell/use-media-query'
import type { PageProps } from '@/shell/ui-service'
import type { KubeResource, PaginationQuery } from '@/types/api'
import { formatDate } from '@/utils/format'
import { fromYAML, toYAML, validateYAML } from '@/utils/yaml'
import { containerNames, protectedSecret, record, resourceContext, scopeReady, scopedPath, userFacingError } from '../shared'
import { YamlEditorModal as YamlModal } from '../shared'

const PAGE_SIZES = [10, 20, 50, 100]

function columnValue(resource: KubeResource, column: ResourceColumn) {
  const value = valueForColumn(resource, column)
  if (column.kind === 'status') return <StatusBadge status={value}>{statusLabel(value)}</StatusBadge>
  return column.kind === 'date' ? formatDate(value) : value
}

export function ResourceListPage({ ctx, config }: { ctx: Context; config: ResourceConfig }) {
  const scope = useScopeState()
  // A selection, an open action or placeholder rows must never carry over to another target.
  return <ScopedResourceList key={listStateKey(scope.cluster, scope.namespace, config.key)} ctx={ctx} config={config} scope={scope} />
}

function ScopedResourceList({ ctx, config, scope }: { ctx: Context; config: ResourceConfig; scope: ReturnType<typeof useScopeState> }) {
  const compact = useMediaQuery('(max-width: 991px)')
  // The definition speaks the version the scope's own cluster serves, read
  // from the platform's resource catalogue rather than a literal baked at
  // build time — a beta-spelled resource lands right on an old cluster and
  // a removed one never gets asked of a new one.
  const clusterInfo = scope.clusters.find((c) => c.clusterName === scope.cluster)
  const effectiveConfig = useResourceDefinition(config, clusterInfo)
  const queryClient = useQueryClient()
  const persistedKey = listStateKey(scope.cluster, scope.namespace, config.key)
  const initial = readListState(window.sessionStorage.getItem(persistedKey), {
    keyword: '',
    pageNum: 1,
    pageSize: 10,
    sortName: 'metadata.creationTimestamp',
    sortOrder: 'desc',
  })
  const [searchInput, setSearchInput] = useState(initial.keyword)
  const [search, setSearch] = useState(initial.keyword)
  const [pagination, setPagination] = useState<Pick<PaginationQuery, 'pageNum' | 'pageSize'>>({
    pageNum: initial.pageNum,
    pageSize: initial.pageSize,
  })
  const [sort, setSort] = useState<{ sortName: string; sortOrder: 'asc' | 'desc' }>({
    sortName: initial.sortName,
    sortOrder: initial.sortOrder,
  })
  const [autoRefresh, setAutoRefresh] = useState(false)
  const [selectedKeys, setSelectedKeys] = useState<string[]>([])
  const [yamlOpen, setYamlOpen] = useState(false)
  const [yamlContent, setYamlContent] = useState('')
  const [yamlTarget, setYamlTarget] = useState<KubeResource>()
  const [yamlSaving, setYamlSaving] = useState(false)
  const [scaleOpen, setScaleOpen] = useState(false)
  const [scaleTarget, setScaleTarget] = useState<KubeResource>()
  const [replicas, setReplicas] = useState(1)
  const [scaleSaving, setScaleSaving] = useState(false)

  // The Vue list filtered as the operator typed; the rewrite required Enter.
  useEffect(() => {
    const handle = setTimeout(() => {
      setSearch((current) => {
        const next = searchInput.trim()
        if (next !== current) setPagination((page) => ({ ...page, pageNum: 1 }))
        return next
      })
    }, SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(handle)
  }, [searchInput])

  const ready = scopeReady(scope, config)
  const writeAllowed = ctx.scope.canWrite(config.key) || ctx.scope.canWrite(config.plural)
  const queryKey = ['resource-list', config.key, scope.cluster, scope.namespace, search, pagination.pageNum, pagination.pageSize, sort]
  const listQuery = useQuery({
    queryKey,
    queryFn: () =>
      resourceApi.list(
        effectiveConfig,
        resourceContext(scope),
        {
          ...pagination,
          selector: searchSelector(search),
          ...sort,
          sortFunc: sort.sortName === 'metadata.creationTimestamp' ? 'time' : 'string',
        },
        { silent: true },
      ),
    enabled: ready,
    placeholderData: keepPreviousData,
    refetchInterval: autoRefresh ? AUTO_REFRESH_MS : false,
  })

  const deleteMutation = useMutation({
    mutationFn: (resource: KubeResource) => resourceApi.delete(config, resourceContext(scope, resource.metadata.name)),
    onSuccess: async (_result, resource) => {
      void message.success(`${resource.metadata.name} 已删除`)
      await queryClient.invalidateQueries({ queryKey: ['resource-list', config.key] })
    },
  })

  const batchDeleteMutation = useMutation({
    mutationFn: async (keys: string[]) => {
      const targets = rows.filter((row) => keys.includes(row.metadata.uid || row.metadata.name))
      const results = await Promise.allSettled(
        targets.map((row) => resourceApi.delete(effectiveConfig, resourceContext(scope, row.metadata.name))),
      )
      const failed = results.filter((result) => result.status === 'rejected').length
      return { total: targets.length, failed }
    },
    onSuccess: async ({ total, failed }) => {
      // Deleting in parallel means a partial failure must be reported, not
      // hidden behind a single success message.
      if (failed) void message.warning(`${total - failed} 项已删除，${failed} 项失败`)
      else void message.success(`已删除 ${total} 项资源`)
      setSelectedKeys([])
      await queryClient.invalidateQueries({ queryKey: ['resource-list', config.key] })
    },
  })

  const restartMutation = useMutation({
    mutationFn: (resource: KubeResource) =>
      resourceApi.patch(
        config,
        resourceContext(scope, resource.metadata.name),
        {
          spec: {
            template: {
              metadata: {
                annotations: { 'kubectl.kubernetes.io/restartedAt': new Date().toISOString() },
              },
            },
          },
        },
        'merge',
      ),
    onSuccess: async (_result, resource) => {
      void message.success(`${resource.metadata.name} 已触发重建`)
      await queryClient.invalidateQueries({ queryKey: ['resource-list', config.key] })
    },
  })

  const evictMutation = useMutation({
    mutationFn: (resource: KubeResource) =>
      resourceApi.evictPod(scope.cluster, scope.namespace, resource.metadata.name, {
        apiVersion: 'policy/v1',
        kind: 'Eviction',
        metadata: { name: resource.metadata.name, namespace: scope.namespace },
      }),
    onSuccess: async (_result, resource) => {
      void message.success(`${resource.metadata.name} 的驱逐请求已提交`)
      await queryClient.invalidateQueries({ queryKey: ['resource-list', config.key] })
    },
  })

  // Keep the page state across a reload, per cluster and space.
  useEffect(() => {
    const state: PersistedListState = { keyword: search, pageNum: pagination.pageNum, pageSize: pagination.pageSize, ...sort }
    window.sessionStorage.setItem(persistedKey, JSON.stringify(state))
  }, [persistedKey, search, pagination.pageNum, pagination.pageSize, sort])

  const rows = listQuery.data?.items || []
  // A scope change replaces the rows, so a key the new page does not hold is
  // not selected any more -- derived here rather than reset in an effect, which
  // would re-render once more than the table needs.
  const visibleSelection = pruneSelection(
    selectedKeys,
    selectableIds(
      rows.map((row) => ({ name: row.metadata.uid || row.metadata.name, protected: protectedSecret(row) })),
      writeAllowed,
    ),
  )
  const total = listQuery.data?.total ?? rows.length

  const navigate = (path: string) => void ctx.router.navigate(scopedPath(ctx, path))
  const detailPath = (resource: KubeResource) => `/control/${config.key}/${encodeURIComponent(resource.metadata.name)}/info`
  const editPath = (resource: KubeResource) => `/control/${config.key}/${encodeURIComponent(resource.metadata.name)}/edit`

  const openYaml = async (resource: KubeResource) => {
    try {
      const loaded = await resourceApi.get(effectiveConfig, resourceContext(scope, resource.metadata.name))
      setYamlTarget(loaded)
      setYamlContent(toYAML(loaded))
      setYamlOpen(true)
    } catch (error) {
      void message.error(userFacingError(error))
    }
  }

  const saveYaml = async () => {
    const issue = validateYAML(yamlContent)
    if (issue) {
      void message.warning(issue)
      return
    }
    if (!yamlTarget) return
    setYamlSaving(true)
    try {
      await resourceApi.replace(effectiveConfig, resourceContext(scope, yamlTarget.metadata.name), fromYAML(yamlContent))
      void message.success('YAML 已保存并应用')
      setYamlOpen(false)
      await queryClient.invalidateQueries({ queryKey: ['resource-list', config.key] })
    } catch (error) {
      void message.error(userFacingError(error))
    } finally {
      setYamlSaving(false)
    }
  }

  const openScale = (resource: KubeResource) => {
    setScaleTarget(resource)
    setReplicas(Number(record(resource.spec).replicas ?? 1))
    setScaleOpen(true)
  }

  const saveScale = async () => {
    if (!scaleTarget || !Number.isInteger(replicas) || replicas < 0 || replicas > 1000) {
      void message.warning('副本数必须是 0-1000 的整数')
      return
    }
    setScaleSaving(true)
    try {
      await resourceApi.patch(config, resourceContext(scope, scaleTarget.metadata.name), { spec: { replicas } }, 'merge')
      void message.success(`副本数已调整为 ${replicas}`)
      setScaleOpen(false)
      await queryClient.invalidateQueries({ queryKey: ['resource-list', config.key] })
    } catch (error) {
      void message.error(userFacingError(error))
    } finally {
      setScaleSaving(false)
    }
  }

  const confirmDelete = (resource: KubeResource) => {
    if (protectedSecret(resource)) {
      void message.warning('默认镜像拉取 Secret 不能删除')
      return
    }
    Modal.confirm({
      title: '删除资源',
      content: `删除后无法恢复，确定删除 ${config.shortTitle} “${resource.metadata.name}” 吗？`,
      okText: '确认删除',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: () => deleteMutation.mutateAsync(resource),
    })
  }

  const confirmRestart = (resource: KubeResource) => {
    Modal.confirm({
      title: '重建工作负载',
      content: `将按滚动策略重建 ${resource.metadata.name} 的副本，是否继续？`,
      okText: '确认重建',
      cancelText: '取消',
      onOk: () => restartMutation.mutateAsync(resource),
    })
  }

  const confirmEvict = (resource: KubeResource) => {
    Modal.confirm({
      title: '驱逐 Pod',
      content: `驱逐会终止 Pod ${resource.metadata.name}，并由其控制器重建；确定继续吗？`,
      okText: '确认驱逐',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: () => evictMutation.mutateAsync(resource),
    })
  }

  const openTerminal = (resource: KubeResource) => {
    void ctx.actions.invoke('shell', {
      cluster: scope.cluster,
      namespace: scope.namespace,
      pod: resource.metadata.name,
      container: containerNames(resource)[0],
    })
  }

  const moreActions = (resource: KubeResource): MenuProps['items'] => [
    compact ? { key: 'detail', label: '详情', onClick: () => navigate(detailPath(resource)) } : null,
    compact && config.canEdit ? { key: 'edit', label: '设置', disabled: !writeAllowed, onClick: () => navigate(editPath(resource)) } : null,
    compact && config.canScale ? { key: 'scale', label: '调整副本数', disabled: !writeAllowed, onClick: () => openScale(resource) } : null,
    compact && config.key === 'pods' && ctx.actions.has('shell')
      ? { key: 'shell', label: '终端', onClick: () => openTerminal(resource) }
      : null,
    {
      key: 'yaml',
      label: '查看 YAML',
      onClick: () => void openYaml(resource),
    },
    config.canRestart
      ? {
          key: 'restart',
          label: '滚动重启',
          disabled: !writeAllowed,
          onClick: () => confirmRestart(resource),
        }
      : null,
    config.key === 'deployments'
      ? {
          key: 'update-image',
          label: '滚动更新镜像',
          disabled: !writeAllowed,
          onClick: () => navigate(`/control/${config.key}/${encodeURIComponent(resource.metadata.name)}/updateImage`),
        }
      : null,
    config.key === 'pods'
      ? {
          key: 'logs',
          label: '查看日志',
          onClick: () => navigate(`/control/pods/${encodeURIComponent(resource.metadata.name)}/log`),
        }
      : null,
    config.key === 'pods'
      ? {
          key: 'evict',
          label: <span className="text-danger">驱逐 Pod</span>,
          disabled: !writeAllowed,
          onClick: () => confirmEvict(resource),
        }
      : null,
    {
      key: 'delete',
      label: <span className="text-danger">删除</span>,
      disabled: !writeAllowed || protectedSecret(resource),
      onClick: () => confirmDelete(resource),
    },
  ]

  const actionMenu = (resource: KubeResource) => (
    <Dropdown trigger={['click']} menu={{ items: moreActions(resource) }}>
      <Button
        type="text"
        size={compact ? 'large' : 'small'}
        aria-label={`${resource.metadata.name} 更多操作`}
        icon={<MoreHorizontal size={compact ? 20 : 15} />}
      />
    </Dropdown>
  )

  const changeSort = (sortName: string, sortOrder: 'asc' | 'desc') => {
    setSort({ sortName, sortOrder })
    setPagination((current) => ({ ...current, pageNum: pageAfterSort() }))
  }

  // Keep identity and actions in one cell so a sticky column cannot cover the name.
  const compactColumns: TableColumnsType<KubeResource> = [
    {
      title: (
        <Select
          aria-label="资源排序"
          variant="borderless"
          value={`${sort.sortName}:${sort.sortOrder}`}
          options={config.columns
            .filter((column) => column.sortable)
            .flatMap((column) =>
              (['asc', 'desc'] as const).map((order) => ({
                value: `${column.prop}:${order}`,
                label: `${column.label} · ${order === 'asc' ? '升序' : '降序'}`,
                field: column.prop,
                order,
              })),
            )}
          onChange={(_, option) => {
            if (option && !Array.isArray(option)) changeSort(option.field, option.order)
          }}
        />
      ),
      key: 'resource',
      render: (_, resource) => (
        <article className="min-w-0 [overflow-wrap:anywhere]" aria-label={resource.metadata.name}>
          <div className="flex items-start justify-between gap-2">
            <button
              type="button"
              className="min-w-0 cursor-pointer border-0 bg-transparent px-0 py-2 text-left font-semibold text-brand"
              onClick={() => navigate(detailPath(resource))}
            >
              {resource.metadata.name}
            </button>
            {actionMenu(resource)}
          </div>
          <div className="mb-2 text-xs text-ink-sub">空间 · {resource.metadata.namespace || scope.namespace}</div>
          {config.columns
            .filter((column) => column.kind === 'status')
            .map((column) => (
              <div key={column.prop}>{columnValue(resource, column)}</div>
            ))}
          <dl className="m-0 mt-2 grid gap-1 text-xs">
            {config.columns
              .filter((column) => column.prop !== 'metadata.name' && column.kind !== 'status')
              .map((column) => (
                <div key={column.prop} className="flex gap-2">
                  <dt className="shrink-0 text-ink-sub">{column.label}</dt>
                  <dd className="m-0 min-w-0">{columnValue(resource, column)}</dd>
                </div>
              ))}
          </dl>
        </article>
      ),
    },
  ]

  const columns: TableColumnsType<KubeResource> = [
    ...config.columns.map((column) => ({
      title: column.label,
      key: column.prop,
      width: column.width,
      ellipsis: true,
      sorter: column.sortable,
      render: (_value: unknown, row: KubeResource) =>
        column.prop === 'metadata.name' ? (
          <Button type="link" styles={{ root: { paddingInline: 0 } }} onClick={() => navigate(detailPath(row))}>
            <Space size={7}>
              <Box size={14} />
              <strong>{row.metadata.name}</strong>
            </Space>
          </Button>
        ) : (
          columnValue(row, column)
        ),
    })),
    {
      title: '操作',
      key: 'actions',
      fixed: 'right',
      width: config.canScale || config.key === 'pods' ? 230 : 178,
      align: 'right',
      render: (_value, resource) => (
        <Space size={2} wrap>
          <Button type="link" size="small" onClick={() => navigate(detailPath(resource))}>
            详情
          </Button>
          {config.canEdit ? (
            <Button type="link" size="small" disabled={!writeAllowed} onClick={() => navigate(editPath(resource))}>
              设置
            </Button>
          ) : null}
          {config.canScale ? (
            <Button
              type="link"
              size="small"
              disabled={!writeAllowed}
              aria-label={`${resource.metadata.name} 调整副本数`}
              onClick={() => openScale(resource)}
            >
              副本数
            </Button>
          ) : null}
          {config.key === 'pods' && ctx.actions.has('shell') ? (
            <Button type="link" size="small" icon={<TerminalSquare size={13} />} onClick={() => openTerminal(resource)}>
              终端
            </Button>
          ) : null}
          {actionMenu(resource)}
        </Space>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        breadcrumbs={['资源控制台', scope.namespace || '未选择空间']}
        title={config.title}
        description={config.description}
        actions={
          <>
            <Button
              icon={<FileCode2 size={14} />}
              disabled={!ctx.actions.has('yaml') || !scope.cluster}
              onClick={() => void ctx.actions.invoke('yaml')}
            >
              YAML 编排
            </Button>
            <Button icon={<RefreshCw size={14} />} loading={listQuery.isFetching} onClick={() => void listQuery.refetch()}>
              刷新
            </Button>
            {config.canCreate ? (
              <Button
                type="primary"
                icon={<Plus size={14} />}
                disabled={!writeAllowed}
                onClick={() => navigate(`/control/${config.key}/create`)}
              >
                {config.createLabel || `创建${config.shortTitle}`}
              </Button>
            ) : null}
          </>
        }
      />
      {!ready ? (
        <Alert className="mb-4" type="warning" showIcon message={scope.cluster ? '请选择一个空间后再加载资源' : '请先选择集群和空间'} />
      ) : null}
      {listQuery.isError ? (
        <ErrorState title="资源刷新失败，当前仍显示上次成功加载的数据。" description={userFacingError(listQuery.error)} className="mb-4" />
      ) : null}
      <Panel>
        <PanelToolbar
          start={
            <>
              <div className="w-[min(320px,48vw)]">
                <Input
                  allowClear
                  prefix={<Search size={14} />}
                  placeholder="按名称搜索…"
                  value={searchInput}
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
              {search ? <Typography.Text type="secondary">筛选结果 {total} 项</Typography.Text> : null}
            </>
          }
          end={
            <>
              {!writeAllowed ? <Tag>只读权限</Tag> : null}
              <Space wrap className="max-w-full">
                <Button
                  size="small"
                  type={autoRefresh ? 'primary' : 'default'}
                  aria-pressed={autoRefresh}
                  onClick={() => setAutoRefresh((value) => !value)}
                >
                  {autoRefresh ? '自动刷新 30s' : '自动刷新'}
                </Button>
                {visibleSelection.length ? (
                  <Button
                    size="small"
                    danger
                    loading={batchDeleteMutation.isPending}
                    onClick={() =>
                      Modal.confirm({
                        title: '批量删除资源',
                        content: batchDeleteMessage(visibleSelection),
                        okText: '确认删除',
                        okButtonProps: { danger: true },
                        onOk: () => batchDeleteMutation.mutateAsync(visibleSelection),
                      })
                    }
                  >
                    删除已选 {visibleSelection.length} 项
                  </Button>
                ) : null}
                <Typography.Text type="secondary">共 {total} 项</Typography.Text>
                {compact && (
                  <Select
                    aria-label="每页条数"
                    size="small"
                    value={pagination.pageSize}
                    options={PAGE_SIZES.map((value) => ({ value, label: `${value} 条/页` }))}
                    onChange={(pageSize) => setPagination({ pageNum: 1, pageSize })}
                  />
                )}
              </Space>
            </>
          }
        />
        <Table<KubeResource>
          rowKey={(row) => row.metadata.uid || row.metadata.name}
          loading={listQuery.isLoading}
          columns={compact ? compactColumns : columns}
          dataSource={rows}
          tableLayout={compact ? 'fixed' : undefined}
          scroll={compact ? undefined : { x: 900 }}
          rowSelection={
            writeAllowed
              ? {
                  selectedRowKeys: visibleSelection,
                  getCheckboxProps: (row) => ({ disabled: protectedSecret(row), 'aria-label': `选择 ${row.metadata.name}` }),
                  onChange: (keys) => setSelectedKeys(keys.map(String)),
                }
              : undefined
          }
          onChange={(_pagination, _filters, sorter, extra) => {
            if (extra.action !== 'sort') return
            // The Vue list sorted on the server; a sorter without an onChange
            // only reorders the rows of the page it is looking at.
            const active = Array.isArray(sorter) ? sorter[0] : sorter
            const sortName = active?.order && active.columnKey ? String(active.columnKey) : 'metadata.creationTimestamp'
            changeSort(sortName, active?.order === 'ascend' ? 'asc' : 'desc')
          }}
          pagination={{
            current: pagination.pageNum,
            pageSize: pagination.pageSize,
            total,
            pageSizeOptions: PAGE_SIZES,
            simple: compact,
            showSizeChanger: !compact,
            onChange: (pageNum, pageSize) => setPagination({ pageNum, pageSize }),
          }}
          locale={{
            emptyText: listQuery.isError
              ? '资源加载失败，请检查连接后重试'
              : search
                ? '没有匹配的资源，请调整搜索关键词'
                : `${config.shortTitle} 还没有资源。可以从右上角创建，或切换 YAML 编排导入已有配置。`,
          }}
        />
      </Panel>

      <YamlModal
        ctx={ctx}
        open={yamlOpen}
        title={`${yamlTarget?.metadata.name || ''} · YAML`}
        value={yamlContent}
        readOnly={config.key === 'pods' || !writeAllowed}
        readOnlyReason={
          config.key === 'pods'
            ? 'Pod 由控制器管理，不支持在此直接修改 YAML。'
            : !writeAllowed
              ? '当前账号没有修改该资源的权限，仅可查看。'
              : undefined
        }
        submitting={yamlSaving}
        onChange={setYamlContent}
        onCancel={() => setYamlOpen(false)}
        onSubmit={saveYaml}
      />

      <Modal
        open={scaleOpen}
        title="调整副本数"
        okText="确认调整"
        cancelText="取消"
        confirmLoading={scaleSaving}
        onCancel={() => setScaleOpen(false)}
        onOk={() => void saveScale()}
      >
        <Typography.Paragraph type="secondary">
          为{' '}
          <strong className="[overflow-wrap:anywhere]">
            {scaleTarget?.metadata.namespace || scope.namespace} / {scaleTarget?.metadata.name}
          </strong>{' '}
          设置期望副本数。
        </Typography.Paragraph>
        <InputNumber min={0} max={1000} value={replicas} onChange={(value) => setReplicas(Number(value ?? 0))} />
      </Modal>
    </div>
  )
}

export function WorkloadListContribution({ ctx, params }: { ctx: Context; params: PageProps['params'] }) {
  const config = getResourceConfig(params.workload || '')
  if (!config) {
    return <ErrorState title="未知资源类型" description={`/control/${params.workload || ''}/list 没有对应的资源定义。`} />
  }
  return <ResourceListPage ctx={ctx} config={config} />
}
