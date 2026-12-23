import { Alert } from 'antd'
import { useState } from 'react'
import { AgentEnvContextStore } from './domain/context'
import type { AgentEnvScope, AgentEnvContext as AgentEnvContextValue } from './domain/context'
import type { AgentEnvApi } from './domain/api'
import { AIEnvironmentsView } from './views/AIEnvironmentsView'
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
  | 'ai-environments'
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
  restricted = false,
  currentUser = '',
  activeView,
  onNavigate,
  search = '',
  onOpenGroup,
}: {
  api: AgentEnvApi
  scope: AgentEnvScope
  platformAdmin?: boolean
  restricted?: boolean
  currentUser?: string
  activeView: AgentEnvView
  onNavigate: (view: AgentEnvView) => void
  /** The page query, so a deep link from a resource group can be read here and not in the router. */
  search?: string
  /** Opens the resource group a deep link came from, on the group's own page. */
  onOpenGroup?: (link: { cluster: string; namespace: string; name: string }) => void
}) {
  const [selectedEnvId, setSelectedEnvId] = useState('')
  const context: AgentEnvContextValue = { api, scope, platformAdmin, restricted, currentUser }

  return (
    <AgentEnvContextStore.Provider value={context}>
      <section className="grid gap-4" data-testid="agentenv-console">
        {!scope.cluster && activeView !== 'tool-source' ? (
          <Alert
            type="warning"
            showIcon
            title="请先选择集群"
            description="智能体环境需要明确的目标集群；选择集群后可管理环境、模板、中间件、网关和凭据。"
            className="mb-4"
          />
        ) : null}

        {activeView === 'environments' ? (
          <EnvironmentsView
            context={context}
            selectedEnvId={selectedEnvId}
            onSelectEnvironment={setSelectedEnvId}
            onOpenCredentials={(envId) => {
              setSelectedEnvId(envId)
              onNavigate('credentials')
            }}
            onOpenRuns={(envId) => {
              setSelectedEnvId(envId)
              onNavigate('runs')
            }}
          />
        ) : null}
        {activeView === 'ai-environments' ? <AIEnvironmentsView context={context} search={search} onOpenGroup={onOpenGroup} /> : null}
        {activeView === 'templates' ? <EnvTemplatesView context={context} /> : null}
        {activeView === 'tool-source' ? <ToolSourceView context={context} /> : null}
        {activeView === 'middleware-templates' ? (
          <MiddlewareTemplatesView context={context} onDeployed={() => onNavigate('middleware-instances')} />
        ) : null}
        {activeView === 'middleware-instances' ? <MiddlewareInstancesView context={context} /> : null}
        {activeView === 'gateways' ? <GatewaysView context={context} /> : null}
        {activeView === 'llm' ? (
          <LLMConfigView context={context} selectedEnvId={selectedEnvId} onSelectEnvironment={setSelectedEnvId} />
        ) : null}
        {activeView === 'credentials' ? (
          <CredentialsView context={context} selectedEnvId={selectedEnvId} onSelectEnvironment={setSelectedEnvId} />
        ) : null}
        {activeView === 'runs' ? <RunsView context={context} selectedEnvId={selectedEnvId} onSelectEnvironment={setSelectedEnvId} /> : null}
      </section>
    </AgentEnvContextStore.Provider>
  )
}
