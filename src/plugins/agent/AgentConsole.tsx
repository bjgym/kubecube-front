import { useQuery } from '@tanstack/react-query'
import { Alert, Segmented, Space, Typography } from 'antd'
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

/** MCP 申请中心：资源组 → 会话 → 授权 → 变更单 → 请求中心的五个人工面。 */
export function AgentConsole({ api }: { api: AgentApi }) {
  const [activeTab, setActiveTab] = useState<AgentTab>('groups')
  const [selectedGroup, setSelectedGroup] = useState<ResourceGroup | null>(null)

  const groups = useQuery({ queryKey: ['agent', 'groups'], queryFn: () => api.listResourceGroups() })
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
          AI 会话的平台面：声明资源组、审查会话与授权、审批沙箱产出的变更单。变更单与权限申请的审批都在这里完成。
        </Typography.Text>
      </div>
      <Segmented block value={activeTab} options={tabs} onChange={(value) => setActiveTab(value as AgentTab)} className="mb-4" />
      {activeTab === 'groups' ? <ResourceGroupsView api={api} onOpenGroup={openGroup} /> : null}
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
      {activeTab === 'permissions' ? <PermissionsView api={api} /> : null}
      {activeTab === 'changes' ? <ChangeRequestsView api={api} /> : null}
      {activeTab === 'requests' ? (
        <Space direction="vertical" className="w-full">
          <RequestsView api={api} />
        </Space>
      ) : null}
    </section>
  )
}
