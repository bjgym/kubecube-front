import type { ResourceGroup } from '@/types/agent'

export interface AgentGuideStep {
  title: string
  description: string
}

/** The four steps that turn a normal workspace into an AI-usable, controlled scope. */
export const AGENT_GUIDE_STEPS: readonly AgentGuideStep[] = [
  {
    title: '建资源组',
    description: '把同一件事相关的应用放在一个组里。',
  },
  {
    title: '添加成员',
    description: '把已有对象加入组；组就绪后 AI 才能读取。',
  },
  {
    title: '建会话并接入 AI',
    description: '创建会话，就绪后按向导获取令牌并接入 Claude Code 或 Codex。',
  },
  {
    title: '按需授权与审批',
    description: '在会话中追加额外读取范围；权限申请和沙箱改动在这里审批。',
  },
]

/**
 * The three steps a namespace-grain workspace actually has.
 *
 * Grain supports resource groups, declared members and readonly sessions; it
 * has no authorizations, no permission requests and no change approvals, so
 * the guide must not show a step that promises them. The step count matches
 * the `current` states the guide can reach, so the last step is the one the
 * workspace finishes on.
 */
export const AGENT_GUIDE_STEPS_GRAIN: readonly AgentGuideStep[] = [
  {
    title: '建资源组',
    description: '在受限工作空间里新建资源组，圈定只读会话可以读取的应用。',
  },
  {
    title: '添加成员',
    description: '把已有对象加入组；组就绪后 AI 才能读取。',
  },
  {
    title: '建只读会话并接入 AI',
    description: '创建只读会话，就绪后按向导获取令牌并接入 Claude Code 或 Codex。',
  },
]

export function agentGuideSteps(restricted = false): readonly AgentGuideStep[] {
  return restricted ? AGENT_GUIDE_STEPS_GRAIN : AGENT_GUIDE_STEPS
}

export type AgentGuideAction = { type: 'create'; label: string } | { type: 'open'; label: string; group: ResourceGroup }

export interface AgentGuideState {
  /** The step the workspace is on right now. */
  current: number
  action: AgentGuideAction
  summary: string
}

export interface AgentGuideOptions {
  /** A namespace-grain workspace runs a readonly three-step flow. */
  restricted?: boolean
}

/**
 * Where the workspace is in its setup flow, and the action that moves it.
 *
 * The guide deliberately reads the resource groups one at a time instead of
 * counting sessions: a group with no members cannot be used yet, and a ready
 * group is the place from which a session is created. The final step is
 * conditional — it appears when the AI files a request or a change — so the
 * guide never claims it is waiting for a normal setup to finish it. A grain
 * workspace runs the same states against its three-step readonly flow, which
 * has no authorization or approval step.
 */
export function agentGuideState(groups: ResourceGroup[], options: AgentGuideOptions = {}): AgentGuideState {
  const restricted = options.restricted === true
  const ready = groups.filter((group) => group.status?.phase === 'Ready')
  const needsMembers = groups.filter((group) => group.status?.phase !== 'Ready')

  if (!groups.length) {
    return {
      current: 0,
      action: { type: 'create', label: '新建资源组' },
      summary: restricted
        ? '当前工作空间还没有资源组。先创建一个资源组，把要交给只读会话读取的应用圈在一起。'
        : '当前工作空间还没有资源组。先创建一个资源组，把要交给 AI 使用的应用圈在一起。',
    }
  }

  if (!ready.length) {
    return {
      current: 1,
      action: { type: 'open', label: '打开资源组，添加成员', group: needsMembers[0] ?? groups[0]! },
      summary: `已有 ${groups.length} 个资源组，但还没有一个就绪。打开一个资源组，添加一个成员后它就会就绪。`,
    }
  }

  const waiting = needsMembers.length
  return {
    current: 2,
    action: { type: 'open', label: restricted ? '打开资源组，创建只读会话' : '打开资源组，创建会话', group: ready[0]! },
    summary:
      waiting > 0
        ? `有 ${ready.length} 个资源组已就绪，另有 ${waiting} 个仍需添加成员。打开已就绪的资源组，创建${
            restricted ? '只读' : ''
          }会话并接入 AI。`
        : `有 ${ready.length} 个资源组已就绪。打开一个资源组，创建${restricted ? '只读' : ''}会话并接入 AI。`,
  }
}
