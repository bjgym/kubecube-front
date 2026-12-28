import { msg } from '@/shell/i18n/messages'
import type { Context, Plugin } from '@deepseek-ai/cordis'
import { FileSearch, Files, ScrollText } from 'lucide-react'
import { getResourceConfig } from '@/config/resources'
import { ResourceListPage } from '../workloads/ResourceListPage'
import { NavGroup, NavItem } from '../shared'
import { LogSearchPage } from './LogSearchPage'

export const logseerPlugin: Plugin.Object<void> = {
  name: 'kubecube-logseer',
  inject: ['ui', 'scope', 'router', 'actions'],
  apply(ctx: Context) {
    ctx.ui.place('nav.menu', {
      id: 'ctrl-log-group',
      order: 80,
      area: 'control',
      component: (navProps) => <NavGroup navProps={navProps} label={msg('日志中心')} icon={ScrollText} />,
    })
    ctx.ui.place('nav.menu', {
      id: 'ctrl-logconfigs',
      order: 80,
      area: 'control',
      parentId: 'ctrl-log-group',
      label: '日志任务',
      path: '/control/logconfigs/list',
      component: (navProps) => <NavItem navProps={navProps} path="/control/logconfigs/list" label={msg('日志任务')} icon={Files} />,
    })
    ctx.ui.place('nav.menu', {
      id: 'ctrl-log-search',
      order: 80,
      area: 'control',
      parentId: 'ctrl-log-group',
      label: '日志查询',
      path: '/control/lens/normal',
      component: (navProps) => <NavItem navProps={navProps} path="/control/lens/normal" label={msg('日志查询')} icon={FileSearch} />,
    })

    const logconfig = getResourceConfig('logconfigs')!
    ctx.ui.place('page', {
      id: 'logconfig-list',
      order: 70,
      path: '/control/logconfigs/list',
      area: 'control',
      label: '日志任务',
      showScope: true,
      component: () => <ResourceListPage ctx={ctx} config={logconfig} />,
    })
    ctx.ui.place('page', {
      id: 'log-search',
      order: 40,
      path: '/control/lens/:type',
      area: 'control',
      label: '日志查询',
      showScope: true,
      component: (props) => <LogSearchPage ctx={ctx} type={props.params.type} />,
    })
  },
}
