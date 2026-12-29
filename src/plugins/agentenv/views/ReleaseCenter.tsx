import { useMessage } from '@/shell/i18n/messages'
import type { Context } from '@deepseek-ai/cordis'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Empty, Input, Select, Spin, Tabs, Tag } from 'antd'
import { RefreshCw } from 'lucide-react'
import { useState, useSyncExternalStore } from 'react'
import { ViewHeader } from '@/shell/components/primitives'
import type { AgentEnvContext } from '../domain/context'
import { ApiError } from '../domain/api'
import { errorMessage } from '../domain/helpers'
import { releaseLabels, visibleTargets, verifyAppScope } from '../domain/releases'
import { ApplicationVersions } from '../components/ApplicationVersions'
import { ReleaseTopology } from '../components/ReleaseTopology'
import { CreatePlan, PlanDetails } from '../components/ReleasePlans'
import { ReleaseTimeline } from '../components/ReleaseTimeline'

interface Props {
  context: AgentEnvContext
  ctx: Context
}
function deliveryKey({ scope, currentUser }: AgentEnvContext, id: number) {
  return ['agentenv', 'baseline', 'releases', currentUser, scope.tenant, scope.project, scope.cluster, scope.namespace, id]
}

function LoadError({ error }: { error: Error }) {
  const msg = useMessage()
  const denied = error instanceof ApiError && [401, 403].includes(error.status)
  return (
    <Alert
      type={denied ? 'warning' : 'error'}
      showIcon
      title={denied ? msg('无权访问当前应用') : msg('交付数据加载失败')}
      description={errorMessage(error)}
    />
  )
}

export function ReleaseCenter({ context, ctx }: Props) {
  const msg = useMessage()
  const { tenant, project } = context.scope
  const location = useSyncExternalStore(
    (cb) => ctx.router.subscribe(cb),
    () => ctx.router.list(),
  )
  const query = new URLSearchParams(location.query)
  const [error, setError] = useState(false)
  const client = useQueryClient()
  const apps = useQuery({
    queryKey: ['agentenv', 'baseline', 'applications', tenant, project, context.currentUser],
    queryFn: ({ signal }) => context.api.listApplications(tenant, project, { signal }),
    enabled: Boolean(tenant && project),
    retry: false,
  })
  const items = apps.error ? [] : (apps.data?.items ?? []).filter((app) => app.tenant === tenant && app.project === project)
  const id = query.has('app') ? Number(query.get('app')) : items[0]?.id
  const app = items.find((a) => a.id === id)
  const open = (appID: number, tab = 'plans', entry?: string) => {
    if (!Number.isSafeInteger(appID) || appID < 1) {
      setError(true)
      return
    }
    setError(false)
    const next = new URLSearchParams(location.query)
    next.set('app', String(appID))
    next.set('panel', tab)
    if (entry) next.set('record', entry)
    else next.delete('record')
    void ctx.router.navigate(location.path + '?' + next.toString())
  }
  const selected = id && Number.isSafeInteger(id) && id > 0 ? id : undefined
  return (
    <section className="grid min-w-0 gap-4" data-testid="baseline-releases-view">
      <ViewHeader
        title={msg('版本与发布')}
        description={msg('从已封存的版本生成分波计划，按发布目标核对审批与执行结果。')}
        actions={
          <Button
            icon={<RefreshCw size={14} />}
            onClick={() => {
              void apps.refetch()
              if (selected) void client.invalidateQueries({ queryKey: deliveryKey(context, selected) })
            }}
            disabled={!tenant || !project}
          >
            {msg('刷新')}
          </Button>
        }
      />
      {!tenant || !project ? (
        <Alert showIcon type="info" title={msg('请先选择租户和项目')} />
      ) : (
        <>
          <div className="flex flex-wrap gap-3">
            <Select
              className="min-w-0 flex-1"
              style={{ minWidth: 200 }}
              placeholder={msg('选择应用')}
              aria-label={msg('选择交付应用')}
              loading={apps.isLoading}
              value={app?.id}
              onChange={(value: number) => open(value)}
              options={items.map((a) => ({ value: a.id, label: `${a.display_name || a.name} · #${a.id}` }))}
            />
            <Input.Search
              style={{ maxWidth: 320 }}
              key={selected}
              aria-label={msg('应用 ID')}
              defaultValue={selected?.toString()}
              placeholder={msg('输入获授权的应用 ID')}
              enterButton={msg('查看')}
              onSearch={(v) => open(/^[1-9]\d*$/.test(v) ? Number(v) : 0)}
            />
          </div>
          {apps.error ? <LoadError error={apps.error} /> : null}
          {error || (id !== undefined && !selected) ? <Alert type="warning" showIcon title={msg('请填写有效的应用 ID')} /> : null}
          {selected ? (
            <ReleaseWorkspace
              key={selected}
              app={app}
              context={context}
              ctx={ctx}
              id={selected}
              query={location.query}
              open={(panel, entry) => open(selected, panel, entry)}
            />
          ) : apps.isLoading ? (
            <Spin />
          ) : !apps.error ? (
            <Empty description={msg('暂无可选应用，可输入已授权的应用 ID')} />
          ) : null}
        </>
      )}
    </section>
  )
}

type WorkspaceProps = Props & {
  id: number
  query: string
  app?: React.ComponentProps<typeof ApplicationVersions>['app']
  open: (panel: string, entry?: string) => void
}

function ReleaseWorkspace({ app, context, id, ctx, query, open }: WorkspaceProps) {
  const msg = useMessage()
  const { api } = context
  const key = deliveryKey(context, id)
  const client = useQueryClient()
  const [versions, setVersions] = useState(false)
  const params = new URLSearchParams(query)
  const tab = params.get('panel') || 'plans'
  const plans = useQuery({
    queryKey: [...key, 'plans'],
    queryFn: async ({ signal }) => verifyAppScope(await api.releasePlans(id, { signal }), context, id),
    retry: false,
    refetchOnMount: 'always',
  })
  const enabled = Boolean(plans.data && !plans.error && plans.isFetchedAfterMount)
  const envs = useQuery({
    queryKey: [...key, 'envs'],
    queryFn: async ({ signal }) =>
      ((await api.logicalEnvironments(id, { signal })).items ?? []).map((row) => verifyAppScope(row, context, id)),
    enabled,
    retry: false,
  })
  const targets = useQuery({
    queryKey: [...key, 'targets'],
    queryFn: async ({ signal }) => ((await api.releaseTargets(id, { signal })).items ?? []).map((row) => verifyAppScope(row, context, id)),
    enabled,
    retry: false,
  })
  const runs = useQuery({
    queryKey: [...key, 'runs'],
    queryFn: async ({ signal }) => ((await api.releases(id, { signal })).items ?? []).map((row) => verifyAppScope(row, context, id)),
    enabled,
    retry: false,
  })
  const entry = params.get('record')
  const releaseID = tab === 'runs' ? entry || runs.data?.[0]?.id : undefined
  const detail = useQuery({
    queryKey: [...key, 'release', releaseID],
    queryFn: async ({ signal }) => {
      const row = await api.releaseDetails(releaseID!, { signal })
      verifyAppScope(row.execution, context, id)
      if (row.execution.id !== releaseID) throw new Error(msg('执行记录与当前发布不匹配'))
      return row
    },
    enabled: enabled && Boolean(releaseID),
    retry: false,
    refetchInterval: (q) => (['Running', 'RollingBack', 'Cancelling'].includes(q.state.data?.execution.status || '') ? 4000 : false),
  })
  const planID = tab === 'runs' ? detail.data?.execution.plan_id : tab === 'plans' ? entry || plans.data?.items?.[0]?.id : undefined
  const plan = useQuery({
    queryKey: [...key, 'plan', planID],
    queryFn: async ({ signal }) => {
      const row = verifyAppScope(await api.releasePlan(planID!, { signal }), context, id)
      if (row.id !== planID) throw new Error(msg('返回的计划与请求不匹配'))
      return row
    },
    enabled: enabled && Boolean(planID),
    retry: false,
  })
  if (plans.error) return <LoadError error={plans.error} />
  if (!enabled || !plans.data) return <Spin />
  const perms = plans.data.permissions
  const error = targets.error || envs.error || (tab === 'runs' && (runs.error || detail.error)) || plan.error
  const refresh = () => void client.invalidateQueries({ queryKey: key })
  const links = { query, navigate: (url: string) => void ctx.router.navigate(url) }
  const topology = { context, id, envs: envs.data ?? [], targets: targets.data ?? [], refresh }
  return (
    <div className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <strong>
          {app?.display_name || app?.name || msg('应用')} #{id}
        </strong>
        {perms?.can_plan ? <Tag>{msg('可编排')}</Tag> : null}
        {perms?.can_submit_approval ? <Tag>{msg('可提审本人计划')}</Tag> : null}
        {perms?.can_execute ? <Tag>{msg('可执行')}</Tag> : null}
        {perms?.can_manage_targets ? <Tag>{msg('可管理目标')}</Tag> : null}
        {!perms?.can_plan && !perms?.can_manage_targets && !perms?.can_execute && !perms?.can_submit_approval ? (
          <Tag>{msg('只读')}</Tag>
        ) : null}
        <Button className="ml-auto" onClick={() => setVersions(true)}>
          {msg('版本清单')}
        </Button>
      </div>
      {versions ? (
        <ApplicationVersions
          context={context}
          app={app ?? { id, name: msg('应用 #{{0}}', id), created_by: '' }}
          onClose={() => setVersions(false)}
        />
      ) : null}
      <Tabs
        activeKey={tab}
        onChange={(v) => open(v)}
        items={[
          { key: 'plans', label: msg('发布计划') },
          { key: 'topology', label: msg('环境与目标') },
          { key: 'runs', label: msg('发布详情') },
        ]}
      />
      {error ? (
        <LoadError error={error} />
      ) : envs.isLoading || targets.isLoading ? (
        <Spin />
      ) : tab === 'topology' ? (
        <ReleaseTopology {...topology} {...links} canManage={perms?.can_manage_targets} />
      ) : tab === 'runs' ? (
        <>
          <Select
            aria-label={msg('发布记录')}
            placeholder={msg('选择执行记录')}
            loading={runs.isFetching}
            value={releaseID}
            onChange={(id) => open('runs', id)}
            options={runs.data?.map((r) => {
              const snapshot = plans.data?.items?.find((p) => p.id === r.plan_id)
              const complete = snapshot && visibleTargets(snapshot, topology.targets).length === r.target_ids.length
              const status = detail.data?.execution.id === r.id ? detail.data.execution.status : r.status
              return { value: r.id, label: `${r.created_at} · ${complete ? (releaseLabels[status] ?? status) : msg('部分可见')} · ${r.id}` }
            })}
          />
          {detail.data && plan.data ? (
            <ReleaseTimeline
              key={releaseID}
              {...topology}
              plan={plan.data}
              detail={detail.data}
              canExecute={perms?.can_execute}
              canPlan={perms?.can_plan}
              openPlan={(id) => {
                refresh()
                open('plans', id || planID)
              }}
            />
          ) : !releaseID && !runs.isLoading ? (
            <Empty description={msg('暂无发布记录')} />
          ) : (
            <Spin />
          )}
        </>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            <Select
              aria-label={msg('选择发布计划')}
              className="min-w-0 flex-1"
              placeholder={msg('选择计划')}
              value={planID}
              onChange={(id) => open('plans', id)}
              options={plans.data.items?.map((row) => ({ label: `${row.created_at} · ${row.created_by} · ${row.id}`, value: row.id }))}
            />
            {perms?.can_plan ? (
              <CreatePlan
                {...topology}
                onCreated={(row) => {
                  refresh()
                  open('plans', row.id)
                }}
              />
            ) : null}
          </div>
          {plan.data ? (
            <PlanDetails
              key={plan.data.id}
              {...topology}
              {...links}
              plan={plan.data}
              permissions={perms}
              onExecute={(id) => {
                refresh()
                open('runs', id)
              }}
            />
          ) : planID ? (
            <Spin />
          ) : (
            <Empty description={msg('暂无发布计划')} />
          )}
        </>
      )}
    </div>
  )
}
