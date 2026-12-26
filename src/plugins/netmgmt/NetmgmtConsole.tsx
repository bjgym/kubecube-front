import type { Context } from '@deepseek-ai/cordis'
import { useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Modal, Segmented, Select } from 'antd'
import { ArrowLeft, ArrowRight, Network } from 'lucide-react'
import { useMemo, useState } from 'react'
import { StatusBadge } from '@/shell/components/feedback'
import { useCompactLayout } from '@/shell/use-media-query'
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

type ConsoleView = 'graph' | 'exposure' | 'explain' | 'policies' | 'editor' | 'calico'
const views: { value: ConsoleView; label: string }[] = [
  { value: 'graph', label: '拓扑连通图' },
  { value: 'policies', label: '网络策略列表' },
  { value: 'exposure', label: '暴露面分析' },
  { value: 'explain', label: '连通性诊断' },
  { value: 'editor', label: '编排与预览' },
  { value: 'calico', label: '环境检测' },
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

const verdictLabels = { allowed: '允许', denied: '拒绝', unknown: '未知' }

function NetworkSession({ ctx, cluster, namespace, embedded }: ConsoleProps) {
  const compact = useCompactLayout(700)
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
  const [view, setView] = useState<ConsoleView>(startInSpace ? 'policies' : 'graph')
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
  const tabs = views.filter((tab) => tab.value !== 'editor' || editor)
  const shared = { api, cluster, namespace, selectedNamespace: selected }
  const exposure = {
    api,
    cluster,
    namespace: selected || undefined,
    onFilter: (next: ExposureFilter) => {
      setFilter(next)
      setView('exposure')
    },
  }
  const diagnose = (seed: DiagnosisSeed, review = false) => {
    setInspect(null)
    setDiagnosis((prev) => ({ seed, id: prev.id + 1 }))
    if (!review) {
      setBefore(undefined)
      setResult(undefined)
      setPath(undefined)
    }
    setView('explain')
  }
  const changeNamespace = (ns: string) => {
    if (namespace || ns === selected) return
    setSelected(ns)
    setFilter('all')
    setPath(undefined)
    setBefore(undefined)
    setResult(undefined)
    setDiagnosis((prev) => ({ id: prev.id + 1 }))
  }
  const showPolicies = (ns: string) => {
    changeNamespace(ns)
    setView('policies')
  }
  const begin = (launch: EditorLaunch) => {
    if (readOnly || writing) return
    setInspect(null)
    if (editor && (editor.mode !== launch.mode || editor.namespace !== launch.namespace || editor.name !== launch.name)) {
      setPending(launch)
      return
    }
    setEditor(launch)
    setView('editor')
  }
  const handleWriting = (next: boolean) => {
    setWriting(next)
    if (next) {
      if (result) setBefore(result)
      return
    }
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

  return (
    <section
      className={`grid min-w-0 grid-cols-1 gap-3 [overflow-wrap:anywhere] [&_.ant-tag]:max-w-full [&_.ant-tag]:!whitespace-normal ${embedded ? 'p-3' : ''}`}
      data-testid="netmgmt-console"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Network size={17} />
        <strong className="text-lg">{view === 'graph' ? '网络概览' : views.find((t) => t.value === view)?.label}</strong>
        <StatusBadge tone="info">集群 {cluster}</StatusBadge>
        {readOnly ? <StatusBadge>{selected ? '命名空间 ' + selected : '全部命名空间'} · 只读</StatusBadge> : null}
        {embedded && !editor ? (
          <Button
            className="ml-auto"
            type="link"
            size="small"
            onClick={() => {
              params.delete('policyNamespace')
              params.delete('policy')
              void ctx.router.navigate(target + '/network' + (params.size ? '?' + params : ''))
            }}
          >
            基础策略清单
          </Button>
        ) : null}
        {readOnly && ctx.policy.canAccessPath(clusterView) ? (
          <Button
            className="ml-auto"
            size="small"
            onClick={() => {
              params.delete('policy')
              if (selected) params.set('policyNamespace', selected)
              else params.delete('policyNamespace')
              void ctx.router.navigate(clusterView + '?' + params.toString())
            }}
          >
            到集群编排策略 <ArrowRight size={14} />
          </Button>
        ) : null}
      </div>
      {compact ? (
        <Select<ConsoleView> aria-label="网络管理视图" options={tabs} value={view} onChange={setView} disabled={writing} />
      ) : (
        <Segmented<ConsoleView> className="max-w-full" value={view} options={tabs} onChange={setView} disabled={writing} />
      )}
      {view === 'graph' ? (
        <>
          <NetworkOverview {...exposure} />
          <GraphView {...shared} onNamespaceChange={changeNamespace} onDiagnose={diagnose} onPolicies={showPolicies} />
        </>
      ) : null}
      {view === 'exposure' ? <ExposureView {...exposure} filter={filter} onDiagnose={diagnose} onPolicies={showPolicies} /> : null}
      {view === 'policies' ? (
        <>
          {readOnly ? (
            <span className="text-sm text-ink-weak">当前工作空间可查看规则及匹配对象。变更需由有权限的管理员在集群范围预览后提交。</span>
          ) : !selected ? (
            <span className="text-sm text-ink-weak">选择具体命名空间后可新建策略。所有变更均需先预览集群影响。</span>
          ) : null}
          <PoliciesView
            {...shared}
            readOnly={readOnly}
            onInspect={setInspect}
            onNamespaceChange={changeNamespace}
            onOpenEditor={readOnly ? undefined : begin}
          />
        </>
      ) : null}
      {view === 'calico' ? <CalicoView api={api} cluster={cluster} /> : null}
      {view === 'explain' || path || diagnosis.seed ? (
        <div hidden={view !== 'explain'}>
          {before ? (
            <div className="mb-3">
              <Alert
                type="info"
                showIcon
                title={'提交前的诊断 · ' + verdictLabels[before.verdict]}
                description={
                  formatWorkload(before.from) +
                  ' → ' +
                  formatWorkload(before.to) +
                  ' · ' +
                  before.protocol +
                  ' ' +
                  before.port +
                  '。再次诊断可核对当前配置。'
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
          />
        </div>
      ) : null}
      {editor && !readOnly ? (
        <div hidden={view !== 'editor'}>
          <EditorView
            active={view === 'editor'}
            api={api}
            cluster={cluster}
            readOnly={readOnly}
            launch={editor}
            onInspect={setInspect}
            onBack={() => {
              setEditor(null)
              setView('policies')
            }}
            onWriting={handleWriting}
            onReviewPath={path ? () => diagnose(path, true) : undefined}
          />
        </div>
      ) : null}
      {inspect ? (
        <PolicyDialog
          api={api}
          cluster={cluster}
          key={inspect.namespace + '/' + inspect.name}
          policy={inspect}
          onClose={() => setInspect(null)}
          onInspect={setInspect}
          onDiagnose={diagnose}
          onEdit={readOnly || view === 'editor' ? undefined : () => begin({ mode: 'update', ...inspect })}
        />
      ) : null}
      <Modal
        open={!!pending}
        title="替换当前编排？"
        okText="放弃并切换"
        okButtonProps={{ danger: true }}
        cancelText="保留编排"
        onCancel={() => setPending(null)}
        onOk={() => {
          setEditor(pending)
          setPending(null)
          setView('editor')
        }}
      >
        切换到 {pending?.namespace}/{pending?.name || '新策略'} 会清除 {editor?.namespace}/{editor?.name || '新策略'} 的草稿和预览。
      </Modal>
      {editor && view !== 'editor' ? (
        <div>
          <Button icon={<ArrowLeft size={14} />} onClick={() => setView('editor')}>
            返回编排 · {editor.namespace}/{editor.name || '新策略'}
          </Button>
        </div>
      ) : null}
    </section>
  )
}
