import { msg, useMessage } from '@/shell/i18n/messages'
import type { Context, Plugin } from '@deepseek-ai/cordis'
import { Building2, FolderKanban, KeyRound, UserCog, UserRound, UsersRound } from 'lucide-react'
import { Alert } from 'antd'
import { useEffect } from 'react'
import { PageHeader } from '@/shell/components/PageHeader'
import { useAuthState } from '@/shell/auth-service.ts'
import { availableLinks, platformLanding } from '@/domain/platform-landing'
import { Panel } from '@/shell/components/primitives.tsx'
import { NavGroup, NavItem } from '../shared'
import { MemberManagePage } from './MemberManagePage'
import { RoleManagePage } from './RoleManagePage'
import { QuickStartPage } from './QuickStartPage'
import { TenantProjectPage } from './TenantProjectPage'
import { UserListPage } from './UserListPage'

export const platformOrgPlugin: Plugin.Object<void> = {
  name: 'kubecube-platform-org',
  inject: ['ui', 'auth', 'scope', 'router', 'i18n'],
  apply(ctx: Context) {
    ctx.ui.place('nav.menu', {
      id: 'plat-org',
      order: 10,
      area: 'platform',
      component: (navProps) => <NavGroup navProps={navProps} label={msg('组织管理')} icon={UsersRound} />,
    })
    const items = [
      { id: 'plat-user', label: '用户管理', path: '/platform/user/list', icon: UserRound },
      {
        id: 'plat-role',
        label: '角色管理',
        path: '/platform/role/platform',
        activePaths: ['/platform/role/tenant', '/platform/role/project'],
        icon: KeyRound,
      },
      {
        id: 'plat-tenant',
        label: '租户与项目',
        path: '/platform/tenant/tenant',
        activePaths: ['/platform/tenant/project'],
        icon: Building2,
      },
      { id: 'plat-member', label: '成员管理', path: '/platform/member', icon: UserCog },
      { id: 'plat-bootstrap', label: '快速向导', path: '/platform/bootstrap', icon: FolderKanban },
    ]
    for (const item of items) {
      ctx.ui.place('nav.menu', {
        id: item.id,
        order: 10,
        area: 'platform',
        parentId: 'plat-org',
        label: item.label,
        path: item.path,
        activePaths: item.activePaths,
        component: (navProps) => <NavItem navProps={navProps} path={item.path} label={item.label} icon={item.icon} />,
      })
    }

    ctx.router.registerRedirect('/platform/user', '/platform/user/list')
    ctx.router.registerRedirect('/platform/role', '/platform/role/platform')
    ctx.router.registerRedirect('/platform/tenant', '/platform/tenant/tenant')
    ctx.router.registerRedirect('/platform/tenant/member', '/platform/member')

    ctx.ui.place('page', {
      id: 'platform-home',
      order: 1,
      path: '/platform',
      area: 'platform',
      label: '运维管理',
      component: () => <PlatformHome ctx={ctx} />,
    })
    ctx.ui.place('page', {
      id: 'platform-user-list',
      order: 10,
      path: '/platform/user/list',
      area: 'platform',
      label: '用户管理',
      component: () => <UserListPage ctx={ctx} />,
    })
    ctx.ui.place('page', {
      id: 'platform-role-manage',
      order: 11,
      path: '/platform/role/:identity',
      area: 'platform',
      label: '角色管理',
      component: (props) => <RoleManagePage ctx={ctx} identity={props.params.identity} />,
    })
    ctx.ui.place('page', {
      id: 'platform-tenant-manage',
      order: 12,
      path: '/platform/tenant/tenant',
      area: 'platform',
      label: '租户与项目',
      component: () => <TenantProjectPage ctx={ctx} tab="tenant" />,
    })
    ctx.ui.place('page', {
      id: 'platform-project-manage',
      order: 12,
      path: '/platform/tenant/project',
      area: 'platform',
      label: '租户与项目',
      component: () => <TenantProjectPage ctx={ctx} tab="project" />,
    })
    ctx.ui.place('page', {
      id: 'platform-member-manage',
      order: 13,
      path: '/platform/member',
      area: 'platform',
      label: '成员管理',
      component: () => <MemberManagePage ctx={ctx} />,
    })
    ctx.ui.place('page', {
      id: 'platform-quick-start',
      order: 13,
      path: '/platform/bootstrap',
      area: 'platform',
      label: '快速向导',
      component: () => <QuickStartPage ctx={ctx} />,
    })
  },
}

function PlatformHome({ ctx }: { ctx: Context }) {
  const msg = useMessage()

  const auth = useAuthState()
  const links = [
    {
      title: msg('用户管理'),
      description: msg('维护平台账号、状态与批量导入。'),
      path: '/platform/user/list',
      roles: ['platformAdmin' as const],
    },
    {
      title: msg('角色管理'),
      description: msg('按平台、租户和项目层级配置权限。'),
      path: '/platform/role/platform',
      roles: ['platformAdmin' as const, 'tenantAdmin' as const, 'projectAdmin' as const],
    },
    {
      title: msg('租户与项目'),
      description: msg('管理资源边界与项目归属。'),
      path: '/platform/tenant/tenant',
      roles: ['platformAdmin' as const, 'tenantAdmin' as const],
    },
    {
      title: msg('成员管理'),
      description: msg('按租户或项目授予成员角色。'),
      path: '/platform/member',
      roles: ['platformAdmin' as const, 'tenantAdmin' as const, 'projectAdmin' as const],
    },
    { title: msg('快速向导'), description: msg('按步骤完成租户、配额、项目和成员配置。'), path: '/platform/bootstrap', roles: [] },
  ]
  const landing = platformLanding(auth.identities)
  // A manager arrives on the page their role owns; the directory is for the
  // identities that no single page belongs to.
  useEffect(() => {
    if (landing) void ctx.router.replace(landing.path)
  }, [ctx, landing])
  const visible = availableLinks(links, auth.identities)
  return (
    <div>
      <PageHeader
        breadcrumbs={[msg('平台治理')]}
        title={msg('平台治理')}
        description={msg('选择要管理的组织能力，或使用快速向导完成首次配置。')}
      />
      {landing ? (
        <Alert
          className="mb-4"
          type="info"
          showIcon
          message={msg('正在前往{{0}}', landing.reason)}
          description={msg('也可以用下方目录直接进入其它能力。')}
        />
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2">
        {visible.map((item) => (
          <Panel key={item.path} className="transition hover:border-brand">
            {/* The panel owns the surface; the card is still one button that
                navigates, so the padding stays on the button, not on PanelBody. */}
            <button type="button" className="block w-full px-5 py-4 text-left" onClick={() => void ctx.router.navigate(item.path)}>
              <strong>{item.title}</strong>
              <p className="mb-0 mt-2 text-ink-weak">{item.description}</p>
            </button>
          </Panel>
        ))}
      </div>
    </div>
  )
}
