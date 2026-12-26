export const importHeaders = ['name', 'password', 'displayName', 'email', 'phone']

export function validImportHeader(line: string) {
  const fields = line.replace(/^\uFEFF/, '').split(',')
  return fields.length === importHeaders.length && fields.every((f, i) => f === importHeaders[i] || f === '"' + importHeaders[i] + '"')
}

// A text report avoids spreadsheet formulas. Older servers prefix the error
// with an account name instead of a physical line number.
export function importReport(errors: string[]) {
  return errors
    .map((raw) => {
      const match = /^row (\d+): (.*)$/s.exec(raw)
      const reason = match?.[2] ?? raw.slice(Math.max(0, raw.indexOf(':') + 1)).trim()
      return '第 ' + (match?.[1] || '未知') + ' 行 · ' + reason.replace(/[\r\n\t]/g, ' ')
    })
    .join('\n')
}
