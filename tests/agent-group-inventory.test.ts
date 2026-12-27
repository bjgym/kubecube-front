import { describe, expect, it } from 'vitest'
import { buildGroupInventory, filterGroupInventory, groupInventoryCounts } from '@/domain/agent-group-inventory'
import type { AgentHelmReleaseBinding, AgentMemberList, AgentTargetObject, ResourceGroup } from '@/types/agent'

const cluster = 'pivot'
const namespace = 'shop'
const owner = { kind: 'Deployment', apiVersion: 'apps/v1', name: 'store', uid: 'owner' }
const child = { kind: 'ReplicaSet', apiVersion: 'apps/v1', name: 'store-rs', uid: 'child', namespace }
const config = { kind: 'ConfigMap', apiVersion: 'v1', name: 'settings' }
const members: AgentMemberList = {
  group: 'users',
  namespace,
  groupUID: 'group-1',
  declared: [{ ...owner, class: 'declared' }],
  derived: [{ ...child, class: 'derived', derivedFrom: 'Deployment/store' }],
  counts: { declared: 1, derived: 1 },
}

function group(resources: AgentTargetObject[]): ResourceGroup {
  const binding: AgentHelmReleaseBinding = {
    cluster,
    namespace,
    name: 'checkout',
    uid: 'release-1',
    revision: 3,
    chartVersion: '1.3.0',
    resources,
  }
  return {
    metadata: { name: members.group, namespace, uid: members.groupUID },
    spec: { cluster, helmBindings: [binding] },
    status: { members: members.counts },
  }
}

describe('group resource inventory', () => {
  it('shows a release and its references without changing ordinary counts or the ownership tree', () => {
    const source = group([{ ...owner, namespace }, child, config, config])
    const inventory = buildGroupInventory(source, members)
    expect(groupInventoryCounts(source)).toEqual({ declared: 1, derived: 1, releases: 1 })
    expect(inventory).toMatchObject({ declared: 1, derived: 1, releases: 1, partial: false })
    expect(inventory.tree).toMatchObject([
      { key: 'Deployment/store', class: 'declared', children: [{ key: 'ReplicaSet/store-rs', class: 'derived' }] },
      {
        key: 'helm/pivot/shop/checkout',
        class: 'helm',
        binding: { chartVersion: '1.3.0', revision: 3 },
        children: [
          { class: 'helm-resource', name: owner.name, alsoMember: 'declared' },
          { class: 'helm-resource', name: child.name, alsoMember: 'derived' },
          { class: 'helm-resource', name: config.name, releaseName: 'checkout' },
        ],
      },
    ])
    expect(filterGroupInventory(inventory, 'store').map((row) => row.class)).toEqual(['declared', 'derived'])
    expect(filterGroupInventory(inventory, 'helm 1.3.0').map((row) => row.name)).toEqual(['checkout'])
    expect(filterGroupInventory(inventory, 'checkout settings').map((row) => row.class)).toEqual(['helm-resource'])
    expect(filterGroupInventory(inventory, '  ')).toBe(inventory.tree)
    expect(source.spec.helmBindings?.[0]?.resources).toHaveLength(4)
  })

  it('distinguishes resource addresses and recreated objects while matching an omitted UID by address', () => {
    const inventory = buildGroupInventory(
      group([
        { ...owner, uid: undefined },
        { ...owner, uid: 'older-object' },
        { ...owner, uid: undefined, namespace: 'other' },
        { ...owner, uid: undefined, apiVersion: 'other.example/v1' },
        { ...owner, uid: undefined, kind: 'StatefulSet' },
      ]),
      members,
    )
    const rows = filterGroupInventory(inventory, 'store').filter((row) => row.name === owner.name)
    expect(rows.map((row) => row.class)).toEqual(['declared', 'helm-resource', 'helm-resource', 'helm-resource', 'helm-resource'])
    expect(new Set(rows.map((row) => row.key)).size).toBe(rows.length)
  })

  it('retains the same release metadata in restricted workspaces without indexing its snapshot objects', () => {
    const source = group([config])
    const inventory = buildGroupInventory(source, members, true)
    expect(inventory.releases).toBe(1)
    expect(filterGroupInventory(inventory, 'checkout')).toMatchObject([{ class: 'helm', binding: { uid: 'release-1', revision: 3 } }])
    expect(inventory.tree.find((row) => row.class === 'helm')?.children).toBeUndefined()
    expect(filterGroupInventory(inventory, 'settings')).toEqual([])
    expect(source.spec.helmBindings?.[0]?.resources).toEqual([config])
  })

  it('keeps release-only groups visible even if the member API is unavailable', () => {
    const source = group([])
    source.status = undefined
    expect(groupInventoryCounts(source)).toEqual({ declared: 0, derived: 0, releases: 1 })
    expect(buildGroupInventory(source).tree).toMatchObject([{ class: 'helm', name: 'checkout' }])
  })

  it('keeps an orphaned derived member searchable even when also present under a release', () => {
    const inventory = buildGroupInventory(group([child]), { ...members, declared: [] })
    expect(inventory).toMatchObject({ declared: 0, derived: 1, partial: true })
    expect(filterGroupInventory(inventory, '自动 store-rs')).toMatchObject([{ class: 'derived', name: child.name }])
    expect(filterGroupInventory(inventory, 'store-rs')).toHaveLength(1)
  })
})
