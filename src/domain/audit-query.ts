import { msg } from '@/shell/i18n/messages'
/**
 * The audit page's query defaults.
 *
 * An unfiltered page lists every audit event the service returns; no time
 * window is applied until the operator selects one. Event times are epoch
 * milliseconds. Older records may still carry seconds; auditEventTimeMillis
 * accepts both, and the audit service matches either scale when a range is
 * selected.
 */
export interface AuditRange {
  start?: number
  end?: number
}

export const DEFAULT_AUDIT_RANGE_KEY = 'all'

export const AUDIT_RANGES: ReadonlyArray<{ key: string; label: string; hours?: number }> = [
  {
    key: DEFAULT_AUDIT_RANGE_KEY,
    get label() {
      return msg('全部时间')
    },
  },
  {
    key: '1h',
    get label() {
      return msg('近 1 小时')
    },
    hours: 1,
  },
  {
    key: '6h',
    get label() {
      return msg('近 6 小时')
    },
    hours: 6,
  },
  {
    key: '24h',
    get label() {
      return msg('近 24 小时')
    },
    hours: 24,
  },
  {
    key: '7d',
    get label() {
      return msg('近 7 天')
    },
    hours: 24 * 7,
  },
  {
    key: '30d',
    get label() {
      return msg('近 30 天')
    },
    hours: 24 * 30,
  },
]

/** No window by default: an unfiltered audit page shows every permitted event. */
export function defaultAuditRange(_now: number = Date.now()): AuditRange {
  return {}
}

/**
 * Normalize an event's epoch value to milliseconds. Cube and AgentEnv write
 * milliseconds; webconsole and Kubernetes audit messages historically wrote
 * seconds. The 1e12 boundary separates the two for every date since 2001.
 */
export function auditEventTimeMillis(epoch: number): number {
  if (!Number.isFinite(epoch) || epoch <= 0) return epoch
  return epoch < 1_000_000_000_000 ? epoch * 1000 : epoch
}

/** The selected window in epoch milliseconds, the unit the audit API filters on. */
export function auditRangeFromSelection(start: number | undefined, end: number | undefined, now: number = Date.now()): AuditRange {
  if (start === undefined || end === undefined) return defaultAuditRange(now)
  if (start > end) return { start: Math.floor(end), end: Math.floor(start) }
  return { start: Math.floor(start), end: Math.floor(end) }
}

/**
 * The requested sort direction, and the field the audit API sorts on.
 *
 * The API takes a boolean, not a named field; a page that wants "newest first"
 * sends true and one that wants "oldest first" sends false.
 */
export function auditSort(ascending: boolean): { sortAsc: boolean } {
  return { sortAsc: ascending }
}

/**
 * The filename to save an export under.
 *
 * The service sets `content-disposition`, and the Vue console preferred it over
 * a locally invented name because it carries the export's real timestamp. A
 * response that does not set it falls back to the day of the request.
 */
export function auditExportFilename(disposition: string | undefined, now: Date = new Date()): string {
  const header = (disposition || '').trim()
  const encoded = header.match(/filename\*=UTF-8''([^;]+)/i)?.[1]
  const plain = header.match(/filename="?([^";]+)"?/i)?.[1]
  const chosen = encoded || plain
  if (chosen) {
    try {
      return decodeURIComponent(chosen)
    } catch {
      return chosen
    }
  }
  const stamp = now.toISOString().slice(0, 10)
  return `audit-${stamp}.csv`
}

/** The shape of the export response the page must accept. */
export interface AuditExport {
  data: unknown
  contentDisposition?: string
  contentType?: string
}

/**
 * The CSV body of an export, whatever the service answered with.
 *
 * A deployment behind a proxy can get JSON back where CSV was expected; the
 * page used to render that as the text `[object Object]`, which is the one
 * output a person cannot open.
 */
export async function auditExportCsv(result: AuditExport): Promise<string> {
  let body = result.data
  // The API asks for responseType 'blob' (the export is a file), so the body
  // arrives as a Blob. Reading it as text is what keeps a real CSV from being
  // turned into an empty string and reported as "no usable CSV".
  if (typeof Blob !== 'undefined' && body instanceof Blob) body = await body.text()
  const contentType = String(result.contentType || '').toLowerCase()
  if (typeof body === 'string') return body
  if (JSON.stringify(body) === undefined) return ''
  const rows = Array.isArray(body)
    ? body
    : Array.isArray((body as Record<string, unknown>)?.items)
      ? ((body as Record<string, unknown>).items as unknown[])
      : Array.isArray((body as Record<string, unknown>)?.Events)
        ? ((body as Record<string, unknown>).Events as unknown[])
        : []
  if (contentType.includes('json') || rows.length) {
    if (!rows.length) return ''
    const columns = [...new Set(rows.flatMap((row) => Object.keys(flatten(record(row)))))]
    const lines = [columns.join(','), ...rows.map((row) => columns.map((column) => csvCell(flatten(record(row))[column])).join(','))]
    return lines.join('\r\n')
  }
  return ''
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function flatten(value: Record<string, unknown>, prefix = ''): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(value)) {
    const name = prefix ? `${prefix}.${key}` : key
    if (entry && typeof entry === 'object' && !Array.isArray(entry)) Object.assign(result, flatten(entry as Record<string, unknown>, name))
    else result[name] = entry
  }
  return result
}

function csvCell(value: unknown): string {
  const text = value === undefined || value === null ? '' : String(value)
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}
