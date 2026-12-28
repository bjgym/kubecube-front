import { msg } from '@/shell/i18n/messages'
import type { LogHit } from './log-hit'

/**
 * The log search's modes, saved queries and export.
 *
 * The Vue page had three modes -- search, live stream and trace -- plus a level
 * filter, a log-config task filter, a favourites list kept in localStorage, a
 * CSV export and an auto-refresh toggle that paused itself when the tab was
 * hidden. The React page kept keyword, pod, container, path and time range, and
 * lost the rest.
 */

export type LogMode = 'normal' | 'stream' | 'trace'

export const LOG_MODES: Array<{ value: LogMode; label: string }> = [
  {
    value: 'normal',
    get label() {
      return msg('搜索模式')
    },
  },
  {
    value: 'stream',
    get label() {
      return msg('实时流模式')
    },
  },
  {
    value: 'trace',
    get label() {
      return msg('全链路检索')
    },
  },
]

/** The levels the filter offers. */
export const LOG_LEVELS = ['ERROR', 'WARN', 'INFO', 'DEBUG', 'TRACE'] as const

/** What each mode means for the request, in the terms the service reads. */
export function modeRequest(mode: LogMode): { sort: 'asc' | 'desc'; size: number; from: number; instant: boolean } {
  if (mode === 'stream') return { sort: 'asc', size: 200, from: 0, instant: true }
  return { sort: 'desc', size: 20, from: 0, instant: false }
}

/**
 * The keyword a mode sends.
 *
 * A trace search matches an exact id, so an unquoted term would be read as a
 * full-text query and match fragments of other ids. The Vue view quoted it.
 */
export function searchText(mode: LogMode, keyword: string): string {
  const trimmed = keyword.trim()
  if (mode !== 'trace') return trimmed
  if (!trimmed) return ''
  return /^".*"$/.test(trimmed) ? trimmed : `"${trimmed}"`
}

/** Whether a mode can query at all, and what to tell the operator when it cannot. */
export function modePrompt(mode: LogMode, keyword: string): string | null {
  if (mode === 'trace' && !keyword.trim()) return msg('输入 Trace ID 后开始全链路检索')
  return null
}

export interface SavedLogQuery {
  name: string
  keyword: string
  level: string
  pod: string
  task: string
  rangeMs: number
  container?: string
  path?: string
  mode?: LogMode
  from?: number
  to?: number
  scope?: string
  autoRefresh?: boolean
  refreshMs?: number
}

export const SAVED_QUERY_KEY = 'kubecube-log-queries'

/** Reads the favourites list, dropping anything that is not a usable entry. */
export function readSavedQueries(raw: string | null, fallbackRangeMs: number): SavedLogQuery[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === 'object')
      .filter((entry) => typeof entry.name === 'string' && entry.name.trim())
      .map((entry) => ({
        name: String(entry.name).trim(),
        keyword: typeof entry.keyword === 'string' ? entry.keyword : '',
        level: typeof entry.level === 'string' ? entry.level : '',
        pod: typeof entry.pod === 'string' ? entry.pod : '',
        task: typeof entry.task === 'string' ? entry.task : 'all',
        rangeMs: Number.isFinite(Number(entry.rangeMs)) && Number(entry.rangeMs) > 0 ? Number(entry.rangeMs) : fallbackRangeMs,
        ...(typeof entry.container === 'string' ? { container: entry.container } : {}),
        ...(typeof entry.path === 'string' ? { path: entry.path } : {}),
        ...(typeof entry.scope === 'string' ? { scope: entry.scope } : {}),
        ...(typeof entry.autoRefresh === 'boolean' ? { autoRefresh: entry.autoRefresh } : {}),
        ...(LOG_REFRESH_INTERVALS.some((x) => x.value === entry.refreshMs) ? { refreshMs: Number(entry.refreshMs) } : {}),
        ...(LOG_MODES.some((x) => x.value === entry.mode) ? { mode: entry.mode as LogMode } : {}),
        ...(validLogRange(Number(entry.from), Number(entry.to)) ? { from: Number(entry.from), to: Number(entry.to) } : {}),
      }))
  } catch {
    return []
  }
}

/** Adds or replaces a favourite, keyed by its name. */
export function upsertSavedQuery(list: SavedLogQuery[], query: SavedLogQuery): SavedLogQuery[] {
  return [...list.filter((item) => item.name !== query.name), query]
}

/** Removes a favourite by name. */
export function removeSavedQuery(list: SavedLogQuery[], name: string): SavedLogQuery[] {
  return list.filter((item) => item.name !== name)
}

/** One CSV cell, quoted so a comma or a quote inside a log line survives. */
export function csvCell(value: unknown): string {
  return `"${String(value ?? '').replaceAll('"', '""')}"`
}

/** The CSV a "导出" click produces: a header and one row per hit. */
export function logsToCsv(hits: LogHit[], formatTime: (value: string) => string): string {
  const header = ['timestamp', 'level', 'pod', 'message']
  const rows = hits.map((hit) => [formatTime(hit.timestamp), hit.level, hit.pod, hit.message])
  return [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\n')
}

/** The file name an export uses, so two exports of one query do not collide. */
export function exportFileName(mode: LogMode, at: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  const stamp = `${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}-${pad(at.getHours())}${pad(at.getMinutes())}${pad(at.getSeconds())}`
  return `logs-${mode}-${stamp}.csv`
}

/** The auto-refresh intervals the console offers. */
export const LOG_REFRESH_INTERVALS = [
  {
    get label() {
      return msg('5 秒 / 次')
    },
    value: 5000,
  },
  {
    get label() {
      return msg('15 秒 / 次')
    },
    value: 15000,
  },
  {
    get label() {
      return msg('30 秒 / 次')
    },
    value: 30000,
  },
  {
    get label() {
      return msg('1 分钟 / 次')
    },
    value: 60000,
  },
] as const

/**
 * Whether the poll should run.
 *
 * A background tab was not polled: the Vue view stopped the timer while the page
 * was hidden, because a live stream nobody is watching is a request per interval
 * against the log service for nothing.
 */
export function shouldPoll(mode: LogMode, autoRefresh: boolean, visible: boolean): boolean {
  return mode === 'stream' && autoRefresh && visible
}

/** The time range each mode opens with. */
export function defaultRangeMs(mode: LogMode): number {
  return mode === 'stream' ? 15 * 60_000 : 60 * 60_000
}

function validLogRange(from: number, to: number) {
  return from > 0 && to > from && to < 8.64e15
}

export function logSearchHref(search: string, filters: Partial<SavedLogQuery>) {
  const scope = new URLSearchParams(search)
  const params = new URLSearchParams()
  for (const key of ['tenant', 'project', 'cluster', 'namespace']) {
    const value = scope.get(key)
    if (value) params.set(key, value)
  }
  for (const key of ['pod', 'container', 'path', 'level', 'keyword', 'task', 'from', 'to', 'refreshMs', 'autoRefresh'] as const) {
    const value = filters[key]
    if (value !== undefined && value !== '' && !(key === 'task' && value === 'all')) params.set(key, String(value))
  }
  params.set('run', '1')
  return '/control/lens/' + (filters.mode || 'normal') + '?' + params.toString()
}

export function logLinkFilters(search: string, type: string) {
  const params = new URLSearchParams(search)
  const get = (key: string) => params.get(key) || ''
  const mode: LogMode = type === 'stream' || type === 'trace' ? type : 'normal'
  const from = Number(get('from')),
    to = Number(get('to'))
  return {
    mode,
    keyword: get('keyword'),
    level: get('level'),
    pod: get('pod'),
    container: get('container'),
    task: get('task') || 'all',
    path: get('path'),
    rangeMs: defaultRangeMs(mode),
    ...(validLogRange(from, to) ? { from, to } : {}),
    autoRefresh: mode === 'stream' && get('autoRefresh') !== 'false',
    refreshMs: LOG_REFRESH_INTERVALS.find((x) => x.value === Number(get('refreshMs')))?.value || LOG_REFRESH_INTERVALS[0].value,
    run: get('run') === '1' || mode === 'stream' || !!(get('task') || get('pod') || get('keyword')),
  }
}
export function logFilters(query: Omit<SavedLogQuery, 'name'>, cluster: string, namespace: string) {
  return Object.entries({
    cluster_name: cluster,
    namespace,
    pod: query.pod,
    container: query.container,
    log_path: query.path,
    level: query.level,
    logconfig: query.task === 'all' ? '' : query.task,
  }).flatMap(([key, value]) => (value?.trim() ? [{ key, operator: 'is', value: value.trim() }] : []))
}
