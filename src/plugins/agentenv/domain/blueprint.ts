import { parseStringMapJSON, stringMapJSON } from './baseline'
import type { AppProjectItem, AppIngressRoute } from './types'

export type ComponentForm = Omit<AppProjectItem, 'env_mappings' | 'liveness_exec' | 'validation_exec'> & {
  env_mappings_json: string
  liveness_json?: string
  validation_json?: string
}

export const workloadKinds = { service: '常驻服务', worker: '后台任务', cronjob: '定时任务', hook_job: '发布任务' }
export const exposureModes = { none: '无入口', internal: '集群内', external: '对外开放' }

export function componentForm(item: AppProjectItem, routes: AppIngressRoute[]): ComponentForm {
  const { env_mappings, liveness_exec, validation_exec, ...rest } = item
  const legacyExposure = routes.some((route) => route.service_name === item.service_name) ? 'external' : 'internal'
  return {
    ...rest,
    workload_kind: item.workload_kind ?? 'service',
    exposure_mode: item.exposure_mode ?? (item.workload_kind ? 'none' : legacyExposure),
    env_mappings_json: stringMapJSON(env_mappings),
    liveness_json: liveness_exec?.length ? JSON.stringify(liveness_exec) : undefined,
    validation_json: validation_exec?.length ? JSON.stringify(validation_exec) : undefined,
  }
}

function parseExec(value: string | undefined, field: string): string[] | undefined {
  if (!value?.trim()) return undefined
  let data: unknown
  try {
    data = JSON.parse(value)
  } catch {
    throw new Error(`${field} 需要 JSON 数组`)
  }
  if (!Array.isArray(data) || data.some((v) => typeof v !== 'string') || !data[0]?.trim()) {
    throw new Error(`${field} 请填写非空命令及字符串参数`)
  }
  return data as string[]
}

export function blueprintComponents(items: ComponentForm[], routes: AppIngressRoute[]): AppProjectItem[] {
  if (!items.length) throw new Error('请至少添加一个组件')
  const names = new Set<string>()
  const result = items.map((item): AppProjectItem => {
    const name = item.service_name.trim()
    if (!name || names.has(name)) throw new Error('组件名称不能为空或重复')
    names.add(name)
    const kind = item.workload_kind ?? 'service'
    const service = kind === 'service'
    const batch = kind === 'hook_job' || kind === 'cronjob'
    const component: AppProjectItem = {
      project_id: item.project_id,
      service_name: name,
      default_branch: item.default_branch?.trim() || undefined,
      replicas: batch ? 1 : (item.replicas ?? 1),
      deploy_order: item.deploy_order ?? 10,
      port_override: service ? (item.port_override ?? 0) : 0,
      workload_kind: kind,
      exposure_mode: service ? (item.exposure_mode ?? 'none') : 'none',
      env_mappings: parseStringMapJSON(item.env_mappings_json, `${name} 环境变量映射`),
    }
    if (!batch) {
      component.liveness_exec = parseExec(item.liveness_json, `${name} 存活检查`)
      component.validation_exec = parseExec(item.validation_json, `${name} 验证任务`)
    }
    if (kind === 'cronjob') {
      const cron = item.cron_job
      if (!cron?.schedule?.trim() || cron.schedule.trim().split(/\s+/).length !== 5) throw new Error(`${name} 请填写五段 Cron 表达式`)
      component.cron_job = {
        schedule: cron.schedule.trim(),
        time_zone: cron.time_zone?.trim() || 'UTC',
        concurrency_policy: cron.concurrency_policy || 'Forbid',
        starting_deadline_seconds: cron.starting_deadline_seconds ?? 0,
        suspend: Boolean(cron.suspend),
      }
    }
    if (kind === 'hook_job') {
      const hook = item.hook
      if (!hook?.phase || !hook.timeout_seconds || hook.timeout_seconds <= 0 || !item.script_sha256?.match(/^[a-f0-9]{64}$/)) {
        throw new Error(`${name} 请填写执行时机、正数超时与 64 位脚本 SHA-256`)
      }
      const pre = hook.phase === 'pre'
      if (pre && !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(hook.migration_id?.trim() ?? '')) throw new Error(`${name} 请填写迁移标识`)
      component.script_sha256 = item.script_sha256
      component.hook = {
        phase: hook.phase,
        timeout_seconds: hook.timeout_seconds,
        retry: pre ? 0 : (hook.retry ?? 0),
        ...(pre ? { migration_id: hook.migration_id?.trim(), irreversible: Boolean(hook.irreversible) } : {}),
      }
    }
    return component
  })
  for (const route of routes) {
    if (!result.some((item) => item.service_name === route.service_name && item.exposure_mode === 'external')) {
      throw new Error(`入口路由只能指向对外开放的服务，请检查 ${route.service_name || '未选择的组件'}`)
    }
  }
  return result
}
