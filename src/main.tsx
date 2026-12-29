import { msg } from '@/shell/i18n/messages'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Context } from '@deepseek-ai/cordis'
import { App } from './shell/app.tsx'
import { ActionsService } from './shell/actions-service.ts'
import { AuthService } from './shell/auth-service.ts'
import { FeatureService } from './shell/feature-service.ts'
import { HttpService } from './shell/http-service.ts'
import { I18nService } from './shell/i18n/i18n-service.ts'
import { PluginCenterService } from './shell/plugin-center.ts'
import { PluginManagerService, type DeclaredPlugin } from './shell/plugin-manager.ts'
import { PolicyService } from './shell/policy-service.ts'
import { RouterService } from './shell/router.ts'
import { RuntimePluginService } from './shell/runtime-plugins.ts'
import { ScopeService } from './shell/scope-service.ts'
import { ThemeService } from './shell/theme-service.ts'
import { UiService } from './shell/ui-service.ts'
import { agentenvPlugin } from './plugins/agentenv/index.tsx'
import { agentPlugin } from './plugins/agent/index.tsx'
import { authPlugin } from './plugins/auth/index.tsx'
import { auditPlugin } from './plugins/audit/index.tsx'
import { baselinePlugin } from './plugins/baseline/index.tsx'
import { consolePlugin } from './plugins/console.tsx'
import { cloudShellPlugin } from './plugins/cloudshell/index.tsx'
import { crdPlugin } from './plugins/crd/index.tsx'
import { headerPlugin } from './plugins/header/index.tsx'
import { helmPlugin } from './plugins/helm'
import { logseerPlugin } from './plugins/logseer/index.tsx'
import { monitoringPlugin } from './plugins/monitoring/index.tsx'
import { navPlugin } from './plugins/nav.tsx'
import { netmgmtPlugin } from './plugins/netmgmt/index.tsx'
import { openapiPlugin } from './plugins/openapi/index.tsx'
import { platformClusterPlugin } from './plugins/platform-cluster/index.tsx'
import { platformMcpPlugin } from './plugins/platform-mcp/index.tsx'
import { platformOrgPlugin } from './plugins/platform-org/index.tsx'
import { toolsPlugin } from './plugins/tools/index.tsx'
import { workspaceOverviewPlugin } from './plugins/workspace-overview/index.tsx'
import { workloadsPlugin } from './plugins/workloads/index.tsx'
import { yamlPlugin } from './plugins/yaml/index.tsx'

export const MANIFEST: DeclaredPlugin[] = [
  { name: 'kubecube-auth', label: '登录鉴权', plugin: authPlugin, core: true },
  { name: 'kubecube-header', label: '顶栏', plugin: headerPlugin, core: true },
  { name: 'kubecube-nav', label: '一级导航', plugin: navPlugin, core: true },
  { name: 'kubecube-console', label: '插件控制台', plugin: consolePlugin, core: true },
  { name: 'kubecube-workspace-overview', label: '空间总览', plugin: workspaceOverviewPlugin, core: true },
  { name: 'kubecube-platform-org', label: '组织管理', plugin: platformOrgPlugin, core: true },
  { name: 'kubecube-platform-cluster', label: '资源管理', plugin: platformClusterPlugin, core: true },
  { name: 'kubecube-workloads', label: '资源控制台', plugin: workloadsPlugin, core: true },
  { name: 'kubecube-monitoring', label: '监控告警', plugin: monitoringPlugin, feature: 'monitoring' },
  { name: 'kubecube-netmgmt', label: '网络管理', plugin: netmgmtPlugin, core: false, feature: 'netmgmt' },
  { name: 'kubecube-baseline', label: '应用交付', plugin: baselinePlugin, core: false, feature: 'agentenv' },
  { name: 'kubecube-helm', label: 'Helm 管理', plugin: helmPlugin },
  { name: 'kubecube-agentenv', label: '智能体环境', plugin: agentenvPlugin, core: false, feature: 'agentenv' },
  { name: 'kubecube-agent', label: '智能体申请中心', plugin: agentPlugin, core: false, feature: 'mcp' },
  { name: 'kubecube-logseer', label: '日志中心', plugin: logseerPlugin, feature: 'logseer' },
  { name: 'kubecube-audit', label: '操作审计', plugin: auditPlugin, feature: 'audit' },
  { name: 'kubecube-crd', label: '自定义资源', plugin: crdPlugin },
  { name: 'kubecube-yaml', label: 'YAML 编排', plugin: yamlPlugin },
  { name: 'kubecube-cloudshell', label: 'Cloud Shell', plugin: cloudShellPlugin },
  { name: 'kubecube-tools', label: '常用工具', plugin: toolsPlugin },
  { name: 'kubecube-openapi', label: '开放密钥', plugin: openapiPlugin },
  { name: 'kubecube-platform-mcp', label: '平台 MCP 与助手', plugin: platformMcpPlugin, core: true },
]

export async function boot(): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(class extends ThemeService {})
  await ctx.plugin(class extends I18nService {})
  await ctx.plugin(class extends RouterService {})
  await ctx.plugin(class extends PolicyService {})
  await ctx.plugin(class extends UiService {})
  await ctx.plugin(class extends HttpService {})
  await ctx.plugin(class extends AuthService {})
  await ctx.plugin(class extends FeatureService {})
  await ctx.plugin(class extends ScopeService {})
  await ctx.plugin(class extends ActionsService {})
  await ctx.plugin(class extends PluginManagerService {})
  await ctx.plugin(class extends RuntimePluginService {})
  await ctx.plugin(class extends PluginCenterService {})

  ctx.plugins.declare(MANIFEST)
  await ctx.plugins.mountAll()
  await ctx.runtimePlugins.restoreAll()

  window.__kubecube = {
    ctx,
    plugins: ctx.plugins,
    runtimePlugins: ctx.runtimePlugins,
  }
  return ctx
}

const root = document.getElementById('root')
if (root) {
  boot()
    .then((ctx) => {
      createRoot(root).render(
        <StrictMode>
          <App ctx={ctx} />
        </StrictMode>,
      )
    })
    .catch((error) => {
      root.textContent = msg('启动失败：{{0}}', error instanceof Error ? error.message : String(error))
    })
}
