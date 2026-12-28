import { useMessage } from '@/shell/i18n/messages'
import type { Context } from '@deepseek-ai/cordis'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Empty, Input, Select, Tooltip } from 'antd'
import { ChevronRight, Filter, Layers, Plus, RefreshCw, Search } from 'lucide-react'
import { useContext, useEffect, useState } from 'react'
import type { AgentApi } from '@/api/agent'
import type { ResourceGroup } from '@/types/agent'
import { groupInventoryCounts } from '@/domain/agent-group-inventory'
import { groupStatus, groupTitle } from '@/domain/agent-group'
import { agentSearchWith } from '@/domain/agent-navigation'
import { useConsoleDraft, dismissDraft } from '@/domain/console-draft'
import { LoadingState } from '@/shell/components/feedback'
import { Panel } from '@/shell/components/primitives'
import { ContentWidthContext, useCompactLayout } from '@/shell/use-media-query'
import { userFacingError } from '../../shared'
import { agentGroupDetailPath, agentTabPath } from '../paths'
import { agentGroupsQueryKey, agentListsAllNamespaces, listGroupsForScope, type AgentScope } from '../scope'
import { GroupCreateDialog } from './GroupCreateDialog'
import { ResourceGroupDetailView } from './ResourceGroupDetailView'
import './resource-groups.css'

type Address = { namespace: string; name: string }

function groupKey(group: ResourceGroup) {
  return group.metadata.namespace + '/' + group.metadata.name
}

function optionLabel(group: ResourceGroup, showNamespace: boolean) {
  const { name, namespace } = group.metadata
  const title = groupTitle(group)
  return [title, title !== name ? name : '', showNamespace ? namespace : ''].filter(Boolean).join(' · ')
}

export function ResourceGroupsView({
  api,
  ctx,
  scope,
  search,
  selection,
  showList,
  restricted,
}: {
  api: AgentApi
  ctx: Context
  scope: AgentScope
  search: string
  selection?: Address
  showList: boolean
  restricted: boolean
}) {
  const msg = useMessage()

  const client = useQueryClient()
  const compact = useCompactLayout(820)
  const width = useContext(ContentWidthContext)
  const all = agentListsAllNamespaces(scope)
  const draft = useConsoleDraft('resource_group_create', { namespace: scope.namespace, cluster: scope.cluster })
  const [create, setCreate] = useState<{ name?: string; displayName?: string; description?: string } | null>(null)
  const focus = new URLSearchParams(search).get('focus')
  const hasScope = Boolean(scope.namespace || all)
  const sidebar = showList && hasScope
  const [watch, setWatch] = useState(0)
  useEffect(() => {
    if (!watch) return
    const timer = window.setTimeout(() => setWatch(0), 35000)
    return () => window.clearTimeout(timer)
  }, [watch])
  const queryKey = agentGroupsQueryKey(scope)
  const groups = useQuery({
    queryKey,
    queryFn: () => listGroupsForScope(api, scope),
    enabled: sidebar,
    refetchInterval: watch ? 3000 : false,
  })
  // Direct links must work with get permission even if the caller cannot list all groups.
  const detail = useQuery({
    queryKey: ['agent', 'group', scope.cluster, selection?.namespace, selection?.name],
    queryFn: () => api.getResourceGroup(selection!.namespace, selection!.name, scope.cluster),
    enabled: Boolean(selection),
    staleTime: 0,
    refetchInterval: (query) => {
      if (focus === 'add' && !query.state.data?.status?.groupUID && query.state.dataUpdateCount < 18 && !query.state.error) return 2000
      return watch ? 3000 : false
    },
  })
  const items = groups.isSuccess ? groups.data.items.filter((group) => !group.metadata.deletionTimestamp) : []
  const filtersKey = ['agent-view', ...queryKey]
  const [filters, setFilters] = useState(
    () => client.getQueryData<{ keyword: string; pending: boolean }>(filtersKey) ?? { keyword: '', pending: false },
  )
  const filter = (next: typeof filters) => {
    setFilters(next)
    client.setQueryData(filtersKey, next)
  }
  const matches = items.filter(
    (item) =>
      (!filters.pending || groupStatus(item).phase !== 'Ready') &&
      (compact || optionLabel(item, true).toLowerCase().includes(filters.keyword.trim().toLowerCase())),
  )
  const wrongTarget =
    selection &&
    detail.data &&
    (detail.data.spec.cluster !== scope.cluster ||
      detail.data.metadata.namespace !== selection.namespace ||
      detail.data.metadata.name !== selection.name ||
      detail.data.metadata.deletionTimestamp)
  const current = selection ? (detail.isSuccess && !wrongTarget ? detail.data : undefined) : matches[0]
  const currentKey = selection ? selection.namespace + '/' + selection.name : current ? groupKey(current) : ''
  const path = (group: ResourceGroup, nextFocus?: string) =>
    agentGroupDetailPath(
      group.metadata.namespace || scope.namespace,
      group.metadata.name,
      agentSearchWith(search, {
        cluster: group.spec.cluster || scope.cluster,
        focus: nextFocus,
        group: null,
        view: null,
        session: null,
        sessionUID: null,
        tab: null,
      }),
    )
  const choose = (group: ResourceGroup, nextFocus?: string) => void ctx.router.navigate(path(group, nextFocus), { preserveQuery: false })
  const back = () => void ctx.router.replace(agentTabPath('groups', search, { focus: null, group: null }), { preserveQuery: false })
  const refresh = () => {
    if (sidebar) void groups.refetch()
    if (selection) void detail.refetch()
    if (!current) return
    const namespace = current.metadata.namespace
    void client.invalidateQueries({
      queryKey: ['agent', 'members', current.spec.cluster || scope.cluster, namespace, current.metadata.name],
    })
    if (!restricted) void client.invalidateQueries({ queryKey: ['agent', 'permissions', namespace] })
  }
  // A new object can reuse a deleted group's name. None of its old data belongs to that UID.
  const clearGroupCache = (group: ResourceGroup) => {
    const { namespace, name } = group.metadata
    const cluster = group.spec.cluster
    for (const key of ['group', 'members', 'member-candidates']) {
      client.removeQueries({ queryKey: ['agent', key, cluster, namespace, name] })
    }
    client.removeQueries({ queryKey: ['agent', 'sandbox-network', namespace, name, cluster] })
    void client.invalidateQueries({ queryKey: ['agent', 'session-wizard-groups', cluster, namespace] })
    void client.invalidateQueries({ queryKey: ['agent', 'permissions', namespace] })
  }
  if (!hasScope && !selection) return <Alert type="info" showIcon title={msg('请先选择空间')} />
  const onlyPending = (
    <Tooltip title={msg('仅未就绪')}>
      <Button
        size="small"
        type={filters.pending ? 'primary' : 'text'}
        aria-label={msg('仅未就绪')}
        aria-pressed={filters.pending}
        icon={<Filter size={14} />}
        onClick={() => filter({ ...filters, pending: !filters.pending })}
      />
    </Tooltip>
  )
  const createButton = (
    <Button
      size="small"
      icon={<Plus size={14} />}
      disabled={!scope.namespace}
      title={scope.namespace ? undefined : msg('请先选择一个空间')}
      aria-label={msg('新建资源组')}
      data-test="create-resource-group"
      onClick={() => setCreate({})}
    >
      {width < 280 ? null : msg('新建')}
    </Button>
  )
  const reload = (
    <Tooltip title={msg('刷新')}>
      <Button
        type="text"
        size="small"
        icon={<RefreshCw size={14} />}
        aria-label={msg('刷新资源组')}
        loading={groups.isFetching || detail.isFetching}
        onClick={refresh}
      />
    </Tooltip>
  )
  return (
    <>
      {showList && draft ? (
        <Alert
          className="mb-3"
          type="info"
          title={msg('待创建资源组 ·') + ' ' + (draft.fields.name || msg('未命名'))}
          action={
            <Button
              disabled={!scope.namespace || Boolean(create)}
              onClick={() => {
                const { name, displayName, description } = draft.fields
                setCreate({ name, displayName, description })
                dismissDraft(draft)
              }}
            >
              {msg('核对资源组草稿')}
            </Button>
          }
        />
      ) : null}
      {sidebar && groups.isError ? (
        <Alert type="error" showIcon title={msg('资源组列表加载失败')} description={userFacingError(groups.error)} className="mb-3" />
      ) : null}
      {showList && all ? <div className="mb-2 text-xs text-ink-weak">{msg('已显示全部空间的资源组，新建前请先选择一个空间。')}</div> : null}
      <Panel className={compact || !sidebar ? '' : 'grid grid-cols-[224px_minmax(0,1fr)]'} data-test="group-workspace">
        {sidebar ? (
          <aside className={'min-w-0 border-line-soft bg-lane p-3 ' + (compact ? 'border-b' : 'border-r')} aria-label={msg('资源组列表')}>
            {compact ? (
              <div className="flex min-w-0 items-center gap-1">
                <Select
                  className="min-w-0 flex-1"
                  aria-label={msg('切换资源组')}
                  showSearch={{ optionFilterProp: 'label' }}
                  placeholder={msg('选择资源组')}
                  value={currentKey || undefined}
                  labelRender={({ label }) => (current ? groupTitle(current) : label)}
                  popupMatchSelectWidth={Math.max(214, width - 26)}
                  options={matches.map((item) => ({
                    label: optionLabel(item, all) + ' · ' + groupStatus(item).label,
                    value: groupKey(item),
                  }))}
                  onChange={(value: string) => {
                    const group = items.find((item) => groupKey(item) === value)
                    if (group) choose(group)
                  }}
                />
                {onlyPending}
                {reload}
                {createButton}
              </div>
            ) : (
              <>
                <div className="mb-3 flex items-center gap-1">
                  <h2 className="m-0 mr-auto pl-1 text-base font-semibold text-ink">
                    {msg('资源组')} <span className="text-xs text-ink-weak">{items.length}</span>
                  </h2>
                  {reload}
                  {createButton}
                </div>
                <div className="mb-2 flex items-center gap-1">
                  <Input
                    size="small"
                    allowClear
                    prefix={<Search size={13} />}
                    aria-label={msg('筛选资源组或空间')}
                    placeholder={msg('搜索组名或空间')}
                    value={filters.keyword}
                    onChange={(e) => filter({ ...filters, keyword: e.target.value })}
                  />
                  {onlyPending}
                </div>
                <div className="grid max-h-[65vh] gap-1 overflow-y-auto">
                  {matches.map((item) => {
                    const status = groupStatus(item)
                    const members = item.status?.members
                    const { declared, derived, releases } = groupInventoryCounts(item)
                    const active = groupKey(item) === currentKey
                    const title = groupTitle(item)
                    return (
                      <button
                        key={groupKey(item)}
                        type="button"
                        aria-current={active}
                        data-test={'group-' + item.metadata.name}
                        className="resource-group-row"
                        onClick={() => choose(item)}
                      >
                        <Layers size={16} className="shrink-0" />
                        <span className="min-w-0 flex-1">
                          <span className="block font-medium">{title}</span>
                          {all || title !== item.metadata.name ? (
                            <span className="block text-xs text-ink-weak">
                              {all ? item.metadata.namespace + ' / ' : ''}
                              {item.metadata.name}
                            </span>
                          ) : null}
                          <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-ink-weak">
                            <span className="resource-group-status" data-tone={status.tone} data-phase={status.phase}>
                              {status.label}
                            </span>
                            {members?.unlabelledWarnings ? (
                              <span className="text-warning">
                                {members.unlabelledWarnings} {msg('项标签丢失')}
                              </span>
                            ) : null}
                            {members || releases ? (
                              <span className="text-2xs tabular-nums">
                                {declared + derived || !releases ? declared + derived + (' ' + msg('项资源')) : ''}
                                {releases ? (
                                  <>
                                    {declared + derived ? ' · ' : ''}
                                    <span className="whitespace-nowrap">
                                      {releases} {msg('个 Release')}
                                    </span>
                                  </>
                                ) : null}
                              </span>
                            ) : null}
                          </span>
                        </span>
                        {active ? <ChevronRight size={14} className="shrink-0" /> : null}
                      </button>
                    )
                  })}
                  {!matches.length && items.length ? (
                    <div className="py-4 text-center text-xs text-ink-weak">{msg('没有匹配的资源组')}</div>
                  ) : null}
                </div>
              </>
            )}
          </aside>
        ) : null}
        <div className={compact ? 'min-w-0 p-3' : 'min-w-0 p-5'}>
          <ContentWidthContext.Provider value={width - (compact ? 24 : sidebar ? 264 : 40)}>
            {detail.isError || wrongTarget ? (
              <Alert
                type="error"
                showIcon
                title={msg('资源组加载失败')}
                description={wrongTarget ? msg('该资源组正在删除或不属于当前集群，请重新选择。') : userFacingError(detail.error)}
                action={
                  <Button size="small" onClick={back}>
                    {msg('返回列表')}
                  </Button>
                }
              />
            ) : null}
            {current ? (
              <ResourceGroupDetailView
                key={[scope.cluster, currentKey, current.metadata.uid].join('/')}
                api={api}
                ctx={ctx}
                record={current}
                restricted={restricted}
                scopeNamespaces={scope.namespaces}
                focus={focus}
                cluster={current.spec.cluster || scope.cluster}
                clearFocus={() => void ctx.router.replace(path(current), { preserveQuery: false })}
                onDeleted={() => {
                  clearGroupCache(current)
                  back()
                }}
                onChanged={() => setWatch((value) => value + 1)}
              />
            ) : (selection ? detail.isLoading : groups.isLoading) ? (
              <LoadingState text={msg('正在加载资源组')} />
            ) : !wrongTarget && !detail.isError && !groups.isError ? (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={items.length ? msg('请选择资源组或调整筛选条件') : msg('当前范围还没有资源组')}
              />
            ) : null}
          </ContentWidthContext.Provider>
        </div>
      </Panel>
      {create ? (
        <GroupCreateDialog
          api={api}
          scope={scope}
          restricted={restricted}
          initialValues={create}
          onClose={() => setCreate(null)}
          onCreated={(created) => {
            setCreate(null)
            filter({ keyword: '', pending: false })
            clearGroupCache(created)
            choose(created, 'add')
          }}
        />
      ) : null}
    </>
  )
}
