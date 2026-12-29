import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Drawer, Input, Segmented, Select, Space, Tabs, Tag, Tooltip } from 'antd'
import {
  Check,
  FileArchive,
  FileCode2,
  FolderClosed,
  FolderOpen,
  GitBranch,
  GitCommitHorizontal,
  GitCompare,
  LockKeyhole,
  Package,
  Plus,
  Search,
  Server,
  ShipWheel,
} from 'lucide-react'
import { helmApi, type Release, type ChartEntry, type Repository, type SourceSelection, type HelmScope } from '@/api/helm'
import { useMessage } from '@/shell/i18n/messages'
import { useAuthState } from '@/shell/auth-service'
import { PageHeader } from '@/shell/components/PageHeader'
import { Panel, PanelBody, CodeBlock } from '@/shell/components/primitives'
import { EmptyState, StatusBadge } from '@/shell/components/feedback'
import { Back, crumbs, Pending, Refresh, SourceSummary, type Workspace } from './common'
import { changes, short, yaml, chartKey } from './model'
import { openView } from './routes'

const opts = (items: string[]) => items.map((value) => ({ label: value, value }))
const category = (r: Repository) => (r.type === 'git' || r.type === 'offline' ? r.type : 'chart')
const pickKey = (c: ChartEntry) => JSON.stringify([c.name, c.path, c.version])

export function ChartCatalog({ workspace: w, current }: { workspace: Workspace; current?: Release }) {
  const msg = useMessage()
  const admin = useAuthState().identities.platformAdmin
  const params = new URLSearchParams(w.ctx.router.search)
  const [ns, setNs] = useState(current?.namespace || w.namespaces[0])
  const scope = w.scopes.find((x) => x.namespace === ns)!
  const repos = useQuery({
    queryKey: ['helm', 'repos', scope],
    queryFn: ({ signal }) => helmApi.repositories(scope, signal),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  })
  const [tab, setTab] = useState(params.get('channel') || '')
  const [repoName, setRepo] = useState(params.get('repo') || '')
  const list = (repos.data?.items || []).filter((x) => x.enabled && x.synced !== false)
  const bound = list.find((x) => x.name === current?.source?.repo)
  const active = bound ? category(bound) : tab || 'chart'
  const choices = list.filter((x) => category(x) === active)
  const repo = bound || choices.find((x) => x.name === repoName) || choices[0]
  const back = () => w.navigate(current ? { kind: 'release', release: current } : undefined)
  return (
    <>
      <PageHeader
        title={current ? msg('升级 Chart') + ' · ' + current.name : msg('Chart 目录')}
        breadcrumbs={crumbs()}
        actions={
          <Space wrap>
            {current ? (
              <Back onClick={back} text={msg('返回实例')} />
            ) : (
              <>
                <Refresh busy={repos.isFetching} />
                {admin && (
                  <>
                    <Button icon={<Server size={14} />} onClick={() => openView(w.ctx, 'repositories')}>
                      {msg('仓库管理')}
                    </Button>
                    {active === 'git' && (
                      <Button icon={<Plus size={14} />} onClick={() => openView(w.ctx, 'repositories', { connect: 'git' })}>
                        {msg('接入 Git 仓库')}
                      </Button>
                    )}
                  </>
                )}
              </>
            )}
          </Space>
        }
      />
      {current && <SourceSummary source={current.source} />}
      <Tabs
        activeKey={active}
        onChange={(v) => {
          setTab(v)
          setRepo('')
        }}
        items={[
          { key: 'chart', label: msg('Chart 仓库'), icon: <Package size={14} /> },
          { key: 'git', label: msg('Git 仓库'), icon: <GitBranch size={14} /> },
          { key: 'offline', label: msg('离线包'), icon: <FileArchive size={14} /> },
        ].map((x) => ({ ...x, disabled: !!current?.source && x.key !== active }))}
        tabBarExtraContent={
          !current && w.namespaces.length > 1 ? (
            <Select aria-label={msg('目标空间')} value={ns} options={opts(w.namespaces)} onChange={setNs} style={{ maxWidth: 168 }} />
          ) : undefined
        }
      />
      {!repos.data || repos.error ? (
        <Pending query={repos} />
      ) : current?.source && !bound ? (
        <Alert type="warning" showIcon title={msg('原仓库已停用或撤权，暂时无法升级。')} />
      ) : !repo ? (
        <EmptyState text={msg('暂无已授权的仓库')} hint={msg('请联系平台管理员接入仓库并授予当前项目访问权限。')} />
      ) : (
        <Picker key={ns + '/' + repo.name} {...{ workspace: w, current, scope, repo, choices, setRepo }} />
      )}
    </>
  )
}

interface PickerProps {
  workspace: Workspace
  current?: Release
  scope: HelmScope
  repo: Repository
  choices: Repository[]
  setRepo: (name: string) => void
}
function Picker({ workspace: w, current, scope, repo, choices, setRepo }: PickerProps) {
  const msg = useMessage()
  const git = repo.type === 'git'
  const [mode, setMode] = useState<NonNullable<SourceSelection['refType']>>('branch')
  const [ref, setRef] = useState('')
  const [sha, setSha] = useState('')
  const [filter, setFilter] = useState('')
  const [key, setKey] = useState('')
  const [file, selectFile] = useState(current?.source?.valuesFile || '')
  const [drawer, setDrawer] = useState(false)
  const [compare, setCompare] = useState(false)
  const query: SourceSelection = git ? { repo: repo.name, refType: mode, ref: mode === 'commit' ? sha : ref } : { repo: repo.name }
  const base = useQuery({
    queryKey: ['helm', 'catalog', scope, repo.name],
    queryFn: ({ signal }) => helmApi.catalog(scope, { repo: repo.name }, signal),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  })
  const looking = git && (mode !== 'branch' || !!ref)
  const requested = useQuery({
    queryKey: ['helm', 'catalog', scope, query],
    queryFn: ({ signal }) => helmApi.catalog(scope, query, signal),
    enabled: looking && !!query.ref,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  })
  const catalog = looking ? requested : base
  const data = catalog.error ? undefined : catalog.data
  const all = (data?.charts || []).filter((x) => !current || (x.name === current.chart && (x.path || '') === (current.source?.path || '')))
  const filtered = all.filter((x) => (x.name + ' ' + x.path + ' ' + x.version).toLowerCase().includes(filter.toLowerCase()))
  const selected = filtered.find((x) => pickKey(x) === key) || filtered[0]
  const valueFiles = selected?.valuesFiles || []
  const valuesFile = valueFiles.includes(file) ? file : ''
  const source = {
    ...query,
    ref: query.ref || data?.ref,
    commit: data?.commit,
    chart: selected?.name,
    path: selected?.path,
    version: selected?.version,
    valuesFile,
  }
  const perm = w.permissions[scope.namespace]
  const resolved = useQuery({
    queryKey: ['helm', 'resolve', scope, source],
    queryFn: ({ signal }) => helmApi.resolve(scope, source, signal),
    enabled: !!selected && !!perm?.values && (!git || !!source.commit),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  })
  const artifact = resolved.error ? undefined : resolved.data
  const releaseSelection = artifact?.selection
  const existing = w.releases.filter(
    (r) => r.chart === selected?.name && r.source?.repo === repo.name && (r.source?.path || '') === (selected?.path || ''),
  )
  const identical = current && current.source && chartKey(current.source) === chartKey(releaseSelection)
  const install = () => {
    if (!artifact || !perm?.write || !releaseSelection || !selected) return
    w.navigate({
      kind: 'draft',
      draft: {
        scope,
        name: current?.name || selected.name,
        action: current ? 'upgrade' : 'install',
        release: current,
        resolved: artifact,
        source: releaseSelection,
      },
    })
  }
  const reset = () => {
    setKey('')
    setFilter('')
    selectFile(current?.source?.valuesFile || '')
  }
  const repoLabel = git ? msg('Git 仓库') : msg('来源仓库')
  const names = mode === 'tag' ? base.data?.tags : base.data?.branches
  const input = mode === 'branch' ? msg('分支名称') : msg('标签名称')
  return (
    <div className="grid min-w-0 gap-4">
      <Panel>
        <PanelBody>
          <div className="helm-filters">
            <label>
              {repoLabel}
              <Select
                aria-label={repoLabel}
                value={repo.name}
                disabled={!!current?.source}
                onChange={setRepo}
                options={choices.map((x) => ({ value: x.name, label: x.name }))}
                prefix={git && <GitBranch size={14} />}
              />
            </label>
            {git && (
              <>
                <div>
                  {msg('引用类型')}
                  <Segmented
                    block
                    value={mode}
                    options={[
                      { label: msg('分支'), value: 'branch' },
                      { label: msg('标签'), value: 'tag' },
                      { label: msg('提交'), value: 'commit' },
                    ]}
                    onChange={(v) => {
                      setMode(v as typeof mode)
                      setRef(v === 'tag' ? base.data?.tags?.[0] || '' : '')
                      setSha('')
                      reset()
                    }}
                  />
                </div>
                {mode === 'commit' ? (
                  <label>
                    {msg('提交 SHA')}
                    <Input
                      aria-label={msg('提交 SHA')}
                      maxLength={40}
                      value={ref}
                      placeholder={msg('完整的 40 位 SHA')}
                      onChange={(e) => {
                        const value = e.target.value.trim()
                        setRef(value)
                        setSha(/^[a-f0-9]{40}$/i.test(value) ? value : '')
                        reset()
                      }}
                    />
                  </label>
                ) : (
                  <label>
                    {input}
                    <Select
                      showSearch
                      aria-label={input}
                      placeholder={input}
                      onChange={(value) => {
                        setRef(value)
                        reset()
                      }}
                      value={ref || data?.ref || undefined}
                      options={opts(names || [])}
                    />
                  </label>
                )}
              </>
            )}
            {!git && (
              <span className="helm-row">
                <Tag>{repo.type.toUpperCase()}</Tag>
                {repo.url}
              </span>
            )}
          </div>
        </PanelBody>
        {git && data?.commit && (
          <div className="helm-strip">
            <span className="helm-row">
              <StatusBadge tone="success">{msg('已解析')}</StatusBadge>
              <GitCommitHorizontal size={15} />
              <Tooltip title={data.commit}>
                <code>{short(data.commit)}</code>
              </Tooltip>
              <Button
                type="link"
                size="small"
                onClick={() => {
                  const commit = data.commit!
                  setRef(commit)
                  setSha(commit)
                  setMode('commit')
                }}
              >
                {msg('固定此提交')}
              </Button>
            </span>
            <span className="break-all font-mono">{repo.url}</span>
          </div>
        )}
      </Panel>
      {looking && !query.ref ? (
        <Alert showIcon type="info" title={mode === 'tag' ? msg('当前仓库没有可用标签') : msg('请输入完整的 40 位提交 SHA')} />
      ) : !data ? (
        <Pending query={catalog} />
      ) : !all.length ? (
        <EmptyState text={git ? msg('未找到匹配的 Chart.yaml') : msg('未找到可用的 Chart')} />
      ) : (
        <>
          <div className="helm-split">
            <Panel>
              <div className="helm-bar">
                <strong>
                  {msg('Chart 目录')} <Tag>{all.length}</Tag>
                </strong>
                {git && <span className="text-xs text-ink-weak">Chart.yaml</span>}
              </div>
              <div className="grid gap-2 p-3">
                <Input
                  allowClear
                  aria-label={msg('搜索 Chart')}
                  placeholder={msg('搜索名称、目录或版本')}
                  prefix={<Search size={14} />}
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                />
                <div className="helm-paths">
                  {filtered.map((x) => {
                    const active = x === selected,
                      Icon = active ? FolderOpen : FolderClosed
                    return (
                      <button
                        type="button"
                        key={pickKey(x)}
                        aria-pressed={active}
                        onClick={() => {
                          setKey(pickKey(x))
                          selectFile('')
                          setCompare(false)
                        }}
                      >
                        <Icon size={15} />
                        <span>
                          <strong>{x.name}</strong>
                          <small>{git ? x.path || './' : x.version}</small>
                        </span>
                        {active && <Check size={14} />}
                      </button>
                    )
                  })}
                </div>
                {!selected && <EmptyState text={msg('没有匹配的目录')} />}
              </div>
            </Panel>
            {selected && (
              <Panel>
                <div className="helm-bar">
                  <span className="helm-row">
                    <ShipWheel size={16} />
                    <strong>{selected.name}</strong>
                    <Tag>Chart {selected.version}</Tag>
                    {selected.appVersion && (
                      <Tag>
                        {msg('应用')} {selected.appVersion}
                      </Tag>
                    )}
                  </span>
                  <Button icon={<FileCode2 size={14} />} type="link" onClick={() => setDrawer(true)}>
                    {msg('版本详情')}
                  </Button>
                </div>
                <PanelBody>
                  <div className="grid min-w-0 gap-3">
                    <div className="text-ink-weak">{selected.description}</div>
                    {!perm?.values ? (
                      <Alert type="info" title={msg('当前身份不可查看 Values')} />
                    ) : (
                      <>
                        <div className="helm-row">
                          <strong>{msg('Values 文件')}</strong>
                          <Select
                            aria-label={msg('Values 文件')}
                            className="min-w-0 flex-1"
                            value={valuesFile}
                            options={[{ value: '', label: msg('默认配置') }, ...opts(valueFiles)]}
                            onChange={selectFile}
                          />
                          <Button type="link" size="small" icon={<GitCompare size={14} />} onClick={() => setCompare(!compare)}>
                            {compare ? msg('返回预览') : msg('对比默认值')}
                          </Button>
                        </div>
                        {!artifact ? (
                          <Pending query={resolved} />
                        ) : (
                          <CodeBlock maxHeight="20rem">
                            {yaml(compare ? changes(artifact.defaults || {}, artifact.values || {}) : artifact.values)}
                          </CodeBlock>
                        )}
                      </>
                    )}
                    {identical && <Alert type="warning" showIcon title={msg('实例已使用此版本和提交，请选择其他版本或更新配置。')} />}
                  </div>
                </PanelBody>
                <div className="helm-strip">
                  <span className="helm-row">
                    <LockKeyhole size={13} />
                    {short(releaseSelection?.commit) || releaseSelection?.version || '—'}
                  </span>
                  <Space wrap>
                    {!current && !!existing.length && (
                      <Button type="text" onClick={() => setDrawer(true)}>
                        {msg('已安装 {{0}} 个实例', existing.length)}
                      </Button>
                    )}
                    <Button
                      type="primary"
                      data-testid="helm-install"
                      icon={<Plus size={14} />}
                      disabled={!artifact || !perm?.write || !!identical || resolved.isFetching || catalog.isFetching}
                      onClick={install}
                    >
                      {current ? msg('配置升级') : msg('安装 Chart')}
                    </Button>
                  </Space>
                </div>
                <Drawer open={drawer} title={msg('版本详情')} onClose={() => setDrawer(false)} size={480}>
                  <CodeBlock>{yaml({ ...selected, commit: source.commit, digest: releaseSelection?.digest })}</CodeBlock>
                  {existing.map((r) => (
                    <div className="helm-bar" key={r.namespace + '/' + r.name}>
                      <span>
                        {r.namespace} / {r.name}
                      </span>
                      <Button type="link" onClick={() => w.navigate({ kind: 'release', release: r })}>
                        {msg('查看实例')}
                      </Button>
                    </div>
                  ))}
                </Drawer>
              </Panel>
            )}
          </div>
        </>
      )}
    </div>
  )
}
