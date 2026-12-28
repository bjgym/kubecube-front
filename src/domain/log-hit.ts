import { msg } from '@/shell/i18n/messages'
// Logseer's response shape, normalized for the console.
//
// Two things a page must not get wrong live here: the hit list arrives under
// one of several envelopes depending on the Logseer build, and the total arrives
// as either a number or Elasticsearch's `{ value, relation }` object. The page
// used `Number(total)` for both, which turns the object into NaN and silently
// falls back to the page size.

function record(value: unknown): Record<string, any> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, any>) : {}
}

function text(value: unknown): string {
  return value === undefined || value === null ? '' : String(value)
}

export interface LogHit {
  id: string
  timestamp: string
  level: string
  message: string
  pod: string
  container: string
  namespace: string
  cluster: string
  path: string
  raw: Record<string, unknown>
}

export interface NormalizedLogs {
  items: LogHit[]
  total: number
  /** True when the response carried no envelope the console recognises. */
  unrecognized: boolean
  /** The raw envelope, so the histogram can read the aggregation the same response carried. */
  raw?: unknown
}

// WARNING is what some agents write and WARN is what the level filter offers;
// a page that only uppercases leaves those two looking like different levels.
const LEVEL_ALIASES: Record<string, string> = {
  warning: 'WARN',
  warn: 'WARN',
  err: 'ERROR',
  error: 'ERROR',
  fatal: 'FATAL',
  crit: 'CRITICAL',
  critical: 'CRITICAL',
  notice: 'NOTICE',
  info: 'INFO',
  informational: 'INFO',
  debug: 'DEBUG',
  trace: 'TRACE',
  emerg: 'EMERGENCY',
  emergency: 'EMERGENCY',
  alert: 'ALERT',
}

function timestampOf(source: Record<string, unknown>): string {
  const value = source['@timestamp'] ?? source.timestamp ?? source.time
  if (typeof value === 'number') return new Date(value).toISOString()
  if (typeof value === 'string' && value) {
    const date = Date.parse(value)
    if (Number.isFinite(date)) return new Date(date).toISOString()
  }
  return new Date().toISOString()
}

/** INFERRED when the record has no level field at all but the message says what it is. */
function inferLevel(message: string): string | undefined {
  const match = message.match(/\b(FATAL|ERROR|WARNING|WARN|INFO|DEBUG|TRACE)\b/i)
  return match ? match[1]!.toUpperCase() : undefined
}

export function normalizeLevel(raw: unknown, message = ''): string {
  const value = text(raw).trim().toLowerCase()
  if (!value) {
    const inferred = inferLevel(message)
    return inferred ? LEVEL_ALIASES[inferred.toLowerCase()] || inferred : 'INFO'
  }
  return LEVEL_ALIASES[value] || value.toUpperCase()
}

export function logTotal(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  // Elasticsearch 7+ sends `{ value, relation: 'eq' | 'gte' }`. `gte` is a floor,
  // and reporting it as the total is the closest honest reading.
  const nested = record(value).value
  if (typeof nested === 'number' && Number.isFinite(nested)) return nested
  const parsed = Number(nested)
  return Number.isFinite(parsed) ? parsed : fallback
}

export function normalizeHits(response: unknown): NormalizedLogs {
  const root = record(response)
  // `items: []` is an empty page, not an unrecognised envelope: an empty array
  // is a recognised shape whose answer happens to be "nothing matched".
  const recognisedEnvelope =
    Array.isArray(root.items) ||
    Array.isArray(record(root.hits).hits) ||
    Array.isArray(record(root.logs).items) ||
    Array.isArray(root.logs) ||
    Array.isArray(record(root.data).items) ||
    Array.isArray(record(record(root.data).hits).hits)
  const candidates: unknown[] = Array.isArray(root.items)
    ? root.items
    : Array.isArray(record(root.hits).hits)
      ? record(root.hits).hits
      : Array.isArray(record(root.logs).items)
        ? record(root.logs).items
        : Array.isArray(root.logs)
          ? root.logs
          : Array.isArray(record(root.data).items)
            ? record(root.data).items
            : Array.isArray(record(record(root.data).hits).hits)
              ? record(record(root.data).hits).hits
              : []
  const items = candidates.map((raw, index) => {
    const wrapper = record(raw)
    const source = record(wrapper._source || wrapper.source || wrapper)
    const message = text(source.message ?? source.log ?? source.msg ?? wrapper.message) || msg('（空日志内容）')
    return {
      id: text(wrapper._id || wrapper.id || source.id) || `${index}-${message.slice(0, 16)}`,
      timestamp: timestampOf(source),
      level: normalizeLevel(source.level ?? source.severity ?? source.log_level, message),
      message,
      pod: text(source.pod ?? source.pod_name ?? record(source.kubernetes).pod_name),
      container: text(source.container ?? source.container_name ?? record(source.kubernetes).container_name),
      namespace: text(source.namespace ?? source.namespace_name ?? record(source.kubernetes).namespace_name),
      cluster: text(source.cluster_name ?? source.cluster ?? record(source.kubernetes).cluster_name),
      path: text(source.log_path ?? source.path ?? source.file),
      raw: source,
    }
  })
  const totalSource = root.total ?? record(root.hits).total ?? record(root.logs).total ?? record(record(root.data).hits).total
  return {
    items,
    total: logTotal(totalSource, items.length),
    unrecognized: !recognisedEnvelope && totalSource === undefined,
    // The histogram aggregation arrives in the same response as the hits, so
    // the envelope is kept rather than re-requested.
    raw: response,
  }
}

export function availableFields(response: unknown): string[] {
  const root = record(response)
  const values = Array.isArray(root.availableFields) ? root.availableFields : Array.isArray(root.fields) ? root.fields : []
  return values.map(String).filter(Boolean)
}
