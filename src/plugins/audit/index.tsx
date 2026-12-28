import { msg } from '@/shell/i18n/messages'
import type { Context, Plugin } from '@deepseek-ai/cordis'
import { ScrollText } from 'lucide-react'
import { NavItem } from '../shared'
import { AuditPage } from './AuditPage'

export const auditPlugin: Plugin.Object<void> = {
  name: 'kubecube-audit',
  inject: ['ui', 'router'],
  apply(ctx: Context) {
    ctx.ui.place('nav.menu', {
      id: 'platform-audit',
      order: 30,
      area: 'platform',
      label: '操作审计',
      path: '/platform/audit',
      component: (navProps) => <NavItem navProps={navProps} path="/platform/audit" label={msg('操作审计')} icon={ScrollText} />,
    })
    ctx.ui.place('page', {
      id: 'platform-audit-page',
      order: 30,
      path: '/platform/audit',
      area: 'platform',
      label: '操作审计',
      component: () => <AuditPage ctx={ctx} />,
    })
  },
}
