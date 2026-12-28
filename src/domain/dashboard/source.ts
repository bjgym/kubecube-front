import { msg } from '@/shell/i18n/messages'
import type { DashboardSpec, DynamicPanel, DynamicRow } from './parser'

/**
 * Where a dashboard's panels come from, and what each panel asks Prometheus.
 *
 * The Vue console read the panel definition from a Dashboard custom resource:
 * `cube-resource-namespace` for a space, `cube-workload-resource` for a workload,
 * `cube-pod-resource` for a Pod, `cube-resource-node` for a node,
 * `cube-resource-cluster` for a cluster, and any named Dashboard for a platform
 * component. A Dashboard that carried no renderable row fell back to the
 * built-in metric view with a notice, rather than showing an empty page.
 *
 * The React page queries only its built-in PromQL: the definition parser, the
 * variable resolver, the table mapping and the drill-down links all exist and are
 * tested, and `monitorApi.dashboard` has no caller. This module states which
 * resource a context reads and which queries its panels issue, so the page can
 * wire it without repeating the rules.
 */

/** The monitoring-context kind a page is showing. */
export type DashboardContextKind = 'namespace' | 'workload' | 'pod' | 'node' | 'cluster' | 'component'

/** The Dashboard custom resource naming each built-in context. */
export const CONTEXT_DASHBOARDS: Record<Exclude<DashboardContextKind, 'component'> | 'pvc', string> = {
  namespace: 'cube-resource-namespace',
  workload: 'cube-workload-resource',
  pod: 'cube-pod-resource',
  node: 'cube-resource-node',
  cluster: 'cube-resource-cluster',
  pvc: 'cube-resource-persistent-volumes',
}

export interface DashboardSourceInput {
  contextKind: DashboardContextKind
  /** The workload kind (`pods`, `deployments`, …) when a workload is monitored. */
  workload?: string
  /** A named Dashboard, for a platform component. */
  component?: string
}

/**
 * The Dashboard resource name to read.
 *
 * `pods` is checked before the generic workload name because a Pod's dashboard
 * is its own object rather than the workload template's.
 */
export function dashboardResourceName(input: DashboardSourceInput): string {
  if (input.contextKind === 'component') return input.component?.trim() || 'cube-component-resource'
  if (input.contextKind === 'node') return CONTEXT_DASHBOARDS.node
  if (input.contextKind === 'cluster') return CONTEXT_DASHBOARDS.cluster
  // The Vue chain checked the workload kind before the generic workload name:
  // `workload === 'pods'` is a Pod dashboard, and every other kind is the
  // workload template's. Checking `contextKind === 'pod'` first here read the
  // Pod resource for a `pods` workload but missed it for any other spelling.
  if (input.workload === 'pods' || input.contextKind === 'pod') return CONTEXT_DASHBOARDS.pod
  if (input.workload === 'persistentvolumeclaims') return CONTEXT_DASHBOARDS.pvc
  if (input.workload) return CONTEXT_DASHBOARDS.workload
  return CONTEXT_DASHBOARDS.namespace
}

/** The `spec` of a Dashboard response, whether it was wrapped or bare. */
export function dashboardSpec(response: unknown): DashboardSpec | null {
  const root = response as Record<string, any> | undefined
  if (!root || typeof root !== 'object') return null
  const spec = root.spec && typeof root.spec === 'object' ? root.spec : root
  return Array.isArray((spec as DashboardSpec).rows) || (spec as DashboardSpec).rows ? (spec as DashboardSpec) : null
}

/** Whether the definition carries anything this console can draw. */
export function hasRenderablePanels(rows: DynamicRow[]): boolean {
  return rows.some((row) => row.panels.length > 0)
}

/**
 * The notice a page shows when the definition is unusable.
 *
 * It is not an error: the built-in metric view still renders, and a page that
 * silently showed built-in metrics while the operator expected the platform's
 * panels would look like a missing feature rather than a fallback.
 */
export function fallbackNotice(reason: 'missing' | 'empty' | 'failed', detail = ''): string {
  const base =
    reason === 'missing'
      ? msg('当前对象没有对应的 Dashboard 定义')
      : reason === 'empty'
        ? msg('Dashboard 定义没有可用的面板')
        : msg('Dashboard 定义加载失败{{0}}', detail ? `：${detail}` : '')
  return msg('{{0}}，已降级为内置指标视图；点击刷新可重试。', base)
}

export interface PanelQuery {
  panelId: string
  title: string
  targetIndex: number
  query: string
  instant: boolean
}

/**
 * Every query the visible panels issue.
 *
 * The panel list is what `loadDynamicMonitoring` walked: each target of each
 * panel of each visible row, with the dashboard's variables already substituted
 * into the query text.
 */
export function panelQueries(rows: DynamicRow[], variables: Record<string, string> = {}): PanelQuery[] {
  const substituted = (template: string) =>
    // A variable the console could not resolve stays visible as `$name` in the
    // query rather than becoming an empty label, which Prometheus would read as
    // "match everything".
    template.replace(/\$([A-Za-z_][A-Za-z0-9_]*)/g, (match, name: string) => {
      const value = variables[name]
      return value === undefined ? match : value
    })
  return rows.flatMap((row) =>
    row.panels.flatMap((panel) =>
      panel.targets.map((target, targetIndex) => ({
        panelId: panel.id,
        title: panel.title,
        targetIndex,
        query: substituted(target.query),
        instant: target.instant,
      })),
    ),
  )
}

/** How many columns a panel spans, as the 24-column grid the console uses. */
export function panelSpan(panel: DynamicPanel): number {
  // The CR stores a span on a 12-column grid; the page lays out on 24.
  return Math.max(2, Math.min(24, Math.round(panel.span * 2)))
}

/** The variables still unresolved after loading, which the page has to ask for. */
export function unresolvedVariables(names: string[], values: Record<string, string>): string[] {
  return names.filter((name) => !values[name])
}
