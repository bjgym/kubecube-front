import { msg, useMessage } from '@/shell/i18n/messages'
import type { Context } from '@deepseek-ai/cordis'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Drawer, Input, Modal, Popconfirm, Segmented, Select, Tabs } from 'antd'
import { ArrowLeft, ArrowRight, ArrowLeftRight, Plus, Activity, BookOpen, Network } from 'lucide-react'
import { useMemo, useState } from 'react'
import { StatusBadge } from '@/shell/components/feedback'
import { classifyFailure } from './domain/reasons'
import { createApi } from './domain/api'
import { formatWorkload } from './domain/format'
import { dnsName } from './domain/policy-form'
import type { ExposureFilter } from './domain/exposure'
import type { DiagnosisSeed, ExplainResponse, PolicyRef } from './domain/types'
import { CalicoView } from './CalicoView'
import { EditorView, type EditorLaunch } from './EditorView'
import { ExplainView } from './ExplainView'
import { ExposureView, NetworkOverview } from './ExposureView'
import { GraphView } from './GraphView'
import { PoliciesView } from './PoliciesView'
import { PolicyDialog } from './components/PolicyDialog'

type Home = 'policies' | 'workloads' | 'analysis'
type View = Home | 'explain' | 'editor'
const index = [
  ['查找策略', '策略清单 → 查看规则', '搜索策略、标签、工作负载或端口，筛选方向，重试读取失败的空间。'],
  ['核对作用对象', '工作负载 → 查看策略', '检查匹配的 Pod、标签、端口和入站、出站的叠加策略。策略详情可查看原始 YAML。'],
  ['定位连接问题', '检查连接', '比较来源出站和目标入站，查看适用策略，交换两端，按原路径复核。'],
  ['分析全局风险', '网络分析', '筛选允许、拒绝和发布路径，查看拓扑、暴露面和主机网络例外。'],
  ['创建与维护', '新建策略或清单 → 编辑、删除', '使用工作负载向导或切换到表单、JSON。支持模板、多条规则、标签表达式、网段和端口范围。'],
  ['核对变更', '预览影响 → 提交', '查看内外部连接变化、对象对比，导出回滚材料。提交时再次校验版本、准入和预览摘要。'],
  ['检查分析条件', '环境与覆盖', '查看网络插件、可选策略 API、分析输入、写入条件和权限。'],
  ['只读与授权', '工作空间 → 集群管理', '在命名空间内只读查看。有权限的管理员可在集群中管理策略。服务未启用时可使用集群基础清单。'],
]
interface ConsoleProps {
  ctx: Context
  cluster: string
  namespace?: string
  embedded?: boolean
}

export function NetmgmtConsole(props: ConsoleProps) {
  // A workspace change is a hard boundary for drafts, paths and open dialogs.
  return <NetworkSession key={JSON.stringify([props.cluster, props.namespace])} {...props} />
}

const verdictLabels = {
  get allowed() {
    return msg('允许')
  },
  get denied() {
    return msg('拒绝')
  },
  get unknown() {
    return msg('未知')
  },
}

function NetworkSession({ ctx, cluster, namespace, embedded }: ConsoleProps) {
  const msg = useMessage()
  const tabs = [
    { key: 'policies', label: msg('策略清单') },
    { key: 'workloads', label: msg('工作负载') },
    { key: 'analysis', label: msg('网络分析') },
  ]

  const queries = useQueryClient()
  const api = useMemo(
    () =>
      createApi(
        { cluster, namespace, apiBase: '/api/v1/netmgmt' },
        {
          onUnauthorized: () => ctx.auth.handleUnauthorized(),
        },
      ),
    [cluster, namespace, ctx],
  )
  const readOnly = !embedded || Boolean(namespace)
  const target = '/platform/cluster/' + encodeURIComponent(cluster)
  const clusterView = target + '/netmgmt'
  const params = new URLSearchParams(ctx.router.search)
  const space = embedded && !readOnly ? params.get('policyNamespace')?.trim() || '' : ''
  const startInSpace = space.length <= 63 && !space.includes('.') && dnsName(space) ? space : ''
  const [selected, setSelected] = useState(namespace || startInSpace || '')
  const [home, setHome] = useState<Home>('policies')
  const [view, setView] = useState<View>('policies')
  const [analysis, setAnalysis] = useState<'graph' | 'exposure'>('graph')
  const [environment, setEnvironment] = useState(false)
  const [help, setHelp] = useState(false)
  const [choosing, setChoosing] = useState(false)
  const [choice, setChoice] = useState('')
  const [editorId, newEditorId] = useState(0)
  const [dirty, setDirty] = useState(false)
  const [pendingScope, setPendingScope] = useState<string | null>(null)
  const namespaces = useQuery({
    queryKey: ['netmgmt', 'namespaces', cluster],
    queryFn: ({ signal }) => api.listNamespaces(cluster, signal),
    enabled: !namespace,
    retry: false,
    staleTime: 30000,
  })
  const options = (namespaces.data ?? []).map((n) => ({ label: n.name, value: n.name }))
  const canManage = readOnly && ctx.policy.canAccessPath(clusterView)
  const handoff = (policy?: PolicyRef) => {
    const ns = policy?.namespace || selected
    if (ns) params.set('policyNamespace', ns)
    else params.delete('policyNamespace')
    if (policy) params.set('policy', policy.name)
    else params.delete('policy')
    void ctx.router.navigate(clusterView + (params.size ? '?' + params : ''))
  }
  const firstPolicy = params.get('policy')
  const [inspect, setInspect] = useState<PolicyRef | null>(
    startInSpace && firstPolicy && dnsName(firstPolicy) ? { namespace: startInSpace, name: firstPolicy } : null,
  )
  const [editor, setEditor] = useState<EditorLaunch | null>(null)
  const [pending, setPending] = useState<EditorLaunch | null>(null)
  const [writing, setWriting] = useState(false)
  const [filter, setFilter] = useState<ExposureFilter>('all')
  const [diagnosis, setDiagnosis] = useState<{ seed?: DiagnosisSeed; id: number }>({ id: 0 })
  const [path, setPath] = useState<DiagnosisSeed>()
  const [result, setResult] = useState<ExplainResponse>()
  const [before, setBefore] = useState<ExplainResponse>()
  const [origin, setOrigin] = useState<{ path: DiagnosisSeed; result?: ExplainResponse }>()
  const shared = { api, cluster, namespace, selectedNamespace: selected }
  const visit = (next: Home) => {
    setView(next)
    setHome(next)
  }
  const exposure = {
    api,
    cluster,
    namespace: selected || undefined,
    onFilter: (next: ExposureFilter) => {
      setFilter(next)
      setAnalysis('exposure')
      visit('analysis')
    },
  }
  const diagnose = (seed: DiagnosisSeed, review = false) => {
    if (writing) return
    setInspect(null)
    setDiagnosis((prev) => ({ seed, id: prev.id + 1 }))
    setPath(undefined)
    setResult(undefined)
    if (!review) setBefore(undefined)
    setView('explain')
  }
  const clearEditor = () => {
    if (writing) return
    setOrigin(undefined)
    setEditor(null)
    setDirty(false)
    setPending(null)
  }
  const changeNamespace = (ns: string) => {
    if (namespace || ns === selected || writing) return
    if (editor && dirty) {
      setPendingScope(ns)
      return
    }
    clearEditor()
    resetScope(ns)
  }
  const resetScope = (ns: string) => {
    setSelected(ns)
    setFilter('all')
    setPath(undefined)
    setBefore(undefined)
    setResult(undefined)
    setDiagnosis((prev) => ({ id: prev.id + 1 }))
    setInspect(null)
    setPendingScope(null)
  }
  const showPolicies = (ns: string) => {
    changeNamespace(ns)
    visit('policies')
  }
  const open = (launch: EditorLaunch) => {
    setOrigin(view === 'explain' && path ? { path, result } : undefined)
    setPending(null)
    setDirty(false)
    newEditorId((id) => id + 1)
    setEditor(launch)
    setView('editor')
  }
  const begin = (launch: EditorLaunch) => {
    if (readOnly || writing) return
    setInspect(null)
    if (editor && dirty) {
      setPending(launch)
      return
    }
    open(launch)
  }
  const create = () => {
    if (!selected) {
      setChoice('')
      setChoosing(true)
    } else begin({ mode: 'create', namespace: selected })
  }
  const valid = (name: string) => Boolean(name && name.length <= 63 && !name.includes('.') && dnsName(name))
  const handleWriting = (next: boolean) => {
    setWriting(next)
    if (next) {
      setInspect(null)
      return
    }
    setBefore(undefined)
    // A timeout can still mean the server applied a change. Never reuse an
    // old verdict or automatically retry a write when returning to the path.
    setResult(undefined)
    setDiagnosis((prev) => ({ id: prev.id + 1, seed: path }))
    void queries.invalidateQueries({
      predicate: (q) =>
        q.queryKey[0] === 'netmgmt' && q.queryKey[2] === cluster && !['editor-detail', 'explain'].includes(String(q.queryKey[1])),
    })
    void queries.invalidateQueries({ queryKey: ['cluster-resources', cluster, 'network'] })
  }

  const inHome = view !== 'editor' && view !== 'explain'
  const showList = home !== 'analysis'
  const scopePicker = namespace ? (
    <StatusBadge>
      {msg('命名空间')} {namespace} {msg('· 只读')}
    </StatusBadge>
  ) : namespaces.isError && !options.length ? (
    <Input.Search
      key={selected}
      aria-label={msg('命名空间')}
      defaultValue={selected}
      className="w-56 max-w-full"
      placeholder={msg('输入命名空间')}
      enterButton={msg('查询')}
      onSearch={(v) => {
        if (!v.trim() || valid(v.trim())) changeNamespace(v.trim())
      }}
    />
  ) : (
    <Select
      aria-label={msg('命名空间')}
      className="w-52 max-w-full"
      showSearch
      value={selected || '__all__'}
      options={[{ value: '__all__', label: msg('全部命名空间') }, ...options]}
      loading={namespaces.isLoading}
      onChange={(value) => changeNamespace(value === '__all__' ? '' : value)}
    />
  )
  return (
    <section
      className={`grid min-w-0 grid-cols-1 gap-3 [overflow-wrap:anywhere] [&_.ant-tag]:max-w-full [&_.ant-tag]:!whitespace-normal ${embedded ? 'p-3' : ''}`}
      data-testid="netmgmt-console"
    >
      <header className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {inHome ? (
            <>
              <Network size={18} />
              <strong className="text-lg">{msg('网络策略')}</strong>
              {scopePicker}
              {readOnly && !namespace ? <StatusBadge>{msg('只读')}</StatusBadge> : null}
            </>
          ) : (
            <>
              <Button type="text" icon={<ArrowLeft size={15} />} disabled={writing} onClick={() => setView(home)}>
                {msg('返回网络策略')}
              </Button>
              {view === 'explain' ? (
                <>
                  <strong>{msg('检查连接')}</strong>
                  <StatusBadge>{selected || cluster}</StatusBadge>
                </>
              ) : null}
            </>
          )}
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {canManage ? (
            <Button onClick={() => handoff()}>
              {msg('到集群编排策略')} <ArrowRight size={14} />
            </Button>
          ) : null}
          {inHome ? (
            <>
              <Button icon={<ArrowLeftRight size={15} />} onClick={() => setView('explain')}>
                {msg('检查连接')}
              </Button>
              {!readOnly ? (
                <Button icon={<Plus size={15} />} type="primary" onClick={create}>
                  {msg('新建策略')}
                </Button>
              ) : null}
            </>
          ) : (
            <Button icon={<Activity size={14} />} type="text" onClick={() => setEnvironment(true)}>
              {msg('环境与覆盖')}
            </Button>
          )}
        </div>
      </header>
      {inHome && readOnly ? (
        <span className="text-xs text-ink-sub">{msg('当前工作空间只读。策略变更需由有权限的管理员在集群范围预览后提交。')}</span>
      ) : null}
      {inHome && namespaces.error ? (
        <Alert
          type="warning"
          title={msg('无法刷新命名空间')}
          description={classifyFailure(namespaces.error).message}
          showIcon
          action={
            <Button size="small" onClick={() => void namespaces.refetch()}>
              {msg('重试')}
            </Button>
          }
        />
      ) : null}
      {editor && view !== 'editor' ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2 rounded-md bg-lane px-3 py-2">
          <span className="mr-auto text-sm">
            {dirty ? msg('未完成的草稿') : msg('最近的编排')} · {editor.namespace} / {editor.name || msg('新建策略')}
          </span>
          <Button size="small" type="link" onClick={() => setView('editor')}>
            {dirty ? msg('继续编辑') : msg('返回编排')}
          </Button>
          <Popconfirm
            disabled={writing}
            title={dirty ? msg('放弃当前草稿和预览？') : msg('关闭当前编排？')}
            okText={msg('确认关闭')}
            cancelText={msg('取消')}
            onConfirm={clearEditor}
          >
            <Button size="small" type="text" disabled={writing}>
              {dirty ? msg('放弃草稿') : msg('关闭编排')}
            </Button>
          </Popconfirm>
        </div>
      ) : null}
      <div hidden={!inHome}>
        <div className="grid min-w-0 grid-cols-1 gap-3">
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-1 border-b border-line-soft">
            <Tabs
              tabBarGutter={14}
              size="small"
              className="min-w-0 [&_.ant-tabs-nav]:!mb-0"
              activeKey={home}
              onChange={(key) => visit(key as Home)}
              items={tabs}
            />
            <Button type="text" size="small" icon={<Activity size={14} />} onClick={() => setEnvironment(true)}>
              {msg('环境与覆盖')}
            </Button>
          </div>
          {showList ? (
            <PoliciesView
              key={selected}
              {...shared}
              tab={home}
              onInspect={setInspect}
              onOpenEditor={readOnly ? undefined : begin}
              onDiagnose={diagnose}
              onExposure={() => exposure.onFilter('all')}
            />
          ) : null}
          {view === 'analysis' ? (
            <>
              <Segmented
                className="justify-self-start"
                options={[
                  { label: msg('连通拓扑'), value: 'graph' },
                  { label: msg('暴露面'), value: 'exposure' },
                ]}
                value={analysis}
                onChange={setAnalysis}
              />
              {analysis === 'graph' ? (
                <>
                  <NetworkOverview {...exposure} />
                  <GraphView {...shared} onDiagnose={diagnose} onPolicies={showPolicies} />
                </>
              ) : (
                <ExposureView {...exposure} filter={filter} onDiagnose={diagnose} onPolicies={showPolicies} />
              )}
            </>
          ) : null}
          <footer className="flex flex-wrap items-center justify-end gap-2 text-xs text-ink-sub">
            <span className="mr-auto break-all">
              {msg('集群 ·')} {cluster}
            </span>
            {embedded && !editor ? (
              <Button
                type="link"
                size="small"
                onClick={() => {
                  params.delete('policyNamespace')
                  params.delete('policy')
                  void ctx.router.navigate(target + '/network' + (params.size ? '?' + params : ''))
                }}
              >
                {msg('基础策略清单')}
              </Button>
            ) : null}
            <Button size="small" type="text" icon={<BookOpen size={13} />} onClick={() => setHelp(true)}>
              {msg('功能索引')}
            </Button>
          </footer>
        </div>
      </div>
      {view === 'explain' || path || diagnosis.seed ? (
        <div hidden={view !== 'explain'}>
          {before ? (
            <div className="mb-3">
              <Alert
                type="info"
                showIcon
                title={msg('提交前的诊断 ·') + ' ' + verdictLabels[before.verdict]}
                description={
                  formatWorkload(before.from) +
                  ' → ' +
                  formatWorkload(before.to) +
                  ' · ' +
                  before.protocol +
                  ' ' +
                  before.port +
                  msg('。再次诊断可核对当前配置。')
                }
              />
            </div>
          ) : null}
          <ExplainView
            key={diagnosis.id}
            {...shared}
            seed={diagnosis.seed}
            onInspect={setInspect}
            onResult={setResult}
            onSubmitted={(next) => {
              setPath(next)
              setResult(undefined)
            }}
            onChangePath={() => {
              setResult(undefined)
              setPath(undefined)
              setBefore(undefined)
            }}
            onAllow={
              readOnly
                ? undefined
                : (seed, direction) =>
                    begin({ mode: 'create', namespace: (direction === 'ingress' ? seed.to : seed.from).namespace, seed, direction })
            }
          />
        </div>
      ) : null}
      {editor && !readOnly ? (
        <div hidden={view !== 'editor'}>
          <EditorView
            key={editorId}
            active={view === 'editor'}
            api={api}
            cluster={cluster}
            readOnly={readOnly}
            launch={editor}
            onInspect={setInspect}
            onDirtyChange={setDirty}
            onBack={() => {
              clearEditor()
              visit('policies')
            }}
            onWriting={handleWriting}
            onReviewPath={
              origin
                ? () => {
                    setBefore(origin.result)
                    diagnose(origin.path, true)
                  }
                : undefined
            }
            onReviewSeed={(seed) => diagnose(seed)}
          />
        </div>
      ) : null}
      {inspect && !writing ? (
        <PolicyDialog
          api={api}
          cluster={cluster}
          key={inspect.namespace + '/' + inspect.name}
          policy={inspect}
          onClose={() => setInspect(null)}
          onInspect={setInspect}
          onDiagnose={diagnose}
          onEdit={
            canManage ? () => handoff(inspect) : readOnly || view === 'editor' ? undefined : () => begin({ mode: 'update', ...inspect })
          }
          editLabel={canManage ? msg('到集群查看并编排') : undefined}
          onDelete={readOnly || view === 'editor' ? undefined : () => begin({ mode: 'delete', ...inspect })}
        />
      ) : null}
      <Modal
        title={msg('在哪个命名空间创建策略？')}
        open={choosing}
        onCancel={() => setChoosing(false)}
        okText={msg('开始编排')}
        cancelText={msg('取消')}
        okButtonProps={{ disabled: !valid(choice) }}
        onOk={() => {
          setChoosing(false)
          begin({ mode: 'create', namespace: choice })
        }}
      >
        {namespaces.error ? (
          <Input aria-label={msg('创建策略的命名空间')} value={choice} onChange={(e) => setChoice(e.target.value.trim())} />
        ) : (
          <Select
            className="w-full"
            aria-label={msg('创建策略的命名空间')}
            placeholder={msg('选择命名空间')}
            showSearch
            value={choice || undefined}
            options={options}
            loading={namespaces.isLoading}
            onChange={setChoice}
          />
        )}
      </Modal>
      <Modal
        open={Boolean(pending) || pendingScope !== null}
        title={msg('替换当前编排？')}
        okText={msg('放弃并切换')}
        okButtonProps={{ danger: true }}
        cancelText={msg('保留编排')}
        onCancel={() => {
          setPending(null)
          setPendingScope(null)
        }}
        onOk={() => {
          clearEditor()
          if (pending) open(pending)
          if (pendingScope !== null) resetScope(pendingScope)
        }}
      >
        {msg('切换将清除 {{0}} 中未提交的草稿和预览。', editor?.namespace ?? '')}
      </Modal>
      <Drawer
        open={environment}
        title={msg('环境与覆盖 ·') + ' ' + cluster}
        size="min(860px, 96vw)"
        destroyOnHidden
        onClose={() => setEnvironment(false)}
      >
        <CalicoView api={api} cluster={cluster} />
      </Drawer>
      <Modal open={help} onCancel={() => setHelp(false)} title={msg('功能索引')} width={760} footer={null}>
        {index.map(([task, where, features]) => (
          <div className="grid gap-1 border-t border-line-soft py-2" key={task}>
            <strong>
              {msg(task)} · {msg(where)}
            </strong>
            <span className="text-sm text-ink-weak">{msg(features)}</span>
          </div>
        ))}
      </Modal>
    </section>
  )
}
