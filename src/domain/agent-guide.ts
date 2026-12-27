import type { ResourceGroup } from '@/types/agent'

export interface AgentGuideStep {
  title: string
  description: string
}

export function agentGuideSteps(restricted = false): readonly AgentGuideStep[] {
  return [
    {
      title: '建资源组',
      description: '为相关应用创建资源组，填写名称和用途。',
    },
    {
      title: '添加成员',
      description: restricted
        ? '添加 Kubernetes 资源或自定义资源。受限工作空间不能绑定环境锚点。'
        : '把环境锚点、Kubernetes 资源或自定义资源加入组。',
    },
    {
      title: '检查状态',
      description: '查看资源组是否就绪，核对手动添加和自动纳入的成员。',
    },
  ]
}

export type AgentGuideAction = { type: 'create'; label: string } | { type: 'open'; label: string; group: ResourceGroup }

export interface AgentGuideState {
  /** The step the workspace is on right now. */
  current: number
  action: AgentGuideAction
  summary: string
}

export interface AgentGuideOptions {
  /** Namespace-grain workspaces cannot bind environment anchors. */
  restricted?: boolean
}

export function agentGuideState(groups: ResourceGroup[], options: AgentGuideOptions = {}): AgentGuideState {
  const first = groups[0]
  if (!first) {
    return {
      current: 0,
      action: { type: 'create', label: '新建资源组' },
      summary: '当前工作空间还没有资源组。请先创建一个资源组，再添加成员。',
    }
  }

  const ready = groups.filter((group) => group.status?.phase === 'Ready')
  const firstReady = ready[0]
  if (!firstReady) {
    return {
      current: 1,
      action: { type: 'open', label: '打开资源组，添加成员', group: first },
      summary: options.restricted
        ? `已有 ${groups.length} 个资源组，但还没有一个就绪。受限工作空间不能绑定环境锚点，可以添加 Kubernetes 资源或自定义资源。`
        : `已有 ${groups.length} 个资源组，但还没有一个就绪。请检查组成员和状态条件。`,
    }
  }

  const waiting = groups.length - ready.length
  return {
    current: 2,
    action: { type: 'open', label: '查看组成员', group: firstReady },
    summary: waiting ? `有 ${ready.length} 个资源组已就绪，另有 ${waiting} 个尚未就绪。` : `有 ${ready.length} 个资源组已就绪。`,
  }
}
