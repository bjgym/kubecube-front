import { Context, Service } from '@deepseek-ai/cordis'
import type { PageRole } from '@/types/api'
import { baselinePolicies, type PagePolicy, type PolicyEntry } from '@/config/policy'
import { hasAnyRole, managerRoles } from '@/config/access'

export class PolicyService extends Service {
  static readonly provide = 'policy'

  private readonly entries: PolicyEntry[] = baselinePolicies.map((entry) => ({ ...entry }))
  private readonly dynamicEntries = new Set<PolicyEntry>()
  private readonly listeners = new Set<() => void>()
  private revision = 0

  constructor(ctx: Context) {
    super(ctx, 'policy')
  }

  register(prefix: string, policy: PagePolicy, match?: RegExp): () => void {
    const parameterizedMatch = match ?? (prefix.includes(':') ? patternToRegex(prefix) : undefined)
    const entry: PolicyEntry = {
      prefix: parameterizedMatch ? staticPrefix(prefix) : prefix,
      policy,
      match: parameterizedMatch,
    }
    this.dynamicEntries.add(entry)
    this.entries.unshift(entry)
    this.notify()
    const dispose = this.ctx.effect(() => () => {
      if (!this.dynamicEntries.has(entry)) return
      this.dynamicEntries.delete(entry)
      const index = this.entries.indexOf(entry)
      if (index >= 0) this.entries.splice(index, 1)
      this.notify()
    })
    return () => {
      void dispose()
    }
  }

  policyForPath(path: string): PagePolicy {
    let selected: PolicyEntry | undefined
    // Dynamic plugins register in mount order; longest prefix must win so a
    // later sibling such as /control/agent cannot shadow /control/agentenv.
    for (const entry of this.entries) {
      if (!path.startsWith(entry.prefix) || (entry.match && !entry.match.test(path))) continue
      if (!selected || entry.prefix.length > selected.prefix.length) selected = entry
    }
    return selected?.policy ?? {}
  }

  canAccessPath(path: string): boolean {
    const policy = this.policyForPath(path)
    const identities = this.ctx.root.auth?.identities
    if (policy.requiresManager && !hasAnyRole(identities, managerRoles)) return false
    if (policy.roles?.length && (!identities || !policy.roles.some((role: PageRole) => identities[role] === true))) {
      return false
    }
    const features = this.ctx.root.features
    if (policy.feature && !features?.[policy.feature]) return false
    if (policy.requireAuditEnabled && !features?.auditEnabled) return false
    return true
  }

  revisionValue(): number {
    return this.revision
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private notify(): void {
    this.revision += 1
    for (const listener of this.listeners) listener()
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    policy: PolicyService
  }
}

function staticPrefix(pattern: string): string {
  const index = pattern.indexOf('/:')
  return index < 0 ? pattern : pattern.slice(0, index) || '/'
}

function patternToRegex(pattern: string): RegExp {
  return new RegExp(
    `^${pattern
      .split('/')
      .map((segment) => (segment.startsWith(':') ? '[^/]+' : escapeRegex(segment)))
      .join('/')}$`,
  )
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
