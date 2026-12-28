import { msg } from '@/shell/i18n/messages'
import type { AgentHelmReleaseBinding, AgentMemberList, AgentMemberView, ResourceGroup } from '@/types/agent'
import { buildMemberTree, memberCandidateKey, type AgentMemberTreeRow } from './agent-member'

/** Display rows only. A release and its snapshot objects never become declarable or releasable members. */
export type GroupInventoryRow = Omit<AgentMemberView, 'class'> & {
  key: string
  children?: GroupInventoryRow[]
  releaseName?: string
  alsoMember?: AgentMemberView['class']
} & ({ class: 'declared' | 'derived' | 'helm-resource'; binding?: never } | { class: 'helm'; binding: AgentHelmReleaseBinding })

function releasesOf(group: ResourceGroup) {
  const bindings = new Map<string, AgentHelmReleaseBinding>()
  for (const release of group.spec.helmBindings ?? []) {
    bindings.set(`helm/${release.cluster}/${release.namespace}/${release.name}`, release)
  }
  return bindings
}

/** The controller only counts Kubernetes members. Snapshot objects may already be among them. */
export function groupInventoryCounts(group: ResourceGroup) {
  const members = group.status?.members
  return {
    declared: members?.declared ?? 0,
    derived: members?.derived ?? 0,
    releases: releasesOf(group).size,
  }
}

function memberRow(row: AgentMemberTreeRow): GroupInventoryRow {
  return { ...row, key: memberCandidateKey(row), children: row.children?.map(memberRow) }
}

export function buildGroupInventory(group: ResourceGroup, members?: AgentMemberList, hideReleaseResources = false) {
  const declared = members?.declared ?? []
  const derived = members?.derived ?? []
  const tree = buildMemberTree(declared, derived).map(memberRow)
  // A derived member can be visible without its parent. Keep it searchable.
  const searchRows = [...tree, ...derived.map(memberRow)]
  const bindings = releasesOf(group)
  const namespace = group.metadata.namespace ?? ''
  const objects = new Map<string, AgentMemberView>()
  for (const member of [...declared, ...derived]) {
    objects.set([group.spec.cluster, member.namespace || namespace, member.apiVersion, member.kind, member.name].join('|'), member)
  }

  const searchable = new Set<string>()
  for (const [key, source] of bindings) {
    const binding = hideReleaseResources ? { ...source, resources: undefined } : source
    const release: GroupInventoryRow = {
      key,
      class: 'helm',
      kind: 'Helm Release',
      apiVersion: '',
      name: binding.name,
      namespace: binding.namespace,
      uid: binding.uid,
      binding,
    }
    tree.push(release)
    searchRows.push(release)
    const children = new Map<string, GroupInventoryRow>()
    for (const target of binding.resources ?? []) {
      const { kind, name, apiVersion = '', uid } = target
      if (!kind || !name) continue
      const ns = target.namespace || binding.namespace
      const address = [binding.cluster, ns, apiVersion, kind, name].join('|')
      const member = objects.get(address)
      // A release may still describe an earlier object replaced under the same name.
      const alsoMember = member && (!member.uid || !uid || member.uid === uid) ? member.class : undefined
      const identity = address + '|' + (uid ?? '')
      const child: GroupInventoryRow = {
        key: key + '/' + identity,
        class: 'helm-resource',
        kind,
        name,
        apiVersion,
        namespace: ns,
        uid,
        releaseName: binding.name,
        alsoMember,
      }
      children.set(identity, child)
      if (!alsoMember && !searchable.has(identity)) {
        searchable.add(identity)
        searchRows.push(child)
      }
    }
    if (children.size) release.children = [...children.values()]
  }
  const summary = group.status?.members
  const partial = Boolean(members && (declared.length < (summary?.declared ?? 0) || derived.length < (summary?.derived ?? 0)))
  return { tree, searchRows, declared: declared.length, derived: derived.length, releases: bindings.size, partial }
}

export function filterGroupInventory(inventory: ReturnType<typeof buildGroupInventory>, query: string) {
  const tokens = query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  if (!tokens.length) return inventory.tree
  return inventory.searchRows.filter((row) => {
    const source =
      row.class === 'declared' ? msg('直接加入 手动添加') : row.class === 'derived' ? msg('自动纳入') : msg('Helm Release 关联')
    const text = [row.kind, row.name, row.environmentName, row.derivedFrom, row.releaseName, row.binding?.chartVersion, source]
      .join(' ')
      .toLowerCase()
    return tokens.every((token) => text.includes(token))
  })
}
