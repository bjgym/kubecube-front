import type { AgentTemplatePolicy } from '@/types/agent'

export type RequiredTemplatePolicy = Required<AgentTemplatePolicy>

function namesOf(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const names: string[] = []
  for (const item of value) {
    const name = typeof item === 'string' ? item.trim() : ''
    if (!name || seen.has(name)) continue
    seen.add(name)
    names.push(name)
  }
  return names
}

/**
 * Trims and deduplicates a template policy, mapping omitted lists to empty
 * ones. The API and the form both pass through here so an empty form field and
 * an omitted field mean the same thing.
 */
export function cleanTemplatePolicy(policy?: AgentTemplatePolicy | null): RequiredTemplatePolicy {
  return {
    allowedEnvironmentTemplates: namesOf(policy?.allowedEnvironmentTemplates),
    deniedEnvironmentTemplates: namesOf(policy?.deniedEnvironmentTemplates),
    allowedMiddlewareTemplates: namesOf(policy?.allowedMiddlewareTemplates),
    deniedMiddlewareTemplates: namesOf(policy?.deniedMiddlewareTemplates),
  }
}

/** Why a cleaned template policy cannot be saved, or null when it can. */
export function templatePolicyProblem(policy: RequiredTemplatePolicy): string | null {
  for (const list of policy.allowedEnvironmentTemplates) {
    if (policy.deniedEnvironmentTemplates.includes(list)) {
      return `环境模板「${list}」同时出现在允许和禁止列表中；每个模板只能在一侧。`
    }
  }
  for (const list of policy.allowedMiddlewareTemplates) {
    if (policy.deniedMiddlewareTemplates.includes(list)) {
      return `中间件模板「${list}」同时出现在允许和禁止列表中；每个模板只能在一侧。`
    }
  }
  return null
}

export function templatePolicyIsEmpty(policy?: RequiredTemplatePolicy | null): boolean {
  if (!policy) return true
  return (
    policy.allowedEnvironmentTemplates.length === 0 &&
    policy.deniedEnvironmentTemplates.length === 0 &&
    policy.allowedMiddlewareTemplates.length === 0 &&
    policy.deniedMiddlewareTemplates.length === 0
  )
}

function listSummary(label: string, allowed: string[], denied: string[]): string {
  if (!allowed.length && !denied.length) return `${label}不限`
  const parts: string[] = []
  if (allowed.length) parts.push(`允许 ${allowed.join('、')}`)
  if (denied.length) parts.push(`禁止 ${denied.join('、')}`)
  return `${label}：${parts.join('；')}`
}

/** One line for the group overview; the detail panel shows the full lists. */
export function templatePolicySummary(policy?: AgentTemplatePolicy | null): string {
  const cleaned = cleanTemplatePolicy(policy)
  if (templatePolicyIsEmpty(cleaned)) return '不限'
  return [
    listSummary('环境模板', cleaned.allowedEnvironmentTemplates, cleaned.deniedEnvironmentTemplates),
    listSummary('中间件模板', cleaned.allowedMiddlewareTemplates, cleaned.deniedMiddlewareTemplates),
  ].join('；')
}
