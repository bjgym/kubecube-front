import type { AgentEnvScope } from './context'
import type { EnvironmentFilter, EnvironmentTemplate, LLMProvider, MiddlewarePreset } from './types'

export interface EnvironmentListOptions {
  platformAdmin?: boolean
  /** List across namespaces; only a platform administrator can use this. */
  includeAllNamespaces?: boolean
  /** Drop tenant/project filters when listing across namespaces. */
  omitTenancyWhenAllNamespaces?: boolean
  includeDeleted?: boolean
}

export interface EnvironmentListRequest {
  filter: EnvironmentFilter
  enabled: boolean
}

/**
 * Builds the runtime-environment list request from the workspace scope.
 *
 * Non-platform administrators can only list their selected namespace: even when
 * the list's "include all namespaces" switch is on, that switch only applies to
 * platform administrators. Without a selected namespace such a request must not
 * be sent at all instead of asking the backend for cluster=... without namespace.
 */
export function environmentListRequest(scope: AgentEnvScope, options: EnvironmentListOptions = {}): EnvironmentListRequest {
  const allNamespaces = Boolean(options.platformAdmin && options.includeAllNamespaces)
  const includeTenancy = !(allNamespaces && options.omitTenancyWhenAllNamespaces)
  return {
    filter: {
      cluster: scope.cluster || undefined,
      namespace: allNamespaces ? undefined : scope.namespace || undefined,
      tenant: includeTenancy ? scope.tenant || undefined : undefined,
      project: includeTenancy ? scope.project || undefined : undefined,
      includeDeleted: options.includeDeleted,
    },
    enabled: Boolean(scope.cluster) && (Boolean(options.platformAdmin) || Boolean(scope.namespace)),
  }
}

export function cloneValue<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => cloneValue(item)) as T
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, cloneValue(item)])) as T
  }
  return value
}

export function cloneEnvironmentTemplate(template: EnvironmentTemplate): EnvironmentTemplate {
  return {
    ...template,
    runtime_resources: cloneValue(template.runtime_resources ?? {}),
    agent_cli_config: cloneValue(template.agent_cli_config ?? {}),
    env_schema: (template.env_schema ?? []).map((item) => ({ ...item })),
    ...(template.browser_spec !== undefined ? { browser_spec: cloneValue(template.browser_spec) } : {}),
    middleware_presets: (template.middleware_presets ?? []).map((preset) => clonePreset(preset)),
    ...(template.dynamic_middleware_policy !== undefined
      ? {
          dynamic_middleware_policy: {
            ...template.dynamic_middleware_policy,
            ...(template.dynamic_middleware_policy.allowed_templates !== undefined
              ? { allowed_templates: [...template.dynamic_middleware_policy.allowed_templates] }
              : {}),
          },
        }
      : {}),
    git_config: { ...template.git_config },
    bootstrap_hooks: {
      ...template.bootstrap_hooks,
      ...(template.bootstrap_hooks?.wait_tcp_targets !== undefined
        ? { wait_tcp_targets: [...template.bootstrap_hooks.wait_tcp_targets] }
        : {}),
      ...(template.bootstrap_hooks?.sql_scripts !== undefined
        ? { sql_scripts: template.bootstrap_hooks.sql_scripts.map((item) => ({ ...item })) }
        : {}),
    },
    network_policy_spec: {
      ...template.network_policy_spec,
      ...(template.network_policy_spec?.denied_cidrs !== undefined ? { denied_cidrs: [...template.network_policy_spec.denied_cidrs] } : {}),
      ...(template.network_policy_spec?.allowed_egress_cidrs !== undefined
        ? { allowed_egress_cidrs: [...template.network_policy_spec.allowed_egress_cidrs] }
        : {}),
      ...(template.network_policy_spec?.allowed_namespaces !== undefined
        ? { allowed_namespaces: [...template.network_policy_spec.allowed_namespaces] }
        : {}),
    },
  }
}

export function clonePreset(preset: MiddlewarePreset): MiddlewarePreset {
  return {
    ...preset,
    spec_override: cloneValue(preset.spec_override ?? {}),
  }
}

export function csv(value: string): string[] {
  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
}

export function lines(value: string): string[] {
  return value
    .split('\n')
    .map((item) => item.trim())
    .filter(Boolean)
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function llmProviderRouteLabel(provider: LLMProvider): string {
  const protocols = [provider.protocol, ...(provider.routes ?? []).filter((route) => route.enabled).map((route) => route.client_protocol)]
  return [...new Set(protocols)].join(' / ')
}
