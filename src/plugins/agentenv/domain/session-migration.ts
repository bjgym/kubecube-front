import type { AgentScope } from '@/plugins/agent/scope'
import type { AgentTargetObject } from '@/types/agent'
import type { AgentEnvContext } from './context'
import type { EnvironmentInstance } from './types'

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
    },
  ]
}
