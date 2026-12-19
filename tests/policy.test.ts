import { describe, expect, it } from 'vitest'
import { canAccessPath, policyForPath } from '@/config/policy'
import type { RoleIdentities } from '@/types/api'

const platform: RoleIdentities = { platformAdmin: true, tenantAdmin: false, projectAdmin: false }
const tenant: RoleIdentities = { platformAdmin: false, tenantAdmin: true, projectAdmin: false }
const project: RoleIdentities = { platformAdmin: false, tenantAdmin: false, projectAdmin: true }
const normal: RoleIdentities = {}
const reviewer: RoleIdentities = { reviewer: true }
const features = { monitoring: true, logseer: true, audit: true, netmgmt: true, agentenv: true, mcp: true }

describe('page policy', () => {
  it('keeps platform-only pages for platform administrators', () => {
    expect(canAccessPath('/platform/user/list', platform, features, true)).toBe(true)
    expect(canAccessPath('/platform/user/list', tenant, features, true)).toBe(false)
    expect(canAccessPath('/platform/quota', project, features, true)).toBe(false)
    expect(canAccessPath('/platform/cluster/list', tenant, features, true)).toBe(false)
  })

  it('gives tenant and project administrators their scoped pages', () => {
    expect(canAccessPath('/platform/tenant/tenant', tenant, features, true)).toBe(true)
    expect(canAccessPath('/platform/tenant/tenant', project, features, true)).toBe(false)
    expect(canAccessPath('/platform/tenant/project', project, features, true)).toBe(true)
    expect(canAccessPath('/platform/member', project, features, true)).toBe(true)
    expect(canAccessPath('/platform/tenant/member', project, features, true)).toBe(true)
    expect(canAccessPath('/platform/role/platform', project, features, true)).toBe(true)
    expect(canAccessPath('/platform/nsquota', project, features, true)).toBe(true)
  })

  it('requires a manager identity for the generic platform pages', () => {
    expect(canAccessPath('/platform/monitor/list', normal, features, true)).toBe(false)
    expect(canAccessPath('/platform/monitor/list', tenant, features, true)).toBe(true)
    expect(canAccessPath('/platform/tenant/project', normal, features, true)).toBe(false)
  })

  it('keeps normal users out of every platform page but inside control pages', () => {
    expect(canAccessPath('/platform/role/platform', normal, features, true)).toBe(false)
    expect(canAccessPath('/platform/nsquota', normal, features, true)).toBe(false)
    expect(canAccessPath('/control/deployments/list', normal, features, true)).toBe(true)
  })

  it('requires both the audit feature and the audit enabled endpoint', () => {
    expect(canAccessPath('/platform/audit', platform, features, true)).toBe(true)
    expect(canAccessPath('/platform/audit', platform, features, false)).toBe(false)
    expect(canAccessPath('/platform/audit', platform, { ...features, audit: false }, true)).toBe(false)
  })

  it('applies feature gates to control pages', () => {
    expect(canAccessPath('/control/dashboard', normal, features, true)).toBe(true)
    expect(canAccessPath('/control/dashboard', normal, { ...features, monitoring: false }, true)).toBe(false)
    expect(canAccessPath('/control/lens/normal', normal, { ...features, logseer: false }, true)).toBe(false)
    expect(canAccessPath('/control/PrometheusRule/list', normal, { ...features, monitoring: false }, true)).toBe(false)
    expect(canAccessPath('/control/AlertmanagerConfig/list', normal, { ...features, monitoring: false }, true)).toBe(false)
  })

  it('gates the netmgmt cluster tab precisely without touching other cluster tabs', () => {
    const tab = '/platform/cluster/pivot/netmgmt'
    expect(policyForPath(tab)).toEqual({ roles: ['platformAdmin'], feature: 'netmgmt' })
    expect(policyForPath('/platform/cluster/pivot/network')).toEqual({ roles: ['platformAdmin'] })
    expect(canAccessPath(tab, platform, features, true)).toBe(true)
    expect(canAccessPath(tab, platform, { ...features, netmgmt: false }, true)).toBe(false)
    expect(canAccessPath(tab, tenant, features, true)).toBe(false)
    expect(canAccessPath(tab, project, features, true)).toBe(false)
    // The feature gate must not leak onto the built-in cluster tabs.
    for (const other of ['info', 'node', 'storageclass', 'persistentvolumes', 'network', 'monitor']) {
      expect(canAccessPath(`/platform/cluster/pivot/${other}`, platform, { ...features, netmgmt: false }, true), other).toBe(true)
    }
  })

  it('gives managers the standalone netmgmt entry but keeps ordinary users out', () => {
    expect(policyForPath('/control/netmgmt')).toEqual({ feature: 'netmgmt', requiresManager: true })
    expect(canAccessPath('/control/netmgmt', platform, features, true)).toBe(true)
    expect(canAccessPath('/control/netmgmt', tenant, features, true)).toBe(true)
    expect(canAccessPath('/control/netmgmt', project, features, true)).toBe(true)
    expect(canAccessPath('/control/netmgmt', normal, features, true)).toBe(false)
    expect(canAccessPath('/control/netmgmt', tenant, { ...features, netmgmt: false }, true)).toBe(false)
  })

  it('gates /control/agentenv behind the agentenv feature toggle', () => {
    expect(policyForPath('/control/agentenv')).toEqual({ feature: 'agentenv' })
    expect(canAccessPath('/control/agentenv', normal, features, true)).toBe(true)
    expect(canAccessPath('/control/agentenv', tenant, features, true)).toBe(true)
    expect(canAccessPath('/control/agentenv', normal, { ...features, agentenv: false }, true)).toBe(false)
  })

  it('opens the agent centre to session owners and reviewers without opening administrator pages', () => {
    // Session owners need the page to consent to or reject modification
    // requests their own sessions submit; server-derived views still decide
    // every row. A reviewer also reaches its permission queue, while the
    // administrator pages stay shut for both identities.
    expect(policyForPath('/control/agent')).toEqual({ feature: 'mcp' })
    expect(canAccessPath('/control/agent', reviewer, features, true)).toBe(true)
    expect(canAccessPath('/control/agent', platform, features, true)).toBe(true)
    expect(canAccessPath('/control/agent', tenant, features, true)).toBe(true)
    expect(canAccessPath('/control/agent', normal, features, true)).toBe(true)
    expect(canAccessPath('/control/agent', reviewer, { ...features, mcp: false }, true)).toBe(false)
    expect(canAccessPath('/control/agent', normal, { ...features, mcp: false }, true)).toBe(false)
    expect(canAccessPath('/control/netmgmt', reviewer, features, true)).toBe(false)
    expect(canAccessPath('/control/netmgmt', normal, features, true)).toBe(false)
    expect(canAccessPath('/platform/tenant/tenant', reviewer, features, true)).toBe(false)
    expect(canAccessPath('/platform/monitor/list', reviewer, features, true)).toBe(false)
  })

  it('gates /control/baseline pages behind the agentenv feature toggle', () => {
    expect(policyForPath('/control/baseline/projects')).toEqual({ feature: 'agentenv' })
    expect(canAccessPath('/control/baseline/applications', normal, features, true)).toBe(true)
    expect(canAccessPath('/control/baseline/environments', normal, { ...features, agentenv: false }, true)).toBe(false)
  })
})
