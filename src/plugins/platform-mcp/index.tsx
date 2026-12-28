import { msg, useMessage } from '@/shell/i18n/messages'
import type { Context, Plugin } from '@deepseek-ai/cordis'
import { Button } from 'antd'
import { PlugZap } from 'lucide-react'
import { NavItem } from '../shared'
import { PlatformMcpApi } from './domain/api'
import { PlatformMcpClient } from './domain/client'
import { AssistantRuntime, createAssistantPlanner } from './domain/runtime'
import { createPlatformMcpTransport } from './domain/transport'
import type { PlatformMcpPageContext } from './domain/types'
import { PLATFORM_MCP_PAGE_PATH } from './paths'
import { PlatformAssistant } from './views/PlatformAssistant'
import { PlatformMcpPage } from './views/PlatformMcpPage'

function pageContextOf(ctx: Context): PlatformMcpPageContext {
  const location = ctx.router.list()
  const scope = ctx.scope.list()
  return {
    route: `${location.path}${location.query}`,
    cluster: scope.cluster || undefined,
    tenant: scope.tenant || undefined,
    project: scope.project || undefined,
    namespace: scope.allNamespaces ? undefined : scope.namespace || undefined,
  }
}

function AccountEntry({ ctx, close }: { ctx: Context; close: () => void }) {
  const msg = useMessage()

  return (
    <Button
      type="text"
      block
      className="!justify-start"
      icon={<PlugZap size={14} />}
      onClick={() => {
        close()
        void ctx.router.navigate(PLATFORM_MCP_PAGE_PATH)
      }}
    >
      {msg('平台 MCP 授权')}
    </Button>
  )
}

export const platformMcpPlugin: Plugin.Object<void> = {
  name: 'kubecube-platform-mcp',
  inject: ['ui', 'router', 'scope', 'auth', 'policy'],
  apply(ctx: Context) {
    const transport = createPlatformMcpTransport({ onUnauthorized: () => ctx.auth.handleUnauthorized() })
    const api = new PlatformMcpApi(transport)
    const client = new PlatformMcpClient({ transport, pageContext: () => pageContextOf(ctx) })
    // The user-level runtime plans; this plugin still executes, confirms and
    // navigates. It shares the same cookie transport, so no credential is ever
    // handed to it and no resource session token can reach this surface.
    const runtime = new AssistantRuntime(transport)
    const planner = createAssistantPlanner({ runtime, pageContext: () => pageContextOf(ctx) })

    ctx.ui.place('floating', {
      id: 'platform-assistant',
      order: 5,
      component: () => <PlatformAssistant ctx={ctx} client={client} planner={planner} runtime={runtime} />,
    })

    ctx.ui.place('header.account-menu', {
      id: 'platform-mcp-account-entry',
      order: 20,
      component: ({ close }) => <AccountEntry ctx={ctx} close={close} />,
    })

    ctx.ui.place('nav.settings', {
      id: 'platform-mcp-settings-entry',
      order: 20,
      path: PLATFORM_MCP_PAGE_PATH,
      label: 'MCP 接入',
      component: (navProps) => (
        <NavItem navProps={navProps} path={PLATFORM_MCP_PAGE_PATH} label={msg('MCP 接入 · 平台自动化')} icon={PlugZap} />
      ),
    })

    ctx.ui.place('page', {
      id: 'platform-mcp-page',
      order: 40,
      path: PLATFORM_MCP_PAGE_PATH,
      area: 'settings',
      label: '平台 MCP 授权',
      component: () => <PlatformMcpPage ctx={ctx} api={api} />,
    })
  },
}
