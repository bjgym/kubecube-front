import type { Context, Plugin } from '@deepseek-ai/cordis'
import { Alert } from 'antd'
import { Bot } from 'lucide-react'
import { useMemo } from 'react'
import { AgentEnvConsole } from './AgentEnvConsole'
import { AgentEnvApi } from './domain/api'
import { useAuthState } from '@/shell/auth-service'
import { useScopeState } from '@/shell/scope-service'
import { NavItem } from '../shared'

export const AGENTENV_PATH = '/control/agentenv'

export function AgentEnvStandalonePage({ ctx }: { ctx: Context }) {
  const auth = useAuthState()
  const scope = useScopeState()
  const api = useMemo(
    () =>
      new AgentEnvApi('/api/v1/agentenv', {
        onUnauthorized: () => ctx.auth.handleUnauthorized(),
      }),
    [ctx],
  )
  if (!scope.cluster) {
    return <Alert type="warning" showIcon title="请先选择集群" description="智能体环境控制台需要明确的目标集群。" />
  }
  return (
    <AgentEnvConsole
      api={api}
      platformAdmin={Boolean(auth.identities.platformAdmin)}
      scope={{
        cluster: scope.cluster,
        namespace: scope.namespace,
        tenant: scope.tenant,
        project: scope.project,
      }}
    />
  )
}

export const agentenvPlugin: Plugin.Object<void> = {
  name: 'kubecube-agentenv',
  inject: ['ui', 'auth', 'scope', 'router', 'policy'],
  apply(ctx: Context) {
    ctx.ui.place('nav.menu', {
      id: 'ctrl-agentenv',
      order: 92,
      area: 'control',
      label: '智能体环境',
      path: AGENTENV_PATH,
      component: (navProps) => <NavItem navProps={navProps} path={AGENTENV_PATH} label="智能体环境" icon={Bot} />,
    })

    ctx.ui.place('page', {
      id: 'agentenv-page',
      order: 92,
      path: AGENTENV_PATH,
      area: 'control',
      label: '智能体环境',
      showScope: true,
      policy: { feature: 'agentenv' },
      component: () => <AgentEnvStandalonePage ctx={ctx} />,
    })
  },
}
