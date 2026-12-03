import { Alert, Segmented, Space, Tag, Typography } from 'antd'
import { useState } from 'react'
import { AgentEnvContextStore } from './domain/context'
import type { AgentEnvScope, AgentEnvContext as AgentEnvContextValue } from './domain/context'
import type { AgentEnvApi } from './domain/api'
import { CredentialsView } from './views/CredentialsView'
import { EnvTemplatesView } from './views/EnvTemplatesView'
import { EnvironmentsView } from './views/EnvironmentsView'
import { GatewaysView } from './views/GatewaysView'
import { MiddlewareView } from './views/MiddlewareView'
import { RunsView } from './views/RunsView'
import './agentenv.css'

export type AgentEnvTab = 'environments' | 'templates' | 'middlewares' | 'gateways' | 'credentials' | 'runs'

const tabs: Array<{ value: AgentEnvTab; label: string }> = [
  { value: 'environments', label: '环境实例' },
  { value: 'templates', label: '环境模板' },
  { value: 'middlewares', label: '中间件中心' },
  { value: 'gateways', label: '网关与路由' },
  { value: 'credentials', label: 'MCP 与模型凭据' },
  { value: 'runs', label: 'E2E 执行记录' },
]

export function AgentEnvConsole({
  api,
  scope,
  platformAdmin = false,
}: {
  api: AgentEnvApi
  scope: AgentEnvScope
  platformAdmin?: boolean
}) {
  const [activeTab, setActiveTab] = useState<AgentEnvTab>('environments')
  const [selectedEnvId, setSelectedEnvId] = useState('')
  const context: AgentEnvContextValue = { api, scope, platformAdmin }

  return (
    <AgentEnvContextStore.Provider value={context}>
      <section className="agentenv-console" data-testid="agentenv-console">
        <div className="agentenv-console-heading">
          <div>
            <Typography.Title level={4} className="!mb-1">
              智能体环境控制台
            </Typography.Title>
            <Space size={[6, 6]} wrap>
              <Tag>集群 {scope.cluster || '未选择'}</Tag>
              {scope.namespace ? <Tag>空间 {scope.namespace}</Tag> : null}
              {scope.tenant ? <Tag>租户 {scope.tenant}</Tag> : null}
              {scope.project ? <Tag>项目 {scope.project}</Tag> : null}
            </Space>
          </div>
          <Typography.Text type="secondary">同源 API {api.base}</Typography.Text>
        </div>

        {!scope.cluster ? (
          <Alert
            type="warning"
            showIcon
            title="请先选择集群"
            description="智能体环境需要明确的目标集群；选择集群后可管理环境、模板、中间件、网关和凭据。"
            className="mb-4"
          />
        ) : null}

        <Segmented block value={activeTab} options={tabs} onChange={(value) => setActiveTab(value as AgentEnvTab)} className="mb-4" />

        {activeTab === 'environments' ? (
          <EnvironmentsView
            context={context}
            selectedEnvId={selectedEnvId}
            onSelectEnvironment={setSelectedEnvId}
            onOpenCredentials={(envId) => {
              setSelectedEnvId(envId)
              setActiveTab('credentials')
            }}
            onOpenRuns={(envId) => {
              setSelectedEnvId(envId)
              setActiveTab('runs')
            }}
          />
        ) : null}
        {activeTab === 'templates' ? <EnvTemplatesView context={context} /> : null}
        {activeTab === 'middlewares' ? <MiddlewareView context={context} /> : null}
        {activeTab === 'gateways' ? <GatewaysView context={context} /> : null}
        {activeTab === 'credentials' ? (
          <CredentialsView context={context} selectedEnvId={selectedEnvId} onSelectEnvironment={setSelectedEnvId} />
        ) : null}
        {activeTab === 'runs' ? <RunsView context={context} selectedEnvId={selectedEnvId} onSelectEnvironment={setSelectedEnvId} /> : null}
      </section>
    </AgentEnvContextStore.Provider>
  )
}
