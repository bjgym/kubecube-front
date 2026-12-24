import type { EnvironmentTemplate, LLMProvider, MiddlewarePreset } from './types'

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
    ...(template.toolchain !== undefined
      ? { toolchain: { enabled: template.toolchain.enabled, tools: { ...template.toolchain.tools } } }
      : {}),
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
