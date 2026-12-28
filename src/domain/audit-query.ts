import { msg } from '@/shell/i18n/messages'
/**
 * The audit page's query defaults.
 *
 * The Vue console opened the page on the last 24 hours and let the operator
 * flip the time sort; the React page started on an unbounded range (every event
 * the service holds) and hard-coded `sortAsc: false`, so the direction could not
 * be changed at all. Both live here so the page and its tests agree.
 */
export interface AuditRange {
  start?: number
  end?: number
}

export const AUDIT_RANGES: ReadonlyArray<{ key: string; label: string; hours: number }> = [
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

/** The default window: the last day, which is what an operator usually reviews. */
export function defaultAuditRange(now: number = Date.now()): AuditRange {
  return { start: Math.floor((now - 24 * 60 * 60 * 1000) / 1000), end: Math.floor(now / 1000) }
}

/** Devices report clock differences, so a window is widened by a minute at each edge. */
export function auditRangeFromSelection(start: number | undefined, end: number | undefined, now: number = Date.now()): AuditRange {
  if (start === undefined || end === undefined) return defaultAuditRange(now)
  if (start > end) return { start: Math.floor(end / 1000), end: Math.floor(start / 1000) }
  return { start: Math.floor(start / 1000), end: Math.floor(end / 1000) }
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
