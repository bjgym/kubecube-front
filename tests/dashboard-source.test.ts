import { describe, expect, it } from 'vitest'
import {
  dashboardResourceName,
  dashboardSpec,
  fallbackNotice,
  hasRenderablePanels,
  panelQueries,
  panelSpan,
  unresolvedVariables,
} from '@/domain/dashboard/source'
import { parseRows } from '@/domain/dashboard/parser'
import type { DashboardSpec, DynamicRow } from '@/domain/dashboard/parser'

describe('dashboard resource name', () => {
  it('names one resource per context', () => {
    expect(dashboardResourceName({ contextKind: 'namespace' })).toBe('cube-resource-namespace')
    expect(dashboardResourceName({ contextKind: 'workload', workload: 'deployments' })).toBe('cube-workload-resource')
    expect(dashboardResourceName({ contextKind: 'workload', workload: 'pods' })).toBe('cube-pod-resource')
    expect(dashboardResourceName({ contextKind: 'workload', workload: 'persistentvolumeclaims' })).toBe('cube-resource-persistent-volumes')
    expect(dashboardResourceName({ contextKind: 'node' })).toBe('cube-resource-node')
    expect(dashboardResourceName({ contextKind: 'cluster' })).toBe('cube-resource-cluster')
  })

  it('uses the component name, with the console default when none is given', () => {
    expect(dashboardResourceName({ contextKind: 'component', component: 'cube-monitor' })).toBe('cube-monitor')
    expect(dashboardResourceName({ contextKind: 'component' })).toBe('cube-component-resource')
    expect(dashboardResourceName({ contextKind: 'component', component: '  ' })).toBe('cube-component-resource')
  })
})

describe('dashboard definition', () => {
  it('reads a wrapped or a bare spec', () => {
    expect(dashboardSpec({ spec: { rows: [{ panels: [] }] } })).not.toBeNull()
    expect(dashboardSpec({ rows: [{ panels: [] }] })).not.toBeNull()
  })

  it('returns nothing for a response that is not a dashboard', () => {
    expect(dashboardSpec(undefined)).toBeNull()
    expect(dashboardSpec(null)).toBeNull()
    expect(dashboardSpec({})).toBeNull()
  })

  it('knows whether anything can be drawn', () => {
    expect(hasRenderablePanels(parseRows({ rows: [{ panels: [] }] }))).toBe(false)
    expect(hasRenderablePanels(parseRows({ rows: [] }))).toBe(false)
    const rows = parseRows({ rows: [{ panels: [{ graph: { title: 'g', targets: [{ prometheus: { query: 'up' } }] } }] }] })
    expect(hasRenderablePanels(rows)).toBe(true)
  })
})

describe('fallback notice', () => {
  it('says what happened and that built-in metrics are showing', () => {
    expect(fallbackNotice('missing')).toContain('没有对应的 Dashboard 定义')
    expect(fallbackNotice('empty')).toContain('没有可用的面板')
    expect(fallbackNotice('failed', 'timeout')).toContain('timeout')
    for (const reason of ['missing', 'empty', 'failed'] as const) expect(fallbackNotice(reason)).toContain('内置指标视图')
  })
})

describe('panel queries', () => {
  const rows: DynamicRow[] = parseRows({
    rows: [
      {
        name: '用量',
        panels: [
          { graph: { title: 'CPU', targets: [{ prometheus: { query: 'rate(cpu{$namespace}[5m])', legend: 'cpu' } }] } },
          { singleStat: { title: 'Pod 数', targets: [{ prometheus: { query: 'count(pods{$namespace})', instant: true } }] } },
        ],
      },
    ],
  })

  it('lists every target of every panel with the variable substituted', () => {
    const queries = panelQueries(rows, { namespace: 'online-shop' })
    expect(queries).toHaveLength(2)
    expect(queries[0]!.query).toBe('rate(cpu{online-shop}[5m])')
    expect(queries[0]!.instant).toBe(false)
    expect(queries[1]!.instant).toBe(true)
  })

  it('leaves an unresolved variable visible rather than matching everything', () => {
    expect(panelQueries(rows)[0]!.query).toContain('$namespace')
  })

  it('doubles the CR span onto the console grid and clamps it', () => {
    const graph = rows[0]!.panels[0]!
    expect(panelSpan(graph)).toBe(12)
    expect(panelSpan({ ...graph, span: 1 })).toBe(2)
    expect(panelSpan({ ...graph, span: 20 })).toBe(24)
  })
})

describe('variables', () => {
  it('names the variables still to resolve', () => {
    expect(unresolvedVariables(['a', 'b'], { a: 'x' })).toEqual(['b'])
    expect(unresolvedVariables(['a'], { a: 'x' })).toEqual([])
  })
})

describe('spec typing', () => {
  it('accepts a spec with rows and rejects one without', () => {
    const spec: DashboardSpec = { title: 'x', rows: [] }
    expect(dashboardSpec({ spec })?.title).toBe('x')
    expect(dashboardSpec({ spec: { title: 'x' } })).toBeNull()
  })
})
