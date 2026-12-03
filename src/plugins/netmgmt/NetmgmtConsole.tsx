import type { Context } from '@deepseek-ai/cordis'
import { Button, Segmented, Space, Tag, Typography } from 'antd'
import { Network, RefreshCw } from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'
import { createApi, type ApiClient } from './domain/api'
import { normalizeCoverage } from './domain/normalize'
import type { Coverage } from './domain/types'
import { CalicoView } from './CalicoView'
import { EditorView, type EditorLaunch } from './EditorView'
import { ExplainView } from './ExplainView'
import { ExposureView } from './ExposureView'
import { GraphView } from './GraphView'
import { PoliciesView } from './PoliciesView'
import { CoverageBanner } from './components/CoverageBanner'

type ConsoleView = 'graph' | 'exposure' | 'explain' | 'policies' | 'editor' | 'calico'

const baseViews: Array<{ value: ConsoleView; label: string }> = [
  { value: 'graph', label: '拓扑连通图' },
  { value: 'exposure', label: '暴露面分析' },
  { value: 'explain', label: '连通性解释' },
  { value: 'policies', label: '网络策略列表' },
  { value: 'editor', label: '策略编排与影响预览' },
  { value: 'calico', label: 'CNI / Calico 检测' },
]

export function NetmgmtConsole({ ctx, cluster, namespace }: { ctx?: Context; cluster: string; namespace?: string }) {
  const readOnly = Boolean(namespace?.trim())
  const context = useMemo(() => ({ cluster, namespace: namespace?.trim() || undefined, apiBase: '/api/v1/netmgmt' }), [cluster, namespace])
  const api = useMemo<ApiClient>(
    () =>
      createApi(context, {
        onUnauthorized: () => ctx?.auth.handleUnauthorized(),
      }),
    [context, ctx],
  )
  const [view, setView] = useState<ConsoleView>('graph')
  const [launch, setLaunch] = useState<EditorLaunch | null>(null)
  const [coverageState, setCoverageState] = useState<{ key: string; coverage: Coverage } | null>(null)
  const [refreshToken, setRefreshToken] = useState(0)
  const coverageKey = `${cluster}|${namespace ?? ''}|${view}`
  const scopeKey = `${cluster}|${namespace ?? ''}`
  const coverage = coverageState?.key === coverageKey ? coverageState.coverage : undefined
  const awaitingCoverage = useMemo(() => normalizeCoverage({ scope: readOnly ? 'namespace' : 'cluster' }), [readOnly])

  const views = readOnly ? baseViews.filter((item) => item.value !== 'editor') : baseViews
  const reportCoverage = useCallback((next: Coverage) => setCoverageState({ key: coverageKey, coverage: next }), [coverageKey])
  const openEditor = useCallback((next: EditorLaunch) => {
    setLaunch(next)
    setView('editor')
  }, [])

  return (
    <section className="grid gap-3" data-testid="netmgmt-console">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Space size={[8, 6]} wrap>
            <Typography.Title level={4} className="!mb-0">
              <Network size={18} /> 网络管理
            </Typography.Title>
            <Tag color="blue">集群 {cluster}</Tag>
            {readOnly ? <Tag color="orange">命名空间 {namespace} · 只读</Tag> : <Tag color="green">集群作用域</Tag>}
          </Space>
          <Typography.Text type="secondary" className="mt-1 block">
            网络策略只读分析与变更预览；派生结果不代表真实流量。
          </Typography.Text>
        </div>
        <Button
          size="small"
          icon={<RefreshCw size={14} />}
          onClick={() => {
            setCoverageState(null)
            setRefreshToken((value) => value + 1)
          }}
        >
          刷新
        </Button>
      </div>

      <CoverageBanner
        coverage={coverage ?? awaitingCoverage}
        title={coverage ? undefined : '当前视图尚未形成覆盖检查结果；请在选择分析视图后查看服务端覆盖事实。'}
      />

      <Segmented
        value={view}
        options={views.map((item) => ({ label: item.label, value: item.value }))}
        onChange={(value) => {
          setView(value as ConsoleView)
        }}
      />

      {view === 'graph' ? (
        <GraphView
          key={`graph-${scopeKey}-${refreshToken}`}
          api={api}
          cluster={cluster}
          namespace={namespace}
          readOnly={readOnly}
          onCoverage={reportCoverage}
        />
      ) : null}
      {view === 'exposure' ? (
        <ExposureView
          key={`exposure-${scopeKey}-${refreshToken}`}
          api={api}
          cluster={cluster}
          namespace={namespace}
          readOnly={readOnly}
          onCoverage={reportCoverage}
        />
      ) : null}
      {view === 'explain' ? (
        <ExplainView
          key={`explain-${scopeKey}-${refreshToken}`}
          api={api}
          cluster={cluster}
          namespace={namespace}
          onCoverage={reportCoverage}
        />
      ) : null}
      {view === 'policies' ? (
        <PoliciesView
          key={`policies-${scopeKey}-${refreshToken}`}
          api={api}
          cluster={cluster}
          namespace={namespace}
          readOnly={readOnly}
          onOpenEditor={openEditor}
        />
      ) : null}
      {view === 'editor' && !readOnly ? (
        <EditorView
          key={`editor-${scopeKey}-${launch?.mode ?? ''}-${launch?.name ?? ''}-${refreshToken}`}
          api={api}
          cluster={cluster}
          launch={launch}
          readOnly={readOnly}
          onCoverage={reportCoverage}
          onBack={() => {
            setLaunch(null)
            setView('policies')
          }}
        />
      ) : null}
      {view === 'calico' ? (
        <CalicoView key={`calico-${scopeKey}-${refreshToken}`} api={api} cluster={cluster} onCoverage={reportCoverage} />
      ) : null}
    </section>
  )
}
