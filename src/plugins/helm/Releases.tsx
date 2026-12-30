import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Alert, Button, Descriptions, Drawer, Input, Modal, Segmented, Select, Table, Tabs, Tag } from 'antd'
import { GitBranch, Plus, Search } from 'lucide-react'
import { helmApi, type HelmScope, type Release, type Member } from '@/api/helm'
import { PageHeader } from '@/shell/components/PageHeader'
import { Panel, PanelBody, CodeBlock, PanelToolbar } from '@/shell/components/primitives'
import { StatusBadge, EmptyState } from '@/shell/components/feedback'
import { useCompactLayout } from '@/shell/use-media-query'
import { resourceConfigs } from '@/config/resources'
import { useMessage } from '@/shell/i18n/messages'
import { Back, crumbs, Pending, Phase, Problem, Refresh, SourceSummary, useRefresh, type Workspace } from './common'
import { changes, inProgress, ownerLabel, releaseStatus, short, when, yaml } from './model'
import { openView, paths } from './routes'

interface Props {
  workspace: Workspace
}
function State({ row }: { row: Release }) {
  const tone = row.status === 'deployed' ? 'success' : row.status.startsWith('pending-') ? 'warning' : undefined
  return (
    <StatusBadge status={row.status} tone={tone}>
      {releaseStatus(row.status)}
    </StatusBadge>
  )
}
function ready(r: Member | Release) {
  return r.desired !== undefined ? (r.ready ?? 0) + '/' + r.desired : '—'
}

export function Releases({ workspace: w }: Props) {
  const msg = useMessage()
  const [text, setText] = useState('')
  const [status, setStatus] = useState('')
  const [owner, setOwner] = useState('')
  const compact = useCompactLayout(650)
  const rows = w.releases.filter(
    (r) =>
      (!status || status === r.status) &&
      (!owner || owner === r.owner) &&
      [r.name, r.namespace, r.chart, r.source?.repo, r.source?.commit].some((x) => x?.toLowerCase().includes(text.trim().toLowerCase())),
  )
  const show = (release: Release) => w.navigate({ kind: 'release', release })
  const write = w.namespaces.some((ns) => w.permissions[ns]?.write)
  return (
    <>
      <PageHeader
        title={msg('发布实例')}
        breadcrumbs={crumbs()}
        actions={
          <>
            <Refresh />
            <Button type={write ? 'primary' : 'default'} icon={write ? <Plus size={14} /> : null} onClick={() => openView(w.ctx, 'charts')}>
              {write ? msg('安装 Chart') : msg('Chart 目录')}
            </Button>
          </>
        }
      />
      <Panel>
        <PanelToolbar
          start={
            <>
              <Input
                allowClear
                prefix={<Search size={14} />}
                style={{ width: 300, maxWidth: '100%' }}
                aria-label={msg('搜索实例')}
                placeholder={msg('搜索实例、空间、Chart、仓库或 SHA')}
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
              <Select
                aria-label={msg('管理归属')}
                value={owner}
                style={{ minWidth: 126 }}
                options={[
                  { value: '', label: msg('全部归属') },
                  ...[...new Set(w.releases.map((x) => x.owner))].map((value) => ({ label: ownerLabel(value), value })),
                ]}
                onChange={setOwner}
              />
              <Select
                aria-label={msg('发布状态')}
                value={status}
                style={{ minWidth: 126 }}
                options={[
                  { value: '', label: msg('全部状态') },
                  ...[...new Set(w.releases.map((x) => x.status))].map((value) => ({ label: releaseStatus(value), value })),
                ]}
                onChange={setStatus}
              />
              {(text || status || owner) && (
                <Button
                  type="link"
                  onClick={() => {
                    setText('')
                    setStatus('')
                    setOwner('')
                  }}
                >
                  {msg('清空筛选')}
                </Button>
              )}
            </>
          }
          end={<span className="text-ink-weak">{msg('共 {{0}} 个实例', rows.length)}</span>}
        />
        <Table
          rowKey={(r) => r.namespace + '/' + r.name}
          dataSource={rows}
          size="small"
          pagination={{ hideOnSinglePage: true }}
          columns={[
            {
              title: msg('实例 / 空间'),
              render: (_, r) => (
                <>
                  <Button type="link" size="small" onClick={() => show(r)}>
                    {r.name}
                  </Button>
                  <div className="text-ink-weak text-xs">{r.namespace}</div>
                </>
              ),
            },
            {
              title: msg('Chart / 版本'),
              hidden: compact,
              render: (_, r) => (
                <>
                  <strong>{r.chart}</strong> {r.version}
                  <div className="helm-row text-ink-weak text-xs">
                    {r.source?.repo}
                    {r.source?.commit && (
                      <>
                        <GitBranch size={12} />
                        <code>{short(r.source.commit)}</code>
                      </>
                    )}
                  </div>
                </>
              ),
            },
            { title: msg('管理归属'), hidden: compact, render: (_, r) => <Tag>{ownerLabel(r.owner)}</Tag> },
            {
              title: msg('状态'),
              render: (_, r) => (
                <>
                  <State row={r} />
                  {compact && <div className="text-ink-weak text-xs">{ownerLabel(r.owner)}</div>}
                </>
              ),
            },
            { title: msg('就绪'), responsive: ['lg'], render: (_, r) => ready(r) },
            { title: msg('修订'), responsive: ['lg'], render: (_, r) => 'r' + r.revision },
            { title: msg('更新时间'), responsive: ['xl'], render: (_, r) => when(r.updated) },
            {
              title: msg('操作'),
              align: 'right',
              render: (_, r) => (
                <Button type="link" size="small" onClick={() => show(r)}>
                  {r.owner === 'unmanaged' && w.permissions[r.namespace]?.admin ? msg('纳入管理') : msg('详情')}
                </Button>
              ),
            },
          ]}
        />
      </Panel>
    </>
  )
}
const fresh = { retry: false, staleTime: 0, gcTime: 0 }
export function Detail({ workspace: w, row }: Props & { row: Release }) {
  const msg = useMessage()
  const scope = w.scopes.find((x) => x.namespace === row.namespace)!
  const query = useQuery({
    ...fresh,
    queryKey: ['helm', 'release', scope, row.name],
    queryFn: ({ signal }) => helmApi.detail(scope, row.name, 0, signal),
  })
  const records = useQuery({ ...fresh, queryKey: ['helm', 'changes', scope], queryFn: ({ signal }) => helmApi.changes(scope, signal) })
  const [confirm, setConfirm] = useState<Release>()
  const [tab, setTab] = useState('overview')
  const refresh = useRefresh()
  const { mutate, isPending, error, reset } = useMutation({
    mutationFn: (r: Release) => helmApi.ownership(scope, r, r.owner === 'unmanaged'),
    onSuccess: async () => {
      setConfirm(undefined)
      await refresh()
    },
  })
  const r = query.data
  const back = (
    <Back text={msg('发布实例')} onClick={() => (w.ctx.router.path === paths.releases ? w.navigate() : openView(w.ctx, 'releases'))} />
  )
  if (!r || query.error)
    return (
      <>
        {back}
        <Pending query={query} />
      </>
    )
  const rights = w.permissions[scope.namespace]
  const visible = !!rights?.values
  const recent = (records.data?.items || []).filter((x) => x.name === r.name)
  const waiting = recent.find(inProgress)
  const idle = !!records.data && !records.error && !waiting && !r.status.startsWith('pending-') && r.status !== 'uninstalling'
  const editable = idle && r.owner === 'workspace' && rights?.write
  const ownerPath = r.owner === 'delivery' ? '/control/baseline/releases' : r.owner === 'group' ? '/control/agent/resource-groups' : ''
  const adopt = r.owner === 'unmanaged'
  const ownership = adopt ? msg('纳入管理') : msg('解除纳管')
  const begin = (action: 'rollback' | 'update' | 'uninstall', target?: Release) =>
    w.navigate({ kind: 'draft', draft: { scope, name: r.name, action, release: r, target } })
  const view = (id: string) => w.navigate({ kind: 'change', namespace: r.namespace, id })
  const overview = (
    <div className="grid gap-4">
      <Descriptions
        size="small"
        column={{ xs: 1, sm: 2, lg: 3 }}
        items={[
          { label: msg('管理归属'), children: ownerLabel(r.owner) },
          { label: msg('修订'), children: 'r' + r.revision },
          { label: msg('就绪'), children: ready(r) },
          { label: msg('Chart 版本'), children: r.chart + ' · ' + r.version },
          { label: msg('应用版本'), children: r.appVersion || '—' },
          { label: msg('更新时间'), children: when(r.updated) },
        ]}
      />
      <SourceSummary source={r.source} />
      <div className="helm-row">
        {editable && (
          <>
            <Button type="primary" disabled={!visible} onClick={() => begin('update')}>
              {msg('更新配置')}
            </Button>
            <Button disabled={!visible || !r.source?.repo} onClick={() => w.navigate({ kind: 'catalog', release: r })}>
              {msg('升级 Chart')}
            </Button>
            <Button onClick={() => setTab('history')}>{msg('回滚')}</Button>
            <Button danger onClick={() => begin('uninstall')}>
              {msg('卸载实例')}
            </Button>
          </>
        )}
        {idle && rights?.admin && (adopt || r.owner === 'workspace') && (
          <Button
            onClick={() => {
              reset()
              setConfirm(r)
            }}
          >
            {ownership}
          </Button>
        )}
      </div>
      {editable && !r.source?.repo && <Alert showIcon type="info" title={msg('此实例未记录制品来源，无法从仓库升级。')} />}
      <div className="helm-bar">
        <strong>{msg('近期变更')}</strong>
        <Button type="link" onClick={() => w.navigate({ kind: 'changes', name: r.name })}>
          {msg('操作记录')}
        </Button>
      </div>
      {recent.slice(0, 3).map((x) => (
        <div key={x.id} className="helm-row">
          <Phase change={x} />
          <Button type="link" onClick={() => view(x.id)}>
            {x.id}
          </Button>
          {x.requester} · {when(x.updated)}
        </div>
      ))}
    </div>
  )
  const item = { scope, r, visible }
  return (
    <>
      <PageHeader
        title={r.name}
        description={scope.cluster + ' / ' + r.namespace}
        breadcrumbs={[...crumbs(), msg('发布实例')]}
        actions={
          <>
            {back}
            <Refresh busy={query.isFetching} />
          </>
        }
      />
      <div className="helm-row">
        <State row={r} />
        <Tag>{ownerLabel(r.owner)}</Tag>
        <code>
          {r.chart} · {r.version}
        </code>
      </div>
      {r.owner !== 'workspace' && (
        <Alert
          showIcon
          type="info"
          action={
            ownerPath && w.ctx.policy.canAccessPath(ownerPath) ? (
              <Button href={ownerPath + '?' + new URLSearchParams({ ...scope })} target="_blank" rel="noopener noreferrer">
                {r.owner === 'delivery' ? msg('版本与发布') : msg('资源组')}
              </Button>
            ) : undefined
          }
          title={
            adopt ? msg('管理员确认归属并纳管后，工作空间才可发起变更。') : msg('由{{0}}管理，请在原管理入口操作。', ownerLabel(r.owner))
          }
        />
      )}
      {waiting && (
        <Alert
          showIcon
          type="warning"
          title={msg('该实例存在未完成的变更')}
          action={<Button onClick={() => view(waiting.id)}>{msg('查看记录')}</Button>}
        />
      )}
      <Problem error={records.error} retry={records.refetch} />
      <Panel>
        <PanelBody>
          <Tabs
            activeKey={tab}
            onChange={setTab}
            items={[
              { key: 'overview', label: msg('概览'), children: overview },
              { key: 'resources', label: msg('资源清单'), children: <Resources {...item} /> },
              ...(visible
                ? [
                    { key: 'values', label: 'Values', children: <Configuration row={r} /> },
                    { key: 'manifest', label: 'Manifest', children: <Manifest text={r.manifest || ''} /> },
                  ]
                : []),
              {
                key: 'history',
                label: msg('修订历史'),
                children: <History {...item} rollback={editable ? (target) => begin('rollback', target) : undefined} />,
              },
              { key: 'events', label: msg('事件与诊断'), children: <Events {...item} /> },
            ]}
          />
        </PanelBody>
      </Panel>
      {confirm && rights?.admin && (
        <Modal
          open
          title={ownership}
          okText={msg('确认{{0}}', ownership)}
          onCancel={() => setConfirm(undefined)}
          onOk={() => mutate(confirm)}
          confirmLoading={isPending}
          okButtonProps={{ disabled: !idle || confirm.uid !== r.uid || confirm.owner !== r.owner }}
        >
          <div className="grid gap-3">
            <strong>
              {scope.cluster} / {r.namespace} / {r.name} · r{r.revision}
            </strong>
            <div>
              {r.chart} {r.version} · {r.uid}
            </div>
            <CodeBlock>{(r.resources || []).map((x) => x.kind + '/' + x.name).join('\n') || '—'}</CodeBlock>
            <Alert
              type="warning"
              title={
                adopt
                  ? msg('请确认此实例未被其他发布系统管理。纳管后可从工作空间修改实例。')
                  : msg('解除后仅保留只读访问，运行资源和修订历史不受影响。')
              }
            />
            <Problem error={error} />
          </div>
        </Modal>
      )}
    </>
  )
}

interface DetailProps {
  scope: HelmScope
  r: Release
  visible: boolean
}
function Resources({ scope, r, visible }: DetailProps) {
  const msg = useMessage()
  const [member, setMember] = useState<Member>()
  const resource =
    member && resourceConfigs.find((x) => x.kind === member.kind && [x.group, x.version].filter(Boolean).join('/') === member.apiVersion)
  const item = useQuery({
    ...fresh,
    queryKey: ['helm', 'resource', scope, r.uid, member],
    queryFn: ({ signal }) => helmApi.resource(scope, r.name, member!, signal),
    enabled: !!member && visible,
  })
  return (
    <>
      <Table
        rowKey={(x) => x.apiVersion + '/' + x.kind + '/' + x.name}
        dataSource={r.resources || []}
        size="small"
        pagination={{ hideOnSinglePage: true }}
        columns={[
          { title: msg('资源类型'), dataIndex: 'kind' },
          {
            title: msg('名称'),
            render: (_, x) =>
              visible ? (
                <Button type="link" size="small" onClick={() => setMember(x)}>
                  {x.name}
                </Button>
              ) : (
                x.name
              ),
          },
          { title: msg('状态'), render: (_, x) => (x.status ? <StatusBadge status={x.status} /> : '—') },
          { title: msg('就绪'), render: (_, x) => ready(x) },
        ]}
      />
      <Drawer open={!!member && visible} title={member?.kind + ' / ' + member?.name} size={620} onClose={() => setMember(undefined)}>
        {member && resource && !!item.data && !item.error && (
          <Button
            type="link"
            href={'/control/' + resource.key + '/' + encodeURIComponent(member.name) + '/info?' + new URLSearchParams({ ...scope })}
            target="_blank"
            rel="noopener noreferrer"
          >
            {msg('查看资源详情')}
          </Button>
        )}
        {member &&
          visible &&
          (!item.data || item.error ? <Pending query={item} /> : <CodeBlock maxHeight="none">{yaml(item.data.object)}</CodeBlock>)}
      </Drawer>
    </>
  )
}
function Configuration({ row: r }: { row: Release }) {
  const msg = useMessage()
  const [mode, setMode] = useState('live')
  return (
    <div className="grid gap-3">
      <Segmented
        value={mode}
        onChange={setMode}
        options={[
          { label: msg('生效配置'), value: 'live' },
          { label: msg('对比默认值'), value: 'diff' },
          { label: msg('Chart 默认值'), value: 'base' },
        ]}
      />
      <CodeBlock maxHeight="32rem">
        {yaml(mode === 'diff' ? changes(r.defaults || {}, r.values || {}) : mode === 'base' ? r.defaults : r.values)}
      </CodeBlock>
    </div>
  )
}
function Manifest({ text }: { text: string }) {
  const msg = useMessage()
  const [kind, setKind] = useState('')
  const docs = text
    .split(/^---[ \t]*\r?$/m)
    .map((body) => ({ body, kind: body.match(/^kind:\s*([\w.-]+)/m)?.[1] }))
    .filter((x) => x.body.trim())
  return (
    <div className="grid gap-3">
      <Select
        className="max-w-xs"
        value={kind}
        onChange={setKind}
        options={[
          { value: '', label: msg('全部类型') },
          ...[...new Set(docs.flatMap((x) => (x.kind ? [x.kind] : [])))].map((value) => ({ label: value, value })),
        ]}
      />
      <CodeBlock maxHeight="32rem">
        {docs
          .filter((x) => !kind || kind === x.kind)
          .map((x) => x.body.trim())
          .join('\n---\n') || '—'}
      </CodeBlock>
    </div>
  )
}
function History({ scope, r, visible, rollback }: DetailProps & { rollback?: (target: Release) => void }) {
  const msg = useMessage()
  const history = useQuery({
    ...fresh,
    queryKey: ['helm', 'history', scope, r.name],
    queryFn: ({ signal }) => helmApi.history(scope, r.name, signal),
  })
  const [rev, setRev] = useState<number>()
  const selected = useQuery({
    ...fresh,
    queryKey: ['helm', 'release', scope, r.name, rev],
    queryFn: ({ signal }) => helmApi.detail(scope, r.name, rev, signal),
    enabled: !!rev,
  })
  if (!history.data || history.error) return <Pending query={history} />
  const older = selected.data
  return (
    <>
      <Table
        rowKey="revision"
        size="small"
        dataSource={history.data.items || []}
        pagination={{ hideOnSinglePage: true }}
        columns={[
          { title: msg('修订'), render: (_, x) => 'r' + x.revision },
          {
            title: msg('Chart 版本'),
            render: (_, x) => (
              <>
                {x.version} <code>{short(x.source?.commit)}</code>
              </>
            ),
          },
          { title: msg('状态'), render: (_, x) => <State row={x} /> },
          { title: msg('更新时间'), responsive: ['lg'], render: (_, x) => when(x.updated) },
          {
            title: msg('操作'),
            align: 'right',
            render: (_, x) =>
              x.revision === r.revision ? (
                msg('当前版本')
              ) : (
                <div className="helm-row justify-end">
                  <Button size="small" type="link" onClick={() => setRev(x.revision)}>
                    {msg('对比')}
                  </Button>
                  {rollback && ['deployed', 'superseded'].includes(x.status) && (
                    <Button size="small" type="link" onClick={() => rollback(x)}>
                      {msg('回滚')}
                    </Button>
                  )}
                </div>
              ),
          },
        ]}
      />
      <Drawer title={'r' + rev + ' → r' + r.revision} size={780} open={!!rev} onClose={() => setRev(undefined)}>
        {rev &&
          (!older || selected.error ? (
            <Pending query={selected} />
          ) : (
            <div className="grid gap-4">
              {[older, r].map((row) => (
                <div className="grid gap-2" key={row.revision}>
                  <strong>
                    r{row.revision} · {row.chart} {row.version}
                  </strong>
                  <SourceSummary source={row.source} />
                  {visible && <CodeBlock>{yaml(row.values)}</CodeBlock>}
                </div>
              ))}
            </div>
          ))}
      </Drawer>
    </>
  )
}
function Events({ scope, r }: DetailProps) {
  const msg = useMessage()
  const query = useQuery({
    ...fresh,
    queryKey: ['helm', 'events', scope, r.name],
    queryFn: ({ signal }) => helmApi.events(scope, r.name, signal),
  })
  if (!query.data || query.error) return <Pending query={query} />
  if (!query.data.items?.length) return <EmptyState text={msg('暂无事件')} />
  return (
    <div className="grid gap-3">
      {query.data.items.map((x, i) => (
        <Alert
          key={i}
          showIcon
          type={x.type === 'Warning' ? 'warning' : 'info'}
          title={[x.object, x.reason, when(x.time)].join(' · ')}
          description={x.message}
        />
      ))}
    </div>
  )
}
