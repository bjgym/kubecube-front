import { msg } from '@/shell/i18n/messages'
const aliases: Record<string, string> = {
  '@hourly': '0 * * * *',
  '@daily': '0 0 * * *',
  '@midnight': '0 0 * * *',
  '@weekly': '0 0 * * 0',
  '@monthly': '0 0 1 * *',
  '@yearly': '0 0 1 1 *',
  '@annually': '0 0 1 1 *',
}

function field(source: string, min: number, max: number, names = '') {
  const result = new Set<number>()
  const tokens = source.toUpperCase().replace(/[A-Z]+/g, (v) => String(names.split(' ').indexOf(v) + min))
  for (const token of tokens.split(',')) {
    const match = /^(\*|\?|\d+)(?:-(\d+))?(?:\/(\d+))?$/.exec(token)
    if (!match) return
    const wildcard = match[1] === '*' || match[1] === '?'
    const first = wildcard ? min : Number(match[1])
    const last = match[2] ? Number(match[2]) : wildcard || match[3] ? max : first
    const step = Number(match[3] ?? 1)
    if (first < min || last > max || last < first || !step) return
    for (let n = first; n <= last; n += step) result.add(n)
  }
  return [...result].sort((a, b) => a - b)
}

// Preview the schedule in wall time. A controller without an explicit
// spec.timeZone uses its local clock, which may differ from the viewer's.
export function cronPreview(expression: string, timeZone?: string, now = new Date()) {
  const input = expression.trim()
  const parts = (aliases[input] || input).split(/\s+/)
  if (parts.length !== 5) return
  const minutes = field(parts[0]!, 0, 59),
    hours = field(parts[1]!, 0, 23),
    days = field(parts[2]!, 1, 31),
    months = field(parts[3]!, 1, 12, 'JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC'),
    week = field(parts[4]!, 0, 6, 'SUN MON TUE WED THU FRI SAT')
  if (!minutes || !hours || !days || !months || !week) return
  let format
  try {
    format = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      hourCycle: 'h23',
    })
  } catch {
    return
  }
  const clock = Object.fromEntries(format.formatToParts(now).map((v) => [v.type, Number(v.value)]))
  const day = new Date(Date.UTC(clock.year!, clock.month! - 1, clock.day!))
  const bothRestricted = ![parts[2], parts[4]].some((s) => s?.startsWith('*') || s?.startsWith('?'))
  for (let i = 0; i <= 366 * 8; i++, day.setUTCDate(day.getUTCDate() + 1)) {
    if (!months.includes(day.getUTCMonth() + 1)) continue
    const dom = days.includes(day.getUTCDate()),
      dow = week.includes(day.getUTCDay())
    if (!(bothRestricted ? dom || dow : dom && dow)) continue
    for (const h of hours)
      for (const m of minutes) {
        if (!i && h * 60 + m <= clock.hour! * 60 + clock.minute!) continue
        return (
          day.toISOString().slice(0, 10) +
          ' ' +
          String(h).padStart(2, '0') +
          ':' +
          String(m).padStart(2, '0') +
          ' · ' +
          (timeZone || format.resolvedOptions().timeZone + msg('（按浏览器时区估算，实际使用控制器时区）'))
        )
      }
  }
}
