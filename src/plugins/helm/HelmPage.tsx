import { Tabs } from 'antd'
import { openView } from './routes'
import { useState } from 'react'
import { useQueries } from '@tanstack/react-query'
import type { Context } from '@deepseek-ai/cordis'
import { Alert, Button } from 'antd'
import { useScopeState } from '@/shell/scope-service'
import { useAuthState } from '@/shell/auth-service'
import { useMessage } from '@/shell/i18n/messages'
import { EmptyState, LoadingState } from '@/shell/components/feedback'
import { clusterIsRestricted } from '@/domain/cluster-grain'
import { helmApi, type HelmScope, type Permissions } from '@/api/helm'
import { ApiError } from '@/api/http'
import type { View } from './routes'
import { type Workspace, type Screen } from './common'
import { Governance } from './Governance'
import { Releases, Detail } from './Releases'
import { ChartCatalog } from './ChartCatalog'
import { Wizard } from './Wizard'
import { ChangeList, ChangeDetail } from './Changes'
import { when } from './model'
import './helm.css'

interface Props {
  ctx: Context
  view: View
}

export default function HelmPage({ ctx, view }: Props) {
  const msg = useMessage()
  const admin = useAuthState().identities.platformAdmin
  const items = [
    { key: 'releases', label: msg('发布实例') },
    { key: 'charts', label: msg('Chart 目录') },
    { key: 'changes', label: msg('操作记录') },
  ]
  if (admin) items.push({ key: 'repositories', label: msg('Chart 仓库') })
  return (
    <>
      <Tabs activeKey={view} items={items} onChange={(key) => openView(ctx, key as View)} />
      <HelmContent ctx={ctx} view={view} />
    </>
  )
}
function HelmContent({ ctx, view }: Props) {
  const msg = useMessage()
  const auth = useAuthState()
  const state = useScopeState()
  if (!auth.user) return <LoadingState />
  if (view === 'repositories') return <Governance ctx={ctx} />
  if (state.error)
    return (
      <Alert type="error" showIcon title={state.error} action={<Button onClick={() => void ctx.scope.refresh()}>{msg('重试')}</Button>} />
    )
  if (state.loading || !state.initialized) return <LoadingState />
  if (state.replacement) return <Alert type="warning" showIcon title={state.replacement} />
  const { tenant, project, cluster, namespace } = state
  const spaces = state.allNamespaces ? state.namespaces.map((x) => x.metadata.name) : [namespace]
  const scopes = [...new Set(spaces.filter(Boolean))].map((ns) => ({ tenant, project, cluster, namespace: ns }))
  const current = state.clusters.find((x) => x.clusterName === cluster)
  if (!cluster || !scopes.length) return <EmptyState text={msg('请选择集群与空间')} />
  return (
    <WorkspacePage
      key={JSON.stringify([view, auth.user.AccountId, scopes, current?.registrationUID, clusterIsRestricted(current), ctx.router.search])}
      ctx={ctx}
      scopes={scopes}
      view={view}
      user={auth.user.AccountId}
      restricted={clusterIsRestricted(current)}
    />
  )
}

function WorkspacePage({ ctx, view, scopes, user, restricted }: Props & { user: string; scopes: HelmScope[]; restricted: boolean }) {
  const msg = useMessage()
  const inventories = useQueries({
    queries: scopes.map((scope) => ({
      queryKey: ['helm', 'releases', scope],
      queryFn: ({ signal }: { signal: AbortSignal }) => helmApi.releases(scope, signal),
      gcTime: 0,
      staleTime: 0,
      retry: false as const,
    })),
  })
  if (inventories.some((q) => q.isPending)) return <LoadingState />
  const permissions: Record<string, Permissions | undefined> = {}
  const releases = inventories.flatMap((query, index) => {
    if (query.error) {
      if (!query.data || (query.error instanceof ApiError && query.error.status > 0 && query.error.status < 500)) return []
      permissions[scopes[index].namespace] = { write: false, admin: false, values: false }
      return query.data.items || []
    }
    const permission = query.data?.permissions
    if (permission)
      permissions[scopes[index].namespace] =
        restricted || !permission.values ? { ...permission, write: false, admin: false, values: false } : permission
    return query.data?.items || []
  })
  const namespaces = scopes.map((x) => x.namespace).filter((ns) => permissions[ns])
  const data = { ctx, scopes, namespaces, releases, permissions, user }
  return (
    <section className="helm-root" data-testid="helm-console">
      {restricted && <Alert showIcon type="warning" title={msg('受限集群仅支持查看发布摘要')} />}
      {inventories.map((q, i) =>
        q.error ? (
          <Alert
            key={scopes[i].namespace}
            type="error"
            showIcon
            title={scopes[i].namespace + ' · ' + q.error.message}
            description={
              permissions[scopes[i].namespace] ? msg('上次更新') + ' · ' + when(new Date(q.dataUpdatedAt).toISOString()) : undefined
            }
            action={<Button onClick={() => void q.refetch()}>{msg('重试')}</Button>}
          />
        ) : null,
      )}
      {namespaces.length > 0 ? <Content key={JSON.stringify(permissions)} data={data} view={view} /> : null}
    </section>
  )
}

// Invalidate editor state together with its scope and authorization snapshot.
function Content({ data, view }: { data: Omit<Workspace, 'navigate'>; view: View }) {
  const [screen, setScreen] = useState<Screen>()
  const workspace: Workspace = { ...data, navigate: setScreen }
  if (screen?.kind === 'change') return <ChangeDetail workspace={workspace} namespace={screen.namespace} id={screen.id} />
  if (screen?.kind === 'draft') return <Wizard workspace={workspace} draft={screen.draft} />
  if (screen?.kind === 'release') return <Detail workspace={workspace} row={screen.release} />
  if (screen?.kind === 'catalog' || (view === 'charts' && !screen))
    return <ChartCatalog workspace={workspace} current={screen?.kind === 'catalog' ? screen.release : undefined} />
  if (view === 'changes' || screen?.kind === 'changes')
    return <ChangeList workspace={workspace} filter={screen?.kind === 'changes' ? screen.name : undefined} />
  return <Releases workspace={workspace} />
}
