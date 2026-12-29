import { parse, stringify } from 'yaml'
import { msg } from '@/shell/i18n/messages'
import type { Action, Change, HelmScope, Owner, Phase, SourceSelection, Values, Release, Resolved } from '@/api/helm'

export function actionLabel(name: Change['action']) {
  return (
    {
      adopt: msg('纳入管理'),
      detach: msg('解除纳管'),
      install: msg('安装'),
      upgrade: msg('升级'),
      update: msg('更新配置'),
      rollback: msg('回滚'),
      uninstall: msg('卸载'),
    }[name] || name
  )
}
export function ownerLabel(name: Owner) {
  return (
    {
      workspace: msg('工作空间'),
      platform: msg('平台组件'),
      delivery: msg('应用交付'),
      external: msg('外部托管'),
      group: msg('资源组'),
      unmanaged: msg('待确认'),
    }[name] || name
  )
}
export function phaseLabel(phase: Phase) {
  return (
    {
      preview: msg('已预览'),
      pending: msg('待审批'),
      approved: msg('已批准'),
      executing: msg('执行中'),
      succeeded: msg('已执行'),
      failed: msg('执行失败'),
      stale: msg('已失效'),
      rejected: msg('已拒绝'),
    }[phase] || phase
  )
}
export function releaseStatus(status: string) {
  const labels: Record<string, string> = {
    deployed: msg('已部署'),
    failed: msg('失败'),
    uninstalled: msg('已卸载'),
    superseded: msg('已替代'),
    uninstalling: msg('卸载中'),
    'pending-install': msg('安装中'),
    'pending-upgrade': msg('升级中'),
    'pending-rollback': msg('回滚中'),
  }
  return labels[status] || status
}
export const inProgress = (c: Change) => ['pending', 'approved', 'executing'].includes(c.status)
export interface Draft {
  scope: HelmScope
  action: Action
  release?: Release
  target?: Release
  resolved?: Resolved
  source?: SourceSelection
  name: string
}
export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))
export const when = (date: string) => (date && Number.isFinite(Date.parse(date)) ? new Date(date).toLocaleString() : date || '—')
export const short = (sha?: string) => sha?.slice(0, 8)
export const yaml = (model: Values = {}) => stringify(model, { lineWidth: 0 })
export const object = (v: unknown): v is Values => !!v && typeof v === 'object' && !Array.isArray(v)
export const reservedKeys = ['__proto__', 'constructor', 'prototype']
const redacted = '***REDACTED***'
// Redacted leaves belong to the server. Arrays are replaced as a whole by Helm.
export function cleanValues(data: Values): Values {
  const entries = Object.entries(data).flatMap(([key, value]): [string, unknown][] => {
    if (reservedKeys.includes(key)) throw Error(msg('Values 中包含非法键名'))
    if (value === redacted) return []
    if (Array.isArray(value)) {
      if (JSON.stringify(value).includes(redacted)) return []
      validateArray(value)
    }
    return [[key, object(value) ? cleanValues(value) : value]]
  })
  return Object.fromEntries(entries)
}
function validateArray(items: unknown[]) {
  for (const item of items) {
    if (object(item)) cleanValues(item)
    if (Array.isArray(item)) validateArray(item)
  }
}
export function parseValues(raw: string) {
  const value: unknown = parse(raw, { maxAliasCount: 0, uniqueKeys: true })
  if (!object(value)) throw Error(msg('Values 必须是 YAML 对象'))
  return cleanValues(value)
}
// Ignore equal leaves when moving to another chart version. Preserve explicit edits.
export function changes(base: Values, updated: Values) {
  const result: Values = {}
  for (const [key, value] of Object.entries(updated)) {
    if (reservedKeys.includes(key)) continue
    if (JSON.stringify(value) === JSON.stringify(base[key])) continue
    result[key] = object(value) && object(base[key]) ? changes(base[key], value) : value
  }
  return result
}
export function combine(defaults: Values, overrides: Values) {
  const result = { ...defaults }
  for (const [key, value] of Object.entries(overrides)) {
    if (reservedKeys.includes(key)) continue
    result[key] = object(value) && object(result[key]) ? combine(result[key], value) : value
  }
  return result
}
export function initialValues(draft: Draft) {
  const current = draft.release
  if (draft.action === 'update') return cleanValues(current?.values || {})
  const base = cleanValues(draft.resolved?.values || {})
  if (!current) return base
  return combine(base, changes(cleanValues(current.sourceValues ?? current.defaults ?? {}), cleanValues(current.values || {})))
}
export function chartKey(source?: SourceSelection) {
  return JSON.stringify([
    source?.repo,
    source?.path || '',
    source?.chart,
    source?.version,
    source?.commit,
    source?.digest,
    source?.valuesFile || '',
  ])
}
