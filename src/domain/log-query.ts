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
  { value: 'normal', label: '搜索模式' },
  { value: 'stream', label: '实时流模式' },
  { value: 'trace', label: '全链路检索' },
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
  if (mode === 'trace' && !keyword.trim()) return '输入 Trace ID 后开始全链路检索'
  return null
}

export interface SavedLogQuery {
  name: string
  keyword: string
  level: string
  pod: string
  task: string
  rangeMs: number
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
  { label: '5 秒 / 次', value: 5000 },
  { label: '15 秒 / 次', value: 15000 },
  { label: '30 秒 / 次', value: 30000 },
  { label: '1 分钟 / 次', value: 60000 },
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
