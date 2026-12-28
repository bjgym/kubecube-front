import { msg } from '@/shell/i18n/messages'
import type { Context, Plugin } from '@deepseek-ai/cordis'
import { Bell, Gauge, RadioTower } from 'lucide-react'
import { NavGroup, NavItem } from '../shared'
import { AlertmanagerConfigPage } from './AlertmanagerPage'
import { AlertRuleEditorPage, AlertRuleListPage } from './AlertRulePage'
import { ComponentMonitorPage } from './ComponentMonitorPage'
import { DashboardPage } from './DashboardPage'

export const monitoringPlugin: Plugin.Object<void> = {
  name: 'kubecube-monitoring',
  inject: ['ui', 'scope', 'router'],
  apply(ctx: Context) {
    ctx.ui.place('nav.menu', {
      id: 'ctrl-monitor-dashboard',
      order: 10,
      area: 'control',
      label: '资源监控',
      path: '/control/dashboard',
      component: (navProps) => <NavItem navProps={navProps} path="/control/dashboard" label={msg('资源监控')} icon={Gauge} />,
    })
    ctx.ui.place('nav.menu', {
      id: 'ctrl-alert-group',
      order: 85,
      area: 'control',
      component: (navProps) => <NavGroup navProps={navProps} label={msg('告警管理')} icon={Bell} />,
    })
    ctx.ui.place('nav.menu', {
      id: 'ctrl-prometheus-rule',
      order: 85,
      area: 'control',
      parentId: 'ctrl-alert-group',
      label: '告警规则',
      path: '/control/PrometheusRule/list',
      component: (navProps) => <NavItem navProps={navProps} path="/control/PrometheusRule/list" label={msg('告警规则')} icon={Bell} />,
    })
    ctx.ui.place('nav.menu', {
      id: 'ctrl-alertmanager',
      order: 85,
      area: 'control',
      parentId: 'ctrl-alert-group',
      label: '告警策略组',
      path: '/control/AlertmanagerConfig/list',
      component: (navProps) => (
        <NavItem navProps={navProps} path="/control/AlertmanagerConfig/list" label={msg('告警策略组')} icon={Bell} />
      ),
    })
    ctx.ui.place('nav.menu', {
      id: 'platform-component-monitor',
      order: 40,
      area: 'platform',
      label: '组件监控',
      path: '/platform/monitor/list',
      component: (navProps) => <NavItem navProps={navProps} path="/platform/monitor/list" label={msg('组件监控')} icon={RadioTower} />,
    })
    ctx.ui.place('nav.menu', {
      id: 'platform-alert-group',
      order: 50,
      area: 'platform',
      component: (navProps) => <NavGroup navProps={navProps} label={msg('告警管理')} icon={Bell} />,
    })
    ctx.ui.place('nav.menu', {
      id: 'platform-prometheus-rule',
      order: 50,
      area: 'platform',
      parentId: 'platform-alert-group',
      label: '全局告警规则',
      path: '/platform/PrometheusRule/list',
      component: (navProps) => <NavItem navProps={navProps} path="/platform/PrometheusRule/list" label={msg('全局告警规则')} icon={Bell} />,
    })
    ctx.ui.place('nav.menu', {
      id: 'platform-alertmanager',
      order: 50,
      area: 'platform',
      parentId: 'platform-alert-group',
      label: '全局告警配置',
      path: '/platform/AlertmanagerConfig',
      component: (navProps) => <NavItem navProps={navProps} path="/platform/AlertmanagerConfig" label={msg('全局告警配置')} icon={Bell} />,
    })

    // The old console's landing page for the resource area, and the old
    // per-dashboard component view that the console has not grown yet. Bookmark
    // and doc links point at both.
    ctx.router.registerRedirect('/control', '/control/dashboard')
    ctx.router.registerRedirect('/platform/monitor/:dashboard', '/platform/monitor/list')
    ctx.router.registerRedirect('/platform/monitor', '/platform/monitor/list')
    ctx.router.registerRedirect('/control/PrometheusRule', '/control/PrometheusRule/list')
    ctx.router.registerRedirect('/control/AlertmanagerConfig', '/control/AlertmanagerConfig/list')
    ctx.router.registerRedirect('/platform/PrometheusRule', '/platform/PrometheusRule/list')

    ctx.ui.place('page', {
      id: 'monitoring-dashboard',
      order: 10,
      path: '/control/dashboard',
      area: 'control',
      label: '资源监控',
      showScope: true,
      component: () => <DashboardPage />,
    })
    ctx.ui.place('page', {
      id: 'alert-rule-list',
      order: 70,
      path: '/control/PrometheusRule/list',
      area: 'control',
      label: '告警规则',
      showScope: true,
      component: () => <AlertRuleListPage ctx={ctx} platform={false} />,
    })
    ctx.ui.place('page', {
      id: 'alert-rule-create',
      order: 70,
      path: '/control/PrometheusRule/create',
      area: 'control',
      label: '创建告警规则',
      showScope: true,
      component: () => <AlertRuleEditorPage ctx={ctx} platform={false} />,
    })
    ctx.ui.place('page', {
      id: 'alert-rule-edit',
      order: 70,
      path: '/control/PrometheusRule/:instance/edit',
      area: 'control',
      label: '编辑告警规则',
      showScope: true,
      component: (props) => <AlertRuleEditorPage ctx={ctx} platform={false} instance={props.params.instance} />,
    })
    ctx.ui.place('page', {
      id: 'alertmanager-list',
      order: 70,
      path: '/control/AlertmanagerConfig/list',
      area: 'control',
      label: '告警策略组',
      showScope: true,
      component: () => <AlertmanagerConfigPage ctx={ctx} platform={false} />,
    })
    ctx.ui.place('page', {
      id: 'component-monitor',
      order: 40,
      path: '/platform/monitor/list',
      area: 'platform',
      label: '组件监控',
      component: () => <ComponentMonitorPage />,
    })
    ctx.ui.place('page', {
      id: 'global-alert-rule-list',
      order: 50,
      path: '/platform/PrometheusRule/list',
      area: 'platform',
      label: '全局告警规则',
      component: () => <AlertRuleListPage ctx={ctx} platform />,
    })
    ctx.ui.place('page', {
      id: 'global-alert-rule-create',
      order: 50,
      path: '/platform/PrometheusRule/:cluster/create',
      area: 'platform',
      label: '创建告警规则',
      component: (props) => <AlertRuleEditorPage ctx={ctx} platform clusterName={props.params.cluster} />,
    })
    ctx.ui.place('page', {
      id: 'global-alert-rule-edit',
      order: 50,
      path: '/platform/PrometheusRule/:cluster/:instance/edit',
      area: 'platform',
      label: '编辑告警规则',
      component: (props) => <AlertRuleEditorPage ctx={ctx} platform clusterName={props.params.cluster} instance={props.params.instance} />,
    })
    ctx.ui.place('page', {
      id: 'global-alertmanager',
      order: 50,
      path: '/platform/AlertmanagerConfig',
      area: 'platform',
      label: '全局告警配置',
      component: () => <AlertmanagerConfigPage ctx={ctx} platform />,
    })
  },
}
