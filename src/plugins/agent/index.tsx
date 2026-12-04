import type { Context, Plugin } from '@deepseek-ai/cordis'
import { ShieldCheck } from 'lucide-react'
import { AgentConsole } from './AgentConsole'
import { agentApi } from '@/api/agent'
import { NavItem } from '../shared'

export const AGENT_PATH = '/control/agent'

export const agentPlugin: Plugin.Object<void> = {
  name: 'kubecube-agent',
  inject: ['ui', 'router', 'policy'],
  apply(ctx: Context) {
    ctx.ui.place('nav.menu', {
      id: 'ctrl-agent',
      order: 91,
      area: 'control',
      label: '智能体申请中心',
      path: AGENT_PATH,
      component: (navProps) => <NavItem navProps={navProps} path={AGENT_PATH} label="智能体申请中心" icon={ShieldCheck} />,
    })

    ctx.ui.place('page', {
      id: 'agent-page',
      order: 91,
      path: AGENT_PATH,
      area: 'control',
      label: '智能体申请中心',
      policy: { feature: 'mcp', requiresManager: true },
      component: () => <AgentConsole api={agentApi} />,
    })
  },
}
