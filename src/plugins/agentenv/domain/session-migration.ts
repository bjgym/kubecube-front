import type { AgentScope } from '@/plugins/agent/scope'
import type { AgentTargetObject, AgentTool } from '@/types/agent'
import type { AgentEnvironmentCapability } from '@/types/agent-session-unified'
import type { AgentAccessMigration } from '@/domain/agent-session-unified'
import type { AgentEnvContext } from './context'
import type { EnvironmentInstance, MCPGatewayToken } from './types'

/** A capability alone would also enable siblings such as process_stop for a process_list token. */
const singleToolCapability = {
  env_describe: 'status',
  env_endpoints: 'access',
  env_reset: 'reset',
  shell_exec: 'shell',
  process_start: 'process',
  process_list: 'process',
  process_stop: 'process',
  service_logs: 'process',
  file_list: 'file_read',
  file_read: 'file_read',
  file_write: 'file_write',
  browser_navigate: 'browser',
  browser_click: 'browser',
  browser_type: 'browser',
  browser_snapshot: 'browser',
  browser_screenshot: 'browser',
  browser_console: 'browser',
  browser_network: 'browser',
  browser_eval: 'browser',
  middleware_status: 'middleware_status',
  middleware_query: 'middleware_query',
  middleware_reset_seed: 'reset',
} satisfies Partial<Record<AgentTool, AgentEnvironmentCapability>>

export const singleEnvironmentTools = Object.keys(singleToolCapability) as (keyof typeof singleToolCapability)[]

export function migrateEnvironmentAccess(env: EnvironmentInstance, allowed: readonly string[]): AgentAccessMigration {
  // Empty meant all 22 tools in the original single-environment catalogue, not the larger gateway catalogue.
  const tools = singleEnvironmentTools.filter((tool) => !allowed.length || allowed.includes(tool))
  if (!env.group_uid) {
    // Preserve an unrecognised explicit grant as unavailable. An empty gateway list
    // denotes a legacy unrestricted PAT when choosing migration options.
    return { kind: 'gateway', gateway: { scope: 'env', environmentID: env.id, tools: allowed.length ? [...new Set(allowed)] : tools } }
  }
  return {
    kind: 'environment',
    tools,
    environmentCapabilities: [...new Set(tools.map((tool) => singleToolCapability[tool]))],
  }
}

export function migrateGatewayAccess(token: MCPGatewayToken): AgentAccessMigration {
  return {
    kind: 'gateway',
    gateway: {
      scope: token.scope_type,
      ...(token.scope_type === 'env' ? { environmentID: token.env_id } : {}),
      tools: [...new Set(token.allowed_tools || [])],
    },
  }
}

/**
 * The session wizard scope projected from the agentenv workspace.
 *
 * A migration entry names the one environment it is rebuilding; the wizard
 * therefore uses that environment's cluster and namespace while keeping the
 * operator's tenant/project choices for project- or tenant-scoped sessions.
 */
export function migrationWizardScope(context: AgentEnvContext, env?: EnvironmentInstance): AgentScope {
  return {
    cluster: env?.cluster || context.scope.cluster,
    namespace: env?.namespace || context.scope.namespace,
    tenant: context.scope.tenant,
    project: context.scope.project,
    allNamespaces: Boolean(context.scope.allNamespaces),
    clusters: [{ value: context.scope.cluster, label: context.scope.cluster }],
    namespaces: context.scope.namespaces?.length ? context.scope.namespaces : context.scope.namespace ? [context.scope.namespace] : [],
    tenants: context.scope.tenants,
    projects: context.scope.projects,
    restricted: Boolean(context.restricted),
  }
}

/** The single environment selection a migration wizard starts from. */
export function environmentSelection(env: EnvironmentInstance): AgentTargetObject[] {
  return [
    {
      apiVersion: 'app.kubecube.io/v1',
      kind: 'AgentEnvironment',
      name: env.id,
      namespace: env.namespace,
      ...(env.anchor_uid || env.uid ? { uid: env.anchor_uid || env.uid } : {}),
    },
  ]
}
