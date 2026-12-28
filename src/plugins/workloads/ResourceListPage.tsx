import { useMessage } from '@/shell/i18n/messages'
import type { Context } from '@deepseek-ai/cordis'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Dropdown, Input, Modal, Select, Space, Table, Tag, Typography, message } from 'antd'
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
import { replicaProgress } from '@/domain/resource-facts'
import { useScopeState } from '@/shell/scope-service'
import { useCompactLayout } from '@/shell/use-media-query'
import type { PageProps } from '@/shell/ui-service'
import type { KubeResource, PaginationQuery } from '@/types/api'
import { formatDate } from '@/utils/format'
import { fromYAML, toYAML, validateYAML } from '@/utils/yaml'
import { deleteSelected, objectIdentity, podImpact, restartImpact, validateObjectEdit } from '@/domain/resource-actions'
import { DeleteImpact, ScaleDialog, TerminalDialog } from './ResourceActions'
import { protectedSecret, resourceContext, scopeReady, scopedPath, userFacingError } from '../shared'
import { YamlEditorModal as YamlModal } from '../shared'

const PAGE_SIZES = [10, 20, 50, 100]
const TABLE_WIDTH = 900

function replicaTone(resource: KubeResource, column: ResourceColumn) {
  const daemon = column.prop === 'status.numberReady'
  if (column.prop !== 'status' && !daemon) return
  const { desired, ready } = replicaProgress(resource, daemon)
  if (typeof desired !== 'number' || desired <= 0 || typeof ready !== 'number') return
  return ready === desired ? 'success' : 'warning'
}

function columnValue(resource: KubeResource, column: ResourceColumn) {
  const value = valueForColumn(resource, column)
  if (column.kind === 'status')
    return (
      <StatusBadge status={value} tone={replicaTone(resource, column)}>
        {statusLabel(value)}
      </StatusBadge>
    )
  return column.kind === 'date' ? formatDate(value) : value
}

export function ResourceListPage({ ctx, config }: { ctx: Context; config: ResourceConfig }) {
  const scope = useScopeState()
  // A selection, an open action or placeholder rows must never carry over to another target.
  return <ScopedResourceList key={listStateKey(scope.cluster, scope.namespace, config.key)} ctx={ctx} config={config} scope={scope} />
}

function ScopedResourceList({ ctx, config, scope }: { ctx: Context; config: ResourceConfig; scope: ReturnType<typeof useScopeState> }) {
  const msg = useMessage()

  const compact = useCompactLayout(TABLE_WIDTH + 2)
  const phone = useCompactLayout(560)
  const narrowActions = useCompactLayout(286)
  const narrowTable = useCompactLayout(1060)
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
  const [modal, holder] = Modal.useModal()
  const [terminal, setTerminal] = useState<KubeResource>()
  const [failures, setFailures] = useState<Awaited<ReturnType<typeof deleteSelected>>>([])
  const identity = (item: KubeResource) => objectIdentity(scope.cluster, scope.namespace, config.kind, item)
  const impact = (item: KubeResource) => (
    <DeleteImpact key={item.metadata.name} item={item} kind={config.kind} cluster={scope.cluster} namespace={scope.namespace} />
  )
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

  const ready = scopeReady(scope, config) && !scope.loading
  const writeAllowed = ready && (ctx.scope.canWrite(config.key) || ctx.scope.canWrite(config.plural))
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
      void message.success(msg('{{0}} 已删除', resource.metadata.name))
      await queryClient.invalidateQueries({ queryKey: ['resource-list', config.key] })
    },
  })

  const batchDeleteMutation = useMutation({
    mutationFn: async (targets: KubeResource[]) =>
      deleteSelected(targets, (row) => resourceApi.delete(effectiveConfig, resourceContext(scope, row.metadata.name))),
    onSuccess: async (failed, targets) => {
      const attempted = new Set(targets.map((row) => row.metadata.name))
      const remaining = failures.filter((f) => !attempted.has(f.item.metadata.name)).concat(failed)
      setFailures(remaining)
      setSelectedKeys(remaining.map((f) => f.item.metadata.uid || f.item.metadata.name))
      if (failed.length) void message.warning(msg('{{0}} 项已删除，{{1}} 项失败', targets.length - failed.length, failed.length))
      else void message.success(msg('已删除 {{0}} 项资源', targets.length))
      await queryClient.invalidateQueries({ queryKey: ['resource-list', config.key] })
    },
  })
  const requestDelete = (targets: KubeResource[]) =>
    modal.confirm({
      title: msg('批量删除资源'),
      content: (
        <>
          {batchDeleteMessage(targets.map((r) => r.metadata.name))}
          <div className="max-h-64 overflow-auto">{targets.map(impact)}</div>
        </>
      ),
      okText: msg('确认删除'),
      cancelText: msg('取消'),
      okButtonProps: { danger: true },
      onOk: () => batchDeleteMutation.mutateAsync(targets),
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
      void message.success(msg('{{0}} 重启请求已受理，请按更新策略核对关联 Pod', resource.metadata.name))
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
      void message.success(msg('{{0}} 的驱逐请求已提交', resource.metadata.name))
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

  const navigate = (path: string) => {
    const row = document.activeElement?.closest('tr')
    if (row?.dataset.rowKey) sessionStorage.setItem(persistedKey + ':return', row.dataset.rowKey)
    void ctx.router.navigate(scopedPath(ctx, path))
  }
  useEffect(() => {
    if (!listQuery.data || listQuery.isPlaceholderData) return
    const key = sessionStorage.getItem(persistedKey + ':return')
    if (!key) return
    const frame = requestAnimationFrame(() => {
      document.querySelector(`tr[data-row-key="${CSS.escape(key)}"]`)?.scrollIntoView({ block: 'nearest' })
      sessionStorage.removeItem(persistedKey + ':return')
    })
    return () => cancelAnimationFrame(frame)
  }, [listQuery.data, listQuery.isPlaceholderData, persistedKey])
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
      await resourceApi.replace(
        effectiveConfig,
        resourceContext(scope, yamlTarget.metadata.name),
        validateObjectEdit(yamlTarget, fromYAML<KubeResource>(yamlContent)),
      )
      void message.success(msg('YAML 已保存并应用'))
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

    setScaleOpen(true)
  }

  const saveScale = async (replicas: number) => {
    if (!scaleTarget) return
    setScaleSaving(true)
    try {
      await resourceApi.patch(config, resourceContext(scope, scaleTarget.metadata.name), { spec: { replicas } }, 'merge')
      void message.success(msg('副本数已调整为 {{0}}', replicas))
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
      void message.warning(msg('默认镜像拉取 Secret 不能删除'))
      return
    }
    modal.confirm({
      title: msg('删除资源'),
      content: (
        <>
          {impact(resource)}
          {msg('删除后无法恢复，确定继续吗？')}
        </>
      ),
      okText: msg('确认删除'),
      okButtonProps: { danger: true },
      cancelText: msg('取消'),
      onOk: () => deleteMutation.mutateAsync(resource),
    })
  }

  const confirmRestart = (resource: KubeResource) => {
    modal.confirm({
      title: msg('重启工作负载'),
      content: identity(resource) + msg('。') + restartImpact(resource),
      okText: msg('确认重启'),
      cancelText: msg('取消'),
      onOk: () => restartMutation.mutateAsync(resource),
    })
  }

  const confirmEvict = (resource: KubeResource) => {
    modal.confirm({
      title: msg('驱逐 Pod'),
      content: identity(resource) + msg('。') + podImpact(resource, true),
      okText: msg('确认驱逐'),
      okButtonProps: { danger: true },
      cancelText: msg('取消'),
      onOk: () => evictMutation.mutateAsync(resource),
    })
  }

  const openTerminal = (resource: KubeResource) => setTerminal(resource)
  const moreActions = (resource: KubeResource): MenuProps['items'] => [
    compact ? { key: 'detail', label: msg('详情'), onClick: () => navigate(detailPath(resource)) } : null,
    compact && config.canEdit
      ? { key: 'edit', label: msg('设置'), disabled: !writeAllowed, onClick: () => navigate(editPath(resource)) }
      : null,
    compact && config.canScale
      ? { key: 'scale', label: msg('调整副本数'), disabled: !writeAllowed, onClick: () => openScale(resource) }
      : null,
    compact && config.key === 'pods' && ctx.actions.has('shell')
      ? { key: 'shell', label: msg('终端'), onClick: () => openTerminal(resource) }
      : null,
    {
      key: 'yaml',
      label: writeAllowed && config.key !== 'pods' ? msg('查看 / 编辑 YAML') : msg('查看 YAML'),
      onClick: () => void openYaml(resource),
    },
    config.canRestart
      ? {
          key: 'restart',
          label: msg('重启工作负载'),
          disabled: !writeAllowed,
          onClick: () => confirmRestart(resource),
        }
      : null,
    config.key === 'deployments'
      ? {
          key: 'update-image',
          label: msg('滚动更新镜像'),
          disabled: !writeAllowed,
          onClick: () => navigate(`/control/${config.key}/${encodeURIComponent(resource.metadata.name)}/updateImage`),
        }
      : null,
    config.key === 'pods'
      ? {
          key: 'logs',
          label: msg('查看日志'),
          onClick: () => navigate(`/control/pods/${encodeURIComponent(resource.metadata.name)}/log`),
        }
      : null,
    config.key === 'pods'
      ? {
          key: 'evict',
          label: <span className="text-danger">{msg('驱逐 Pod')}</span>,
          disabled: !writeAllowed,
          onClick: () => confirmEvict(resource),
        }
      : null,
    {
      key: 'delete',
      label: <span className="text-danger">{msg('删除')}</span>,
      disabled: !writeAllowed || protectedSecret(resource),
      title: protectedSecret(resource) ? msg('默认镜像拉取 Secret 不能删除') : undefined,
      onClick: () => confirmDelete(resource),
    },
  ]

  const actionMenu = (resource: KubeResource) => (
    <Dropdown trigger={['click']} menu={{ items: moreActions(resource) }}>
      <Button
        type="text"
        size={compact ? 'large' : 'small'}
        aria-label={msg('{{0}} 更多操作', resource.metadata.name)}
        icon={<MoreHorizontal size={compact ? 20 : 15} />}
      />
    </Dropdown>
  )

  const changeSort = (sortName: string, sortOrder: 'asc' | 'desc') => {
    setSort({ sortName, sortOrder })
    setPagination((current) => ({ ...current, pageNum: pageAfterSort() }))
  }

  // Keep identity and actions in one cell so a sticky column cannot cover the name.
  const statusColumns = config.columns.filter((column) => column.kind === 'status')
  const compactColumns: TableColumnsType<KubeResource> = [
    {
      title: (
        <Select
          aria-label={msg('资源排序')}
          variant="borderless"
          value={`${sort.sortName}:${sort.sortOrder}`}
          options={config.columns
            .filter((column) => column.sortable)
            .flatMap((column) =>
              (['asc', 'desc'] as const).map((order) => ({
                value: `${column.prop}:${order}`,
                label: `${msg(column.label)} · ${order === 'asc' ? msg('升序') : msg('降序')}`,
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
            <div className="min-w-0 flex-1">
              <button
                type="button"
                className="max-w-full cursor-pointer border-0 bg-transparent px-0 py-2 text-left font-semibold text-brand"
                onClick={() => navigate(detailPath(resource))}
              >
                {resource.metadata.name}
              </button>
              <div className="text-xs text-ink-sub">
                {msg('空间 ·')} {resource.metadata.namespace || scope.namespace}
              </div>
            </div>
            {!phone &&
              statusColumns.map((column) => (
                <div className="w-52 pt-2" key={column.prop}>
                  {columnValue(resource, column)}
                </div>
              ))}
            {actionMenu(resource)}
          </div>
          {phone &&
            statusColumns.map((column) => (
              <div className="mt-2" key={column.prop}>
                {columnValue(resource, column)}
              </div>
            ))}
          {(phone || !statusColumns.length) && (
            <dl className="m-0 mt-2 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
              {config.columns
                .filter((column) => column.prop !== 'metadata.name' && column.kind !== 'status')
                .map((column) => (
                  <div key={column.prop} className="contents">
                    <dt className="shrink-0 text-ink-sub">{msg(column.label)}</dt>
                    <dd className="m-0 min-w-0">{columnValue(resource, column)}</dd>
                  </div>
                ))}
            </dl>
          )}
        </article>
      ),
    },
  ]

  const columns: TableColumnsType<KubeResource> = [
    ...config.columns
      .filter((column) => !narrowTable || column.prop !== 'spec.nodeName')
      .map((column) => ({
        title: msg(column.label),
        key: column.prop,
        width: column.width ?? (column.kind === 'status' ? 206 : undefined),
        ellipsis: true,
        sorter: column.sortable,
        sortOrder: sort.sortName === column.prop ? (sort.sortOrder === 'asc' ? ('ascend' as const) : ('descend' as const)) : null,
        render: (_value: unknown, row: KubeResource) =>
          column.prop === 'metadata.name' ? (
            <button
              type="button"
              className="inline-flex max-w-full cursor-pointer items-center gap-2 border-0 bg-transparent px-0 py-1 text-left whitespace-normal text-brand hover:underline"
              onClick={() => navigate(detailPath(row))}
            >
              <Box className="shrink-0" size={14} />
              <strong className="min-w-0 [overflow-wrap:anywhere]">{row.metadata.name}</strong>
            </button>
          ) : (
            columnValue(row, column)
          ),
      })),
    {
      title: msg('操作'),
      key: 'actions',
      fixed: 'right',
      width: config.canScale ? 230 : 178,
      align: 'right',
      render: (_value, resource) => (
        <Space size={2} wrap>
          <Button type="link" size="small" onClick={() => navigate(detailPath(resource))}>
            {msg('详情')}
          </Button>
          {config.canEdit ? (
            <Button type="link" size="small" disabled={!writeAllowed} onClick={() => navigate(editPath(resource))}>
              {msg('设置')}
            </Button>
          ) : null}
          {config.canScale ? (
            <Button
              type="link"
              size="small"
              disabled={!writeAllowed}
              aria-label={msg('{{0}} 调整副本数', resource.metadata.name)}
              onClick={() => openScale(resource)}
            >
              {msg('副本数')}
            </Button>
          ) : null}
          {config.key === 'pods' && ctx.actions.has('shell') ? (
            <Button type="link" size="small" icon={<TerminalSquare size={13} />} onClick={() => openTerminal(resource)}>
              {msg('终端')}
            </Button>
          ) : null}
          {actionMenu(resource)}
        </Space>
      ),
    },
  ]

  return (
    <div>
      {holder}
      <PageHeader
        breadcrumbs={[msg('资源控制台'), scope.namespace || msg('未选择空间')]}
        title={msg(config.title)}
        description={msg(config.description)}
        actions={
          <>
            <Button
              icon={<FileCode2 size={14} />}
              aria-label={msg('YAML 编排')}
              title={narrowActions ? msg('YAML 编排') : undefined}
              disabled={!ctx.actions.has('yaml') || !scope.cluster}
              onClick={() => void ctx.actions.invoke('yaml', { resource: config.key })}
            >
              {!narrowActions && msg('YAML 编排')}
            </Button>
            <Button
              aria-label={msg('刷新')}
              title={phone ? msg('刷新') : undefined}
              icon={<RefreshCw size={14} />}
              disabled={!ready}
              loading={listQuery.isFetching}
              onClick={() => void listQuery.refetch()}
            >
              {!phone && msg('刷新')}
            </Button>
            {config.canCreate ? (
              <Button
                type="primary"
                icon={<Plus size={14} />}
                disabled={!writeAllowed}
                onClick={() => navigate(`/control/${config.key}/create`)}
              >
                {config.createLabel ? msg(config.createLabel) : msg('创建{{0}}', config.shortTitle)}
              </Button>
            ) : null}
          </>
        }
      />
      {!ready ? (
        <Alert
          className="mb-4"
          type="warning"
          showIcon
          message={scope.cluster ? msg('请选择一个空间后再加载资源') : msg('请先选择集群和空间')}
        />
      ) : null}
      {listQuery.isError ? (
        <ErrorState
          title={
            listQuery.data
              ? msg('刷新失败，当前显示 {{0}} 加载的数据', formatDate(new Date(listQuery.dataUpdatedAt).toISOString()))
              : msg('资源加载失败')
          }
          onRetry={() => void listQuery.refetch()}
          description={userFacingError(listQuery.error)}
          className="mb-4"
        />
      ) : null}
      <Panel>
        <PanelToolbar
          start={
            <>
              <div className="flex w-[390px] max-w-full min-w-0 items-center gap-2">
                <div className="min-w-0 flex-1">
                  <Input
                    allowClear
                    aria-label={msg('按名称搜索')}
                    prefix={<Search size={14} />}
                    placeholder={msg('按名称搜索…')}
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
                  {msg('搜索')}
                </Button>
              </div>
              {search ? (
                <Typography.Text type="secondary">
                  {msg('筛选结果')} {total} {msg('项')}
                </Typography.Text>
              ) : null}
            </>
          }
          end={
            <>
              {!writeAllowed ? <Tag>{msg('只读权限')}</Tag> : null}
              <Space wrap className="max-w-full">
                <Button
                  size="small"
                  type={autoRefresh ? 'primary' : 'default'}
                  aria-pressed={autoRefresh}
                  onClick={() => setAutoRefresh((value) => !value)}
                >
                  {autoRefresh ? msg('自动刷新 30s') : msg('自动刷新')}
                </Button>
                {visibleSelection.length ? (
                  <Button
                    size="small"
                    danger
                    loading={batchDeleteMutation.isPending}
                    onClick={() => requestDelete(rows.filter((row) => visibleSelection.includes(row.metadata.uid || row.metadata.name)))}
                  >
                    {msg('删除已选')} {visibleSelection.length} {msg('项')}
                  </Button>
                ) : null}
                <Space>
                  <Typography.Text type="secondary">
                    {msg('共')} {total} {msg('项')}
                  </Typography.Text>
                  {compact && (
                    <Select
                      aria-label={msg('每页条数')}
                      size="small"
                      value={pagination.pageSize}
                      options={PAGE_SIZES.map((value) => ({ value, label: msg('{{0}} 条/页', value) }))}
                      onChange={(pageSize) => setPagination({ pageNum: 1, pageSize })}
                    />
                  )}
                </Space>
              </Space>
            </>
          }
        />
        {failures.map(({ item, error }) => (
          <Alert
            key={item.metadata.name}
            showIcon
            type="error"
            message={identity(item) + ' · ' + error}
            action={
              <Button
                disabled={
                  !writeAllowed ||
                  batchDeleteMutation.isPending ||
                  !rows.some((row) => row.metadata.name === item.metadata.name && row.metadata.uid === item.metadata.uid)
                }
                onClick={() => requestDelete([item])}
              >
                {msg('仅重试此项')}
              </Button>
            }
          />
        ))}
        <Table<KubeResource>
          rowKey={(row) => row.metadata.uid || row.metadata.name}
          loading={listQuery.isLoading || listQuery.isPlaceholderData}
          columns={compact ? compactColumns : columns}
          dataSource={rows}
          tableLayout={compact ? 'fixed' : undefined}
          scroll={compact ? undefined : { x: TABLE_WIDTH }}
          rowSelection={
            writeAllowed
              ? {
                  selectedRowKeys: visibleSelection,
                  onCell: compact ? () => ({ style: { verticalAlign: 'top', paddingTop: 22 } }) : undefined,
                  getCheckboxProps: (row) => ({ disabled: protectedSecret(row), 'aria-label': msg('选择 {{0}}', row.metadata.name) }),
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
            onChange: (pageNum, pageSize) => setPagination({ pageNum: pageSize !== pagination.pageSize ? 1 : pageNum, pageSize }),
          }}
          locale={{
            emptyText: listQuery.isError
              ? msg('资源加载失败，请检查连接后重试')
              : search
                ? msg('没有匹配的资源，请调整搜索关键词')
                : !ready
                  ? msg('请选择集群和空间')
                  : !writeAllowed
                    ? msg('当前范围暂无资源，可切换空间或联系管理员。')
                    : config.key === 'pods'
                      ? msg('当前没有 Pod，可在工作负载中部署应用。')
                      : msg('{{0}} 还没有资源，可创建或使用 YAML 编排。', config.shortTitle),
          }}
        />
      </Panel>

      <YamlModal
        ctx={ctx}
        open={yamlOpen}
        title={`${yamlTarget?.metadata.name || ''} · YAML`}
        initialValue={yamlTarget ? toYAML(yamlTarget) : undefined}
        value={yamlContent}
        readOnly={config.key === 'pods' || !writeAllowed}
        readOnlyReason={
          config.key === 'pods'
            ? msg('Pod 由控制器管理，不支持在此直接修改 YAML。')
            : !writeAllowed
              ? msg('当前账号没有修改该资源的权限，仅可查看。')
              : undefined
        }
        submitting={yamlSaving}
        onChange={setYamlContent}
        onCancel={() => setYamlOpen(false)}
        onSubmit={saveYaml}
      />

      {scaleOpen && scaleTarget ? (
        <ScaleDialog
          item={scaleTarget}
          kind={config.kind}
          cluster={scope.cluster}
          namespace={scope.namespace}
          saving={scaleSaving}
          onClose={() => setScaleOpen(false)}
          onSubmit={saveScale}
        />
      ) : null}
      {terminal ? (
        <TerminalDialog
          item={terminal}
          cluster={scope.cluster}
          namespace={scope.namespace}
          onClose={() => setTerminal(undefined)}
          onConnect={(container) =>
            void ctx.actions.invoke('shell', { cluster: scope.cluster, namespace: scope.namespace, pod: terminal.metadata.name, container })
          }
        />
      ) : null}
    </div>
  )
}

export function WorkloadListContribution({ ctx, params }: { ctx: Context; params: PageProps['params'] }) {
  const msg = useMessage()

  const config = getResourceConfig(params.workload || '')
  if (!config) {
    return <ErrorState title={msg('未知资源类型')} description={msg('/control/{{0}}/list 没有对应的资源定义。', params.workload || '')} />
  }
  return <ResourceListPage ctx={ctx} config={config} />
}
