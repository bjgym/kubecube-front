import { describe, expect, it } from 'vitest'
import router from '@/router'
import { policyForPath } from '@/config/policy'
import { controlNavigation, platformNavigation, type NavItem } from '@/config/navigation'

function paths(items: NavItem[]): string[] {
  return items.flatMap((item) => [...(item.path ? [item.path] : []), ...(item.children?.map((child) => child.path) || [])])
}

describe('navigation and policy', () => {
  it('resolves every navigation entry to a real route', () => {
    for (const path of paths([...controlNavigation, ...platformNavigation])) {
      const resolved = router.resolve(path)
      expect(resolved.name, path).not.toBe('not-found')
    }
  })

  it('has a policy for every platform navigation path', () => {
    for (const path of paths(platformNavigation)) {
      expect(policyForPath(path), path).not.toEqual({})
    }
  })

  it('keeps the control navigation free of feature-specific duplicated fields', () => {
    for (const item of controlNavigation) {
      expect(item).not.toHaveProperty('feature')
      expect(item).not.toHaveProperty('roles')
    }
  })

  it('exposes the five MCP application-centre pages under one navigation group', () => {
    const group = controlNavigation.find((item) => item.label === '应用中心')
    expect(group?.icon).toBe('Cpu')
    const children = group?.children?.map((child) => child.path) || []
    expect(children).toEqual([
      '/control/agent/resource-groups',
      '/control/agent/sessions',
      '/control/agent/permissions',
      '/control/agent/change-requests',
      '/control/agent/requests',
    ])
    for (const path of children) {
      expect(router.resolve(path).name, path).not.toBe('not-found')
      expect(policyForPath(path), path).toEqual({ feature: 'mcp', requiresManager: true })
    }
    expect(router.resolve('/control/agent/resource-groups/online-shop/shop-web').name).toBe('control.agent.resourceGroupDetail')
  })
})
