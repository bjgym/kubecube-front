import { useMessage } from '@/shell/i18n/messages'
import { Alert } from 'antd'
import { AgentEnvContextStore } from './domain/context'
import type { AgentEnvScope, AgentEnvContext as AgentEnvContextValue } from './domain/context'
import type { AgentEnvApi } from './domain/api'
import { CredentialsView } from './views/CredentialsView'
import { EnvTemplatesView } from './views/EnvTemplatesView'
import { EnvironmentsView } from './views/EnvironmentsView'
import { GatewaysView } from './views/GatewaysView'
import { LLMConfigView } from './views/LLMConfigView'
import { MiddlewareInstancesView, MiddlewareTemplatesView } from './views/MiddlewareView'
import { RunsView } from './views/RunsView'
import { ToolSourceView } from './views/ToolSourceView'
import './agentenv.css'

export type AgentEnvView =
  | 'environments'
  | 'templates'
  | 'tool-source'
  | 'middleware-templates'
  | 'middleware-instances'
  | 'gateways'
  | 'llm'
  | 'credentials'
  | 'runs'

export function AgentEnvConsole({
  api,
  scope,
  platformAdmin = false,
  tenantAdmin = false,
  projectAdmin = false,
  restricted = false,
  currentUser = '',
  activeView,
  onNavigate,
  search = '',
}: {
  api: AgentEnvApi
  scope: AgentEnvScope
  platformAdmin?: boolean
  tenantAdmin?: boolean
  projectAdmin?: boolean
  restricted?: boolean
  currentUser?: string
  activeView: AgentEnvView
  onNavigate: (view: AgentEnvView, envId?: string) => void
  /** The current page query, including the selected runtime if present. */
  search?: string
}) {
  const msg = useMessage()

  const selectedEnvId = new URLSearchParams(search).get('envId') || ''
  const setSelectedEnvId = (envId: string) => onNavigate(activeView, envId)
  const context: AgentEnvContextValue = { api, scope, platformAdmin, tenantAdmin, projectAdmin, restricted, currentUser }

  return (
    <AgentEnvContextStore.Provider value={context}>
      <section className="grid min-w-0 grid-cols-1 gap-4" data-testid="agentenv-console">
        {!scope.cluster && activeView !== 'tool-source' && activeView !== 'llm' ? (
          <Alert
            type="warning"
            showIcon
            title={msg('请先选择集群')}
            description={msg('智能体环境需要明确的目标集群；选择集群后可管理环境、模板、中间件、网关和凭据。')}
            className="mb-4"
          />
        ) : null}

        {activeView === 'environments' ? (
          <EnvironmentsView
            key={JSON.stringify([scope.tenant, scope.project, scope.cluster, scope.namespace, scope.allNamespaces])}
            context={context}
            selectedEnvId={selectedEnvId}
            onSelectEnvironment={setSelectedEnvId}
            onOpenCredentials={(envId) => onNavigate('credentials', envId)}
            onOpenModels={(envId) => onNavigate('llm', envId)}
            onOpenRuns={(envId) => onNavigate('runs', envId)}
          />
        ) : null}
        {activeView === 'templates' ? (
          <EnvTemplatesView context={context} initialTab={new URLSearchParams(search).get('tab') === 'images' ? 'images' : 'templates'} />
        ) : null}
        {activeView === 'tool-source' ? <ToolSourceView context={context} /> : null}
        {activeView === 'middleware-templates' ? (
          <MiddlewareTemplatesView context={context} onDeployed={() => onNavigate('middleware-instances')} />
        ) : null}
        {activeView === 'middleware-instances' ? <MiddlewareInstancesView context={context} /> : null}
        {activeView === 'gateways' ? <GatewaysView context={context} /> : null}
        {activeView === 'llm' ? (
          <LLMConfigView key={selectedEnvId} context={context} selectedEnvId={selectedEnvId} onSelectEnvironment={setSelectedEnvId} />
        ) : null}
        {activeView === 'credentials' ? (
          <CredentialsView key={selectedEnvId} context={context} selectedEnvId={selectedEnvId} onSelectEnvironment={setSelectedEnvId} />
        ) : null}
        {activeView === 'runs' ? (
          <RunsView
            key={JSON.stringify([currentUser, scope.tenant, scope.project, scope.cluster, scope.namespace, selectedEnvId])}
            context={context}
            selectedEnvId={selectedEnvId}
            onSelectEnvironment={setSelectedEnvId}
          />
        ) : null}
      </section>
    </AgentEnvContextStore.Provider>
  )
}
