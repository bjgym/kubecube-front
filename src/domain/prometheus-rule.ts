import { msg } from '@/shell/i18n/messages'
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
  labelsText?: string
  annotationsText?: string
  manualEdited?: boolean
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
              labels: keyValues(rule.labels, rule.record ? [] : ['severity']),
              annotations: keyValues(annotations, rule.record ? [] : ANNOTATION_OWNED),
            }
          })
        : [blankRule()],
    }
  })
}

export function rulePairs(raw: string | undefined, rows: RuleKeyValue[], owned: string[], label: string) {
  const pairs: [string, string][] = []
  const seen = new Set<string>()
  const lines = raw === undefined ? rows.map((row) => row.key + '=' + row.value) : raw.split('\n')
  for (const [i, line] of lines.entries()) {
    if (!line.trim()) continue
    const eq = line.indexOf('=')
    const key = line.slice(0, eq).trim()
    const prefix = label + (' ' + msg('第') + ' ') + (i + 1) + (' ' + msg('行'))
    if (eq <= 0 || !key) throw new Error(prefix + (' ' + msg('请按 key=value 输入')))
    if (owned.includes(key)) throw new Error(prefix + (' ' + msg('的') + ' ') + key + (' ' + msg('已由专用字段管理，请在该字段修改')))
    if (seen.has(key)) throw new Error(prefix + (' ' + msg('重复键') + ' ') + key + msg('，将覆盖前值，请只保留一项'))
    pairs.push([key, line.slice(eq + 1)])
    seen.add(key)
  }
  return Object.fromEntries(pairs) as Record<string, string>
}
export function manualRuleExpression(rule: EditableRule) {
  return rule.manualEdited || rule.expr ? rule.expr : normalRuleExpression(rule.normal)
}
export function changedRuleGroups(initial: EditableGroup[], current: EditableGroup[]) {
  const changes: string[] = []
  for (const before of initial) {
    const after = current.find((item) => item.id === before.id)
    if (!after) {
      changes.push(msg('已移除规则组') + ' ' + before.name)
      continue
    }
    if (JSON.stringify(before) === JSON.stringify(after)) continue
    const fields: string[] = []
    if (before.name !== after.name) fields.push(msg('名称') + ' ' + before.name + ' → ' + after.name)
    if (before.interval !== after.interval)
      fields.push(msg('间隔') + ' ' + (before.interval || msg('默认')) + ' → ' + (after.interval || msg('默认')))
    if (before.rules.length !== after.rules.length) fields.push(msg('数量') + ' ' + before.rules.length + ' → ' + after.rules.length)
    const rules = after.rules.filter((r) => JSON.stringify(r) !== JSON.stringify(before.rules.find((old) => old.id === r.id)))
    if (rules.length) fields.push(msg('已编辑规则') + ' ' + rules.map((r) => r.name || msg('未命名')).join(msg('、')))
    changes.push(msg('组') + ' ' + before.name + ' · ' + fields.join(' · '))
  }
  for (const group of current) if (!initial.some((item) => item.id === group.id)) changes.push(msg('新增组') + ' ' + group.name)
  return changes
}

/** Builds the PrometheusRule spec, keeping a group's interval and a rule's metadata. */
export function prometheusRuleSpec(groups: EditableGroup[]): { groups: Array<Record<string, unknown>> } {
  if (groups.some((group) => !group.name.trim())) throw new Error(msg('规则组名称不能为空'))
  return {
    groups: groups.map((group) => ({
      name: group.name.trim(),
      ...(group.interval.trim() ? { interval: group.interval.trim() } : {}),
      rules: group.rules.map((rule) => {
        const expr = rule.kind === 'alert' && rule.mode === 'normal' ? normalRuleExpression(rule.normal) : rule.expr.trim()
        if (!rule.name.trim() || !expr.trim()) throw new Error(msg('规则“{{0}}”缺少名称或表达式', rule.name || group.name))
        const labels = rulePairs(rule.labelsText, rule.labels, rule.kind === 'alert' ? ['severity'] : [], 'Labels')
        const annotations: Record<string, string> = {
          ...(rule.kind === 'alert' && rule.summary.trim() ? { summary: rule.summary.trim() } : {}),
          ...(rule.kind === 'alert' && rule.description.trim() ? { description: rule.description.trim() } : {}),
          ...(rule.kind === 'alert' && rule.runbookUrl.trim() ? { runbook_url: rule.runbookUrl.trim() } : {}),
          ...(rule.kind === 'alert' && rule.mode === 'normal' ? { extendInfo: JSON.stringify(rule.normal) } : {}),
          ...rulePairs(rule.annotationsText, rule.annotations, rule.kind === 'alert' ? ANNOTATION_OWNED : [], 'Annotations'),
        }
        return {
          [rule.kind]: rule.name.trim(),
          expr,
          ...(rule.kind === 'alert' ? { for: rule.duration || undefined } : {}),
          ...(Object.keys(labels).length || rule.kind === 'alert'
            ? { labels: { ...(rule.kind === 'alert' ? { severity: rule.severity } : {}), ...labels } }
            : {}),
          ...(Object.keys(annotations).length ? { annotations } : {}),
        }
      }),
    })),
  }
}
