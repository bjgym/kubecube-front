import { describe, expect, it } from 'vitest'
import type { Subnamespace } from '@/api/cluster'
import type { KubeResource } from '@/types/api'
import {
  PROTECTED_SPACE_LABELS,
  emptySpaceQuota,
  quantity,
  spaceQuotaFormFromHard,
  spaceQuotaHard,
  spaceQuotaName,
  spaceQuotaResource,
  spaceQuotaSummary,
  type SpaceQuotaForm,
} from '@/plugins/platform-cluster/space-quota'
import {
  SPACE_ACTIONS,
  adoptionIsAdministratorOnly,
  releaseIsAdministratorOnly,
  spaceActionStates,
  spaceLevelLabel,
  spaceMatchesManagement,
  spaceOwnership,
  spaceRow,
  structural,
  type SpaceRow,
  type SpaceViewer,
} from '@/plugins/platform-cluster/space-row'

const form = (patch: Partial<SpaceQuotaForm> = {}): SpaceQuotaForm => ({ ...emptySpaceQuota(), ...patch })

const quota = (spec: Record<string, unknown>, used: Record<string, unknown> = {}): KubeResource => ({
  metadata: { name: 'q' },
  spec,
  status: { used },
})

describe('spaceQuotaName', () => {
  it('joins cluster, tenant, project and space with the backend separators', () => {
    expect(spaceQuotaName('pivot-cluster', 'tenant-e2e', 'proj-e2e', 'space-e2e')).toBe('pivot-cluster.tenant-e2e.proj-e2e.space-e2e')
  })
})

describe('quantity', () => {
  it('reads CPU in cores and millicores', () => {
    expect(quantity('8', 'cpu')).toBe(8)
    expect(quantity('250m', 'cpu')).toBe(0.25)
    expect(quantity('', 'cpu')).toBe(0)
    expect(quantity(undefined, 'cpu')).toBe(0)
  })

  it('reads memory in the form GiB regardless of the suffix written', () => {
    expect(quantity('16Gi', 'memory')).toBe(16)
    expect(quantity('1024Mi', 'memory')).toBe(1)
    expect(quantity('2097152Ki', 'memory')).toBe(2)
    expect(quantity('4Ti', 'memory')).toBe(4096)
    expect(quantity('2048', 'memory')).toBe(2048 / 1024 ** 3)
  })

  it('treats a GPU count as a plain number', () => {
    expect(quantity('2', 'gpu')).toBe(2)
  })
})

describe('spaceQuotaHard', () => {
  it('omits unset limits when creating a space', () => {
    expect(spaceQuotaHard(form({ requestsCpu: 2, requestsMemory: 4 }), 'create')).toEqual({
      'requests.cpu': '2',
      'requests.memory': '4Gi',
    })
  })

  it('sends null for a zero when editing, which removes the key', () => {
    expect(spaceQuotaHard(form({ requestsCpu: 2, limitsMemory: 0 }), 'edit')).toEqual({
      'requests.cpu': '2',
      'limits.cpu': null,
      'requests.memory': null,
      'limits.memory': null,
      'requests.nvidia.com/gpu': null,
      'limits.nvidia.com/gpu': null,
      'requests.storage': null,
    })
  })
})

describe('spaceQuotaFormFromHard', () => {
  it('opens an existing quota with the numbers it was written with', () => {
    expect(
      spaceQuotaFormFromHard({
        'requests.cpu': '8',
        'limits.cpu': '16',
        'requests.memory': '16Gi',
        'limits.memory': '1024Mi',
        'requests.nvidia.com/gpu': '1',
        'requests.storage': '100Gi',
      }),
    ).toEqual({
      requestsCpu: 8,
      limitsCpu: 16,
      requestsMemory: 16,
      limitsMemory: 1,
      requestsGpu: 1,
      limitsGpu: 0,
      requestsStorage: 100,
    })
  })

  it('falls back to zeros for a quota that does not exist', () => {
    expect(spaceQuotaFormFromHard(undefined)).toEqual(emptySpaceQuota())
  })
})

describe('spaceQuotaResource', () => {
  it('names and labels the quota the platform expects a space to have', () => {
    const resource = spaceQuotaResource('pivot-cluster', 'space-e2e', 'tenant-e2e', 'proj-e2e', form({ requestsCpu: 1 }))
    expect(resource.metadata.name).toBe('pivot-cluster.tenant-e2e.proj-e2e.space-e2e')
    expect(resource.metadata.namespace).toBe('space-e2e')
    expect(resource.metadata.labels).toEqual({
      'kubecube.io/quota': 'pivot-cluster.tenant-e2e',
      'kubecube.io/cluster': 'pivot-cluster',
      'kubecube.io/tenant': 'tenant-e2e',
      'kubecube.io/project': 'proj-e2e',
    })
    expect(resource.spec).toEqual({ hard: { 'requests.cpu': '1' } })
  })
})

describe('spaceQuotaSummary', () => {
  it('reports only the limits the quota set, with used beside them', () => {
    expect(
      spaceQuotaSummary(
        quota(
          { hard: { 'requests.cpu': '8', 'requests.memory': '16Gi', 'requests.nvidia.com/gpu': '0' } },
          { 'requests.cpu': '3.5', 'requests.memory': '7Gi' },
        ),
      ),
    ).toEqual([
      { key: 'cpu', label: 'CPU', value: '3.5 / 8 Cores' },
      { key: 'memory', label: '内存', value: '7 / 16 GiB' },
    ])
  })

  it('says nothing for a space with no quota', () => {
    expect(spaceQuotaSummary(undefined)).toEqual([])
    expect(spaceQuotaSummary(quota({}))).toEqual([])
  })
})

describe('protected space labels', () => {
  it('covers the ownership keys and the name the API server writes', () => {
    expect([...PROTECTED_SPACE_LABELS]).toEqual([
      'kubecube.io/namespace-owner',
      'kubecube.io/namespace-tenant',
      'kubecube.io/namespace-level',
      'kubernetes.io/metadata.name',
    ])
  })
})

const space = (patch: Partial<Subnamespace> = {}): Subnamespace => ({
  namespace: 'space-e2e',
  cluster: 'pivot-cluster',
  clusterName: '管控集群',
  tenant: 'tenant-e2e',
  project: 'proj-e2e',
  namespaceBody: {
    metadata: {
      name: 'space-e2e',
      creationTimestamp: '2026-12-03T00:00:00Z',
      labels: {
        'kubecube.io/namespace-owner': 'project-proj-e2e',
        'kubecube.io/namespace-tenant': 'tenant-e2e',
        'kubecube.io/namespace-level': 'space',
      },
    },
    status: { phase: 'Active' },
  },
  ...patch,
})

describe('spaceRow', () => {
  it('reads the namespaceBody wrapper the live API returns', () => {
    expect(spaceRow(space())).toEqual({
      key: 'pivot-cluster/space-e2e',
      cluster: 'pivot-cluster',
      clusterDisplayName: '管控集群',
      namespace: 'space-e2e',
      tenant: 'tenant-e2e',
      project: 'proj-e2e',
      level: 'space',
      status: 'Active',
      unmanaged: false,
      quotaMissing: false,
      creationTimestamp: '2026-12-03T00:00:00Z',
    })
  })

  it('keeps an unmanaged namespace without inventing a tenant or project', () => {
    expect(
      spaceRow({
        namespace: 'legacy-import',
        cluster: 'pivot-cluster',
        unmanaged: true,
        namespaceBody: { metadata: { name: 'legacy-import' }, status: { phase: 'Active' } },
      }),
    ).toMatchObject({ key: 'pivot-cluster/legacy-import', tenant: '', project: '', level: '', unmanaged: true })
  })

  it('recognises the platform’s own tenant and project namespaces', () => {
    expect(
      spaceRow(
        space({
          namespace: 'kubecube-project-proj-e2e',
          namespaceBody: {
            metadata: {
              name: 'kubecube-project-proj-e2e',
              labels: {
                'kubecube.io/namespace-owner': 'project-proj-e2e',
                'kubecube.io/namespace-tenant': 'tenant-e2e',
                'kubecube.io/namespace-level': 'project',
              },
            },
          },
        }),
      ).level,
    ).toBe('project')
  })
})

describe('space level policy', () => {
  const managed = spaceRow(space())
  const tenant = spaceRow(
    space({
      namespaceBody: {
        metadata: { name: 'kubecube-tenant-tenant-e2e', labels: { 'kubecube.io/namespace-level': 'tenant' } },
      },
    }),
  )
  const project = spaceRow(
    space({
      namespaceBody: {
        metadata: { name: 'kubecube-project-proj-e2e', labels: { 'kubecube.io/namespace-level': 'project' } },
      },
    }),
  )
  const sandbox = spaceRow(
    space({
      namespaceBody: {
        metadata: { name: 'agent-sandbox-1', labels: { 'kubecube.io/namespace-level': 'sandbox' } },
      },
    }),
  )

  it('labels the levels it knows, including the sandbox 空间管理 never offers', () => {
    expect(spaceLevelLabel('tenant')).toBe('租户命名空间')
    expect(spaceLevelLabel('project')).toBe('项目命名空间')
    expect(spaceLevelLabel('sandbox')).toBe('沙箱')
    expect(spaceLevelLabel('space')).toBe('空间')
    expect(spaceLevelLabel('')).toBe('空间')
  })

  it('treats the tenant and project namespaces as tree nodes, not spaces', () => {
    expect(structural(tenant)).toBe(true)
    expect(structural(project)).toBe(true)
    expect(structural(managed)).toBe(false)
    expect(structural(sandbox)).toBe(false)
  })
})

describe('namespace-grain member space', () => {
  const grain = spaceRow({
    namespace: 'gym',
    cluster: 'sit-98',
    clusterName: '98',
    unmanaged: true,
    namespaceBody: { metadata: { name: 'gym' }, status: { phase: 'Active' } },
  })

  // The backend marks a namespace-grain member's one namespace unmanaged
  // because no tenant or project owns it. The console still counts it as the
  // managed namespace the cluster record holds, and marks it restricted so it
  // is not offered as an adoptable namespace.
  it('presents the grain managed namespace as restricted and keeps it under 已纳管', () => {
    expect(spaceOwnership(grain, true)).toBe('restricted')
    expect(spaceOwnership(grain, false)).toBe('unmanaged')
    expect(spaceMatchesManagement(grain, true, 'managed')).toBe(true)
    expect(spaceMatchesManagement(grain, true, 'unmanaged')).toBe(false)
    expect(spaceMatchesManagement(grain, true, '')).toBe(true)
    expect(spaceMatchesManagement(grain, false, 'unmanaged')).toBe(true)
  })
})

// Every row answers every action: the menu keeps a refused action visible and
// greyed, so the reasons are part of the contract rather than a decoration.
const admin: SpaceViewer = { platformAdmin: true }
const manager: SpaceViewer = { platformAdmin: false }

const reasons = (row: SpaceRow, viewer: SpaceViewer = admin) =>
  Object.fromEntries(spaceActionStates(row, viewer).map((state) => [state.action, state.reason]))

describe('spaceActionStates', () => {
  const managed = spaceRow(space())
  const unmanaged = spaceRow({
    namespace: 'legacy-import',
    cluster: 'pivot-cluster',
    unmanaged: true,
    namespaceBody: { metadata: { name: 'legacy-import' } },
  })
  const tenant = spaceRow(
    space({
      namespaceBody: {
        metadata: { name: 'kubecube-tenant-tenant-e2e', labels: { 'kubecube.io/namespace-level': 'tenant' } },
      },
    }),
  )
  const project = spaceRow(
    space({
      namespaceBody: {
        metadata: { name: 'kubecube-project-proj-e2e', labels: { 'kubecube.io/namespace-level': 'project' } },
      },
    }),
  )
  const sandbox = spaceRow(
    space({
      namespaceBody: {
        metadata: { name: 'agent-sandbox-1', labels: { 'kubecube.io/namespace-level': 'sandbox' } },
      },
    }),
  )

  it('answers every action on every row', () => {
    for (const row of [managed, unmanaged, tenant, project, sandbox]) {
      expect(spaceActionStates(row, admin).map((state) => state.action)).toEqual([...SPACE_ACTIONS])
    }
  })

  it('offers a managed space its edit, release, metadata and delete', () => {
    expect(reasons(managed)).toEqual({
      onboard: expect.stringContaining('已纳管'),
      offboard: '',
      edit: '',
      metadata: '',
      delete: '',
    })
  })

  it('offers an unmanaged namespace only adoption and metadata', () => {
    expect(reasons(unmanaged)).toEqual({
      onboard: '',
      offboard: expect.stringContaining('尚未纳管'),
      edit: expect.stringContaining('尚未纳管'),
      metadata: '',
      delete: expect.stringContaining('未纳管'),
    })
  })

  it('refuses to edit or delete a tree node, and says which page owns it', () => {
    expect(reasons(tenant)).toMatchObject({
      offboard: expect.stringContaining('租户页面'),
      edit: expect.stringContaining('租户页面'),
      delete: expect.stringContaining('租户页面'),
      onboard: expect.stringContaining('已纳管'),
    })
    expect(reasons(project)).toMatchObject({
      offboard: expect.stringContaining('项目页面'),
      edit: expect.stringContaining('项目页面'),
      delete: expect.stringContaining('项目页面'),
    })
  })

  it('refuses to release a sandbox, and names the session that owns it', () => {
    expect(reasons(sandbox)).toMatchObject({
      offboard: expect.stringContaining('沙箱'),
      edit: expect.stringContaining('沙箱'),
      delete: expect.stringContaining('沙箱'),
    })
  })

  it('keeps metadata reachable everywhere, including on a tree node', () => {
    for (const row of [managed, unmanaged, tenant, project, sandbox]) {
      expect(reasons(row).metadata).toBe('')
    }
  })

  // Adoption and release are platform-administrator operations on the backend.
  // The menu states both refusals before the dialog is opened, so a manager
  // reads which permission is missing rather than discovering it on submit.
  it('tells a manager that adoption needs a platform administrator', () => {
    expect(reasons(unmanaged, manager)).toMatchObject({
      onboard: adoptionIsAdministratorOnly,
      offboard: expect.stringContaining('尚未纳管'),
      edit: expect.stringContaining('尚未纳管'),
      metadata: '',
      delete: expect.stringContaining('未纳管'),
    })
  })

  it('tells a manager that releasing needs a platform administrator', () => {
    expect(reasons(managed, manager)).toMatchObject({
      onboard: expect.stringContaining('已纳管'),
      offboard: releaseIsAdministratorOnly,
      edit: '',
      metadata: '',
      delete: '',
    })
  })

  // The ownership-level reasons come first for a tree node: "this page owns it"
  // is a better answer than "you are not an administrator", because the same
  // refusal reaches an administrator too.
  it('still names the owning page for a tree node before the role', () => {
    expect(reasons(tenant, manager).offboard).toContain('租户页面')
    expect(reasons(project, manager).offboard).toContain('项目页面')
  })

  it('offers an administrator the same actions unchanged', () => {
    expect(reasons(unmanaged, admin).onboard).toBe('')
    expect(reasons(managed, admin).offboard).toBe('')
  })

  it('keeps every tenancy action refused on a namespace-grain managed namespace', () => {
    const grain = spaceRow({
      namespace: 'gym',
      cluster: 'sit-98',
      unmanaged: true,
      namespaceBody: { metadata: { name: 'gym' } },
    })
    const grainAdmin: SpaceViewer = { platformAdmin: true, namespaceGrain: true }
    const states = spaceActionStates(grain, grainAdmin)
    expect(states.map((state) => state.action)).toEqual([...SPACE_ACTIONS])
    for (const state of states) {
      expect(state.reason).toContain('命名空间粒度成员')
    }
  })
})
