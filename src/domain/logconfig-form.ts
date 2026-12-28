import { msg } from '@/shell/i18n/messages'
import type { LogConfigInput } from '@/api/logconfig'
import type { KubeResource } from '@/types/api'

/**
 * The LogConfig wizard's model.
 *
 * Creating a LogConfig used to be bare YAML with `spec: {}`, which the service
 * accepts as "collect stdout with defaults": the operator gets a config they
 * cannot describe in the console and did not intend. The Vue wizard asked
 * seven groups -- inputs, match fields, parsed fields, multiline, ignore-older,
 * excluded files, retention -- with a two-step confirmation. The service and the
 * serializer already carry every one of them; only the form was missing.
 */
export interface LogConfigForm {
  /** `dockerStdout` collects the container's stdout; `k8sLogfile` reads a path. */
  type: 'dockerStdout' | 'k8sLogfile'
  path: string
  extraPaths?: string[]
  extraInputs?: LogConfigInput[]
  primaryName?: string
  containerName: string
  labelSelector: Array<{ key: string; value: string }>
  matchFields: Array<{ key: string; value: string }>
  fields: Array<{ key: string; value: string }>
  multilineActive: boolean
  multilinePattern: string
  ignoreOlder: string
  excludeFiles: string[]
  retainDays: number
  retainNum: number
}

/** A new config: the platform's `dockerStdout` default, with nothing invented. */
export function emptyLogConfigForm(): LogConfigForm {
  return {
    type: 'dockerStdout',
    path: '',
    containerName: '',
    labelSelector: [],
    matchFields: [],
    fields: [],
    multilineActive: false,
    multilinePattern: '',
    // The service reads this as a duration; `0h` means "do not skip anything".
    ignoreOlder: '0h',
    excludeFiles: [],
    retainDays: 0,
    retainNum: 0,
  }
}

function record(value: unknown): Record<string, any> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, any>) : {}
}

/** Reads a stored LogConfig back into the form, so an edit is not a re-entry. */
export function logConfigFormFromResource(resource: KubeResource | undefined): LogConfigForm {
  const form = emptyLogConfigForm()
  if (!resource) return form
  const spec = record(resource.spec)
  const inputs = Array.isArray(spec.inputs) ? (spec.inputs as LogConfigInput[]) : []
  const first = record(inputs[0])
  const paths = Array.isArray(first.paths) ? (first.paths as string[]) : []
  form.type =
    paths.length === 1 && paths[0] === 'stdout'
      ? 'dockerStdout'
      : paths.length
        ? 'k8sLogfile'
        : record(spec).type === 'k8sLogfile'
          ? 'k8sLogfile'
          : 'dockerStdout'
  form.path = form.type === 'k8sLogfile' ? String(paths[0] || spec.path || '') : ''
  form.primaryName = first.name
  form.extraPaths = paths.slice(1)
  form.extraInputs = inputs.slice(1)
  form.containerName = String(first.containerName || '')
  form.matchFields = Object.entries(record(first.matchFields)).map(([key, value]) => ({
    key,
    value: Array.isArray(value) ? value.join(',') : String(value ?? ''),
  }))
  form.fields = Object.entries(record(first.fields)).map(([key, value]) => ({ key, value: String(value ?? '') }))
  const multiline = record(first.multiline)
  form.multilineActive = Boolean(multiline.active)
  form.multilinePattern = String(multiline.pattern || '')
  form.ignoreOlder = String(first.ignoreOlder || '0h')
  form.excludeFiles = Array.isArray(first.excludeFiles) ? (first.excludeFiles as string[]) : []
  const clean = record(first.cleanLogs)
  form.retainDays = Number(clean.retainDays || 0)
  form.retainNum = Number(clean.retainNum || 0)
  // A hand-written label selector is the collection's matching rule; reading it
  // back keeps an edit from replacing it with the editor's own labels.
  form.labelSelector = Object.entries(record(spec.labelSelector) || record(resource.metadata.labels)).map(([key, value]) => ({
    key,
    value: Array.isArray(value) ? value.join(',') : String(value ?? ''),
  }))
  return form
}

/** The `inputs[0]` a form describes. */
export function logConfigInput(form: LogConfigForm): LogConfigInput {
  const matchFields: Record<string, string[]> = {}
  for (const row of form.matchFields) {
    if (!row.key.trim()) continue
    matchFields[row.key.trim()] = row.value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
  }
  const fields: Record<string, string> = {}
  for (const row of form.fields) {
    if (row.key.trim()) fields[row.key.trim()] = row.value
  }
  return {
    name: form.primaryName || '',
    // A log-file config without a path collects stdout anyway, which is the
    // silent default this wizard exists to remove.
    paths: form.type === 'dockerStdout' ? ['stdout'] : form.path.trim() ? [form.path.trim(), ...(form.extraPaths || [])] : [],
    ...(form.type === 'k8sLogfile' && form.containerName.trim() ? { containerName: form.containerName.trim() } : {}),
    matchFields,
    fields,
    multiline: { active: form.multilineActive, pattern: form.multilinePattern },
    ignoreOlder: form.ignoreOlder.trim() || '0h',
    excludeFiles: form.excludeFiles.map((item) => item.trim()).filter(Boolean),
    cleanLogs: { retainDays: form.retainDays, retainNum: form.retainNum },
  }
}

/** The `spec` a form writes. */
export function logConfigSpec(form: LogConfigForm): Record<string, unknown> {
  const selector: Record<string, string | string[]> = {}
  for (const row of form.labelSelector) {
    if (!row.key.trim()) continue
    const values = row.value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
    // A single value stays a scalar, which is the shape the service writes.
    selector[row.key.trim()] = values.length <= 1 ? (values[0] ?? '') : values
  }
  return {
    type: form.type,
    ...(form.type === 'k8sLogfile' && form.path.trim() ? { path: form.path.trim() } : {}),
    labelSelector: selector,
    inputs: [logConfigInput(form), ...(form.extraInputs ?? [])],
  }
}

/** Why a save should be refused, or null when the form can be created. */
export function logConfigProblem(form: LogConfigForm): string | null {
  return logConfigIssue(form)?.message ?? null
}

export function logConfigIssue(form: LogConfigForm) {
  if (form.type === 'k8sLogfile' && !form.path.trim()) return { message: msg('采集日志文件需要填写文件路径'), target: 'log-file' }
  if (form.multilineActive && !form.multilinePattern.trim())
    return { message: msg('开启多行合并后必须填写起始正则'), target: 'log-pattern' }
  if (form.multilineActive) {
    try {
      new RegExp(form.multilinePattern)
    } catch {
      return { message: msg('多行起始正则格式不正确'), target: 'log-pattern' }
    }
  }
  if (form.ignoreOlder.trim() && !/^\d+[smhd]$/.test(form.ignoreOlder.trim()))
    return { message: msg('忽略早于的时间请写成 30m、6h、7d 这样的时长'), target: 'log-duration' }
  if (form.retainDays < 0 || form.retainNum < 0) return { message: msg('保留天数与保留条数不能为负数'), target: 'log-fields' }
  for (const row of form.matchFields)
    if (!row.key.trim() && row.value.trim()) return { message: msg('匹配字段需要填写字段名'), target: 'log-fields' }
  return null
}

export function parseLogSample(form: LogConfigForm, sample: string, unmatched = msg('未匹配')) {
  const re = form.multilineActive ? new RegExp(form.multilinePattern) : null
  const messages: string[] = []
  for (const line of sample.split(/\r?\n/)) {
    if (!messages.length || !re || re.test(line)) messages.push(line)
    else messages[messages.length - 1] += '\n' + line
  }
  return messages.map((message) => {
    let parsed: unknown
    try {
      parsed = JSON.parse(message)
    } catch {
      parsed = { message }
    }
    const fields = Object.fromEntries(
      form.fields
        .filter((f) => f.key)
        .map((f) => {
          const keys = f.value.replace(/^json\./, '').split('.')
          const value = keys.reduce<unknown>((prev, key) => (Object.hasOwn(record(prev), key) ? record(prev)[key] : undefined), parsed)
          return [f.key, value ?? unmatched]
        }),
    )
    return { message, fields }
  })
}
