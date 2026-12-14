import { emptyNormalRule, normalRuleExpression, parseExtendInfo, type NormalRule } from './alert-rule'

export interface RuleKeyValue {
  key: string
  value: string
}

export interface EditableRule {
  id: number
  kind: 'alert' | 'record'
  name: string
  expr: string
  duration: string
  severity: string
  mode: 'normal' | 'promql'
  normal: NormalRule
  /** `annotations.summary`; only alert rules carry it. */
  summary: string
  /** `annotations.description`. */
  description: string
  /** `annotations.runbook_url`. */
  runbookUrl: string
  /** `labels` minus `severity`, which the severity select already owns. */
  labels: RuleKeyValue[]
  /** `annotations` minus summary/description/runbook_url/extendInfo. */
  annotations: RuleKeyValue[]
}

export interface EditableGroup {
  id: number
  name: string
  interval: string
  rules: EditableRule[]
}

let nextRuleId = 1

function takeId(): number {
  return nextRuleId++
}

/** Test hook: ids are irrelevant to the spec, so tests may reset them. */
export function resetRuleIds(): void {
  nextRuleId = 1
}

export function blankRule(): EditableRule {
  return {
    id: takeId(),
    kind: 'alert',
    name: '',
    expr: '',
    duration: '5m',
    severity: 'warning',
    mode: 'normal',
    normal: emptyNormalRule(),
    summary: '',
    description: '',
    runbookUrl: '',
    labels: [],
    annotations: [],
  }
}

export function blankGroup(): EditableGroup {
  return { id: takeId(), name: 'availability', interval: '', rules: [blankRule()] }
}

function record(value: unknown): Record<string, any> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, any>) : {}
}

function keyValues(value: unknown, omit: string[]): RuleKeyValue[] {
  return Object.entries(record(value))
    .filter(([key]) => !omit.includes(key))
    .map(([key, entry]) => ({ key, value: String(entry ?? '') }))
}

const ANNOTATION_OWNED = ['summary', 'description', 'runbook_url', 'extendInfo']

/**
 * Reads a PrometheusRule back into the editor model. The previous reader
 * hard-coded `interval: ''` and dropped every label and annotation except
 * severity, so saving a rule the form had not touched erased both.
 */
export function ruleGroupsFromResource(resource: { spec?: unknown }): EditableGroup[] {
  const rawGroups = record(resource.spec).groups
  if (!Array.isArray(rawGroups) || !rawGroups.length) return [blankGroup()]
  return rawGroups.map((groupValue: unknown) => {
    const group = record(groupValue)
    const rules = Array.isArray(group.rules) ? (group.rules as unknown[]) : []
    return {
      id: takeId(),
      name: String(group.name || ''),
      interval: String(group.interval || ''),
      rules: rules.length
        ? rules.map((raw) => {
            const rule = record(raw)
            const annotations = record(rule.annotations)
            const normal = parseExtendInfo(annotations.extendInfo)
            return {
              id: takeId(),
              kind: (rule.record ? 'record' : 'alert') as EditableRule['kind'],
              name: String(rule.alert || rule.record || ''),
              expr: String(rule.expr || ''),
              duration: String(rule.for || ''),
              severity: String(record(rule.labels).severity || 'warning'),
              mode: (normal ? 'normal' : 'promql') as EditableRule['mode'],
              normal: normal || emptyNormalRule(),
              summary: String(annotations.summary || ''),
              description: String(annotations.description || ''),
              runbookUrl: String(annotations.runbook_url || ''),
              labels: keyValues(rule.labels, ['severity']),
              annotations: keyValues(annotations, ANNOTATION_OWNED),
            }
          })
        : [blankRule()],
    }
  })
}

function pairs(rows: RuleKeyValue[]): Record<string, string> {
  return Object.fromEntries(rows.filter((row) => row.key).map((row) => [row.key, row.value]))
}

/** Builds the PrometheusRule spec, keeping a group's interval and a rule's metadata. */
export function prometheusRuleSpec(groups: EditableGroup[]): { groups: Array<Record<string, unknown>> } {
  if (groups.some((group) => !group.name.trim())) throw new Error('规则组名称不能为空')
  return {
    groups: groups.map((group) => ({
      name: group.name.trim(),
      ...(group.interval.trim() ? { interval: group.interval.trim() } : {}),
      rules: group.rules.map((rule) => {
        const expr = rule.kind === 'alert' && rule.mode === 'normal' ? normalRuleExpression(rule.normal) : rule.expr.trim()
        if (!rule.name.trim() || !expr.trim()) throw new Error(`规则“${rule.name || group.name}”缺少名称或表达式`)
        const annotations: Record<string, string> = {
          ...(rule.kind === 'alert' && rule.summary.trim() ? { summary: rule.summary.trim() } : {}),
          ...(rule.kind === 'alert' && rule.description.trim() ? { description: rule.description.trim() } : {}),
          ...(rule.kind === 'alert' && rule.runbookUrl.trim() ? { runbook_url: rule.runbookUrl.trim() } : {}),
          ...(rule.kind === 'alert' && rule.mode === 'normal' ? { extendInfo: JSON.stringify(rule.normal) } : {}),
          ...pairs(rule.annotations),
        }
        return {
          [rule.kind]: rule.name.trim(),
          expr,
          ...(rule.kind === 'alert' ? { for: rule.duration || undefined } : {}),
          ...(Object.keys(pairs(rule.labels)).length || rule.kind === 'alert'
            ? { labels: { ...(rule.kind === 'alert' ? { severity: rule.severity } : {}), ...pairs(rule.labels) } }
            : {}),
          ...(Object.keys(annotations).length ? { annotations } : {}),
        }
      }),
    })),
  }
}
