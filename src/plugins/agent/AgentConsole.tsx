import { useQuery } from '@tanstack/react-query'
import { Alert, Segmented, Typography } from 'antd'
import { useState } from 'react'
import type { AgentApi } from '@/api/agent'
import type { ResourceGroup } from '@/types/agent'
import { ChangeRequestsView } from './views/ChangeRequestsView'
import { PermissionsView } from './views/PermissionsView'
import { RequestsView } from './views/RequestsView'
import { ResourceGroupsView } from './views/ResourceGroupsView'
import { SessionsView } from './views/SessionsView'

export type AgentTab = 'groups' | 'sessions' | 'permissions' | 'changes' | 'requests'

const tabs: Array<{ value: AgentTab; label: string }> = [
  { value: 'groups', label: '资源组' },
  { value: 'sessions', label: '会话' },
  { value: 'permissions', label: '授权' },
  { value: 'changes', label: '变更单' },
  { value: 'requests', label: '请求中心' },
]

/** The workspace the centre acts on: the selected cluster and namespace, plus
 * the lists the create dialogs offer. They come from ScopeService so an operator
 * creates groups where they are actually working. */
export interface AgentScope {
  cluster: string
  namespace: string
  clusters: Array<{ value: string; label: string }>
  namespaces: string[]
}

/** MCP 申请中心：资源组 → 会话 → 授权 → 变更单 → 请求中心的五个人工面。 */
export function AgentConsole({ api, scope }: { api: AgentApi; scope: AgentScope }) {
  const [activeTab, setActiveTab] = useState<AgentTab>('groups')
  const [selectedGroup, setSelectedGroup] = useState<ResourceGroup | null>(null)

  const groups = useQuery({
    queryKey: ['agent', 'groups', scope.namespace],
    queryFn: () => api.listResourceGroups(scope.namespace),
  })
  const activeGroup = selectedGroup && groups.data?.items.find((group) => group.metadata.name === selectedGroup.metadata.name)

  const openGroup = (group: ResourceGroup) => {
    setSelectedGroup(group)
    setActiveTab('sessions')
  }

  return (
    <section data-testid="agent-console">
      <div className="mb-4">
        <Typography.Title level={4} className="!mb-1">
          智能体申请中心
        </Typography.Title>
        <Typography.Text type="secondary">
          AI 会话的平台面：声明资源组、审查会话与授权、审批沙箱产出的变更单。当前工作空间{' '}
          <Typography.Text code>{scope.cluster}</Typography.Text>
          <span className="text-gray-500"> / </span>
          <Typography.Text code>{scope.namespace}</Typography.Text>。
        </Typography.Text>
      </div>
      <Segmented block value={activeTab} options={tabs} onChange={(value) => setActiveTab(value as AgentTab)} className="mb-4" />
      {activeTab === 'groups' ? <ResourceGroupsView api={api} scope={scope} onOpenGroup={openGroup} /> : null}
      {activeTab === 'sessions' ? (
        activeGroup ? (
          <SessionsView api={api} group={activeGroup} />
        ) : (
          <Alert
            type="info"
            showIcon
            title="请先选择资源组"
            description="会话挂在资源组下；在「资源组」页签点击一个资源组进入它的会话列表。"
          />
        )
      ) : null}
      {activeTab === 'permissions' ? <PermissionsView api={api} scope={scope} /> : null}
      {activeTab === 'changes' ? <ChangeRequestsView api={api} /> : null}
      {activeTab === 'requests' ? <RequestsView api={api} /> : null}
    </section>
  )
}
