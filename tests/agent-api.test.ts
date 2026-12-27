import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { http, request } from '@/api/http'
import { agentApi, sessionPreviewOf, toAgentList } from '@/api/agent'
import { canAccessResource } from '@/api/auth'
import { mockAdapter } from '@/api/mock/adapter'
import { agentPermissionRequests } from '@/api/mock/fixtures'

const originalAdapter = http.defaults.adapter
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

beforeEach(() => {
  http.defaults.adapter = mockAdapter
})

afterEach(() => {
  http.defaults.adapter = originalAdapter
})

describe('agent API contract', () => {
  it('accepts both the platform list envelope and a bare array', () => {
    expect(toAgentList([{ metadata: { name: 'a' } }])).toEqual({ items: [{ metadata: { name: 'a' } }], total: 1 })
    expect(toAgentList({ items: [1, 2], total: 5 })).toEqual({ items: [1, 2], total: 5 })
    expect(toAgentList(undefined)).toEqual({ items: [], total: 0 })
  })

  it('reads the real effective-permissions resources and operations shape', () => {
    const preview = sessionPreviewOf({
      preview: true,
      scope: { kind: 'ResourceGroup', ref: { name: 'shop-web', namespace: 'online-shop' } },
      session: { ttl: '2h' },
      tools: ['get_resource', 'helm_upgrade'],
      resources: [
        {
          namespace: 'online-shop',
          apiVersion: 'apps/v1',
          kind: 'Deployment',
          name: 'frontend',
          uid: 'frontend-uid',
          operations: [
            {
              operation: 'get',
              tool: 'get_resource',
              outcome: 'Allowed',
              allowed: true,
              reason: 'the session may use get_resource',
              grant: 'baseline-1',
            },
            {
              operation: 'scale',
              tool: 'request_scale_workload',
              outcome: 'ApprovalRequired',
              allowed: false,
              reason: 'a person has to approve the scale',
            },
          ],
        },
        {
          namespace: 'online-shop',
          apiVersion: 'helm.sh/v3',
          kind: 'HelmRelease',
          name: 'shop-web-release',
          uid: 'release-uid',
          operations: [
            {
              operation: 'upgrade',
              tool: 'helm_upgrade',
              outcome: 'ChangeRequired',
              allowed: false,
              reason: 'a change order is required',
            },
          ],
        },
        {
          namespace: 'online-shop',
          apiVersion: 'v1',
          kind: 'Pod',
          name: 'api-1',
          uid: 'pod-uid',
          operations: [
            {
              operation: 'delete',
              tool: 'request_delete_workload',
              outcome: 'Denied',
              allowed: false,
              reason: 'deleting is forbidden',
            },
          ],
        },
      ],
      truncated: true,
    })
    expect(preview.scope).toBe('ResourceGroup · shop-web')
    expect(preview.ttl).toBe('2h')
    expect(preview.tools).toEqual(['get_resource', 'helm_upgrade'])
    expect(preview.truncated).toBe(true)
    expect(preview.items).toEqual([
      {
        label: 'Deployment/frontend · get',
        outcome: 'Allowed',
        reason: 'the session may use get_resource',
        factors: [
          { label: '工具', value: 'get_resource' },
          { label: '授权', value: 'baseline-1' },
        ],
      },
      {
        label: 'Deployment/frontend · scale',
        outcome: 'ApprovalRequired',
        reason: 'a person has to approve the scale',
        factors: [{ label: '工具', value: 'request_scale_workload' }],
      },
      {
        label: 'HelmRelease/shop-web-release · upgrade',
        outcome: 'ChangeRequired',
        reason: 'a change order is required',
        factors: [{ label: '工具', value: 'helm_upgrade' }],
      },
      {
        label: 'Pod/api-1 · delete',
        outcome: 'Denied',
        reason: 'deleting is forbidden',
        factors: [{ label: '工具', value: 'request_delete_workload' }],
      },
    ])
    expect(sessionPreviewOf({ items: [{ label: '读取日志', outcome: 'Allowed' }] }).items).toEqual([
      { label: '读取日志', outcome: 'Allowed' },
    ])
  })

  it('asks the authorization gate before offering a member declaration', async () => {
    const declare = {
      user: 'admin',
      cluster: 'production-shanghai',
      namespace: 'online-shop',
      verb: 'create' as const,
      resource: 'resourcegroups',
      subresource: 'members',
    }
    await expect(canAccessResource(declare)).resolves.toBe(true)
    window.localStorage.setItem('kubecube-mock-deny-member-declare', '1')
    try {
      await expect(canAccessResource(declare)).resolves.toBe(false)
    } finally {
      window.localStorage.removeItem('kubecube-mock-deny-member-declare')
    }
    window.localStorage.setItem('kubecube-mock-deny-member-release', '1')
    try {
      await expect(canAccessResource({ ...declare, verb: 'delete' })).resolves.toBe(false)
      await expect(canAccessResource(declare)).resolves.toBe(true)
    } finally {
      window.localStorage.removeItem('kubecube-mock-deny-member-release')
    }
  })

  it('lists resource groups, sessions and authorizations the console renders', async () => {
    const groups = await agentApi.listResourceGroups()
    expect(groups.items.map((group) => group.metadata.name)).toContain('shop-web')
    expect(groups.items[0]?.status?.groupUID).toBeTruthy()

    const sessions = await agentApi.listSessions('online-shop', 'shop-web')
    expect(sessions.total).toBe(2)
    expect(sessions.items.map((session) => session.spec.mode).sort()).toEqual(['readonly', 'sandbox'])

    const permissions = await agentApi.listAgentPermissions()
    const absorbed = permissions.items.find((permission) => permission.metadata.name === 'perm-shop-label')
    expect(absorbed?.status?.absorbedBy).toBe('perm-shop-wide')
    const absorbedBy = permissions.items.find((permission) => permission.metadata.name === 'perm-shop-wide')
    expect(absorbedBy?.status?.absorbedCount).toBe(1)

    const resolved = await agentApi.resolveAgentPermission('online-shop', 'perm-shop-wide')
    expect(resolved).toMatchObject({ objects: 12, namespaces: 2, truncated: false })
    expect(resolved.sample?.length).toBeGreaterThan(0)
  })

  it('creates an extra authorization bound to the session that owns it', async () => {
    const name = `perm-session-${Date.now().toString(36)}`
    const created = await agentApi.createAgentPermission({
      namespace: 'online-shop',
      name,
      cluster: 'production-shanghai',
      session: { name: 'sess-sandbox-deploy', namespace: 'online-shop', uid: 'sess-sandbox-deploy-uid' },
      namespaces: ['shop-staging'],
      kinds: ['apps/v1/Deployment'],
      tools: ['get_resource'],
      effect: 'Allow',
      ttl: '1h',
    })
    expect(created.spec.sessionRef).toEqual({
      name: 'sess-sandbox-deploy',
      namespace: 'online-shop',
      uid: 'sess-sandbox-deploy-uid',
    })
    expect(created.spec.groupRef).toBeUndefined()
    expect(created.spec.source).toBe('Manual')
    expect((await agentApi.listAgentPermissions('online-shop')).items.map((item) => item.metadata.name)).toContain(name)
    await agentApi.deleteAgentPermission('online-shop', name)
  })

  it('accepts a cluster query on normal-cluster calls and isolates groups per cluster', async () => {
    const members = await agentApi.listMembers('online-shop', 'shop-web', 'production-shanghai')
    expect(members.namespace).toBe('online-shop')
    expect(members.declared.map((member) => member.name)).toContain('env-shop-web-prod')
    expect(members.declared.find((member) => member.name === 'env-shop-web-prod')?.environmentName).toBe('在线商城生产环境')
    expect(members.derived.map((member) => member.name)).toContain('shop-web')

    const sessions = await agentApi.listSessions('online-shop', 'shop-web', 'production-shanghai')
    expect(sessions.items.map((session) => session.metadata.name)).toEqual(
      expect.arrayContaining(['sess-audit-readonly', 'sess-sandbox-deploy']),
    )
    const ready = await agentApi.getSession('online-shop', 'sess-audit-readonly', 'production-shanghai')
    expect(ready.status?.phase).toBe('Ready')

    const name = `normal-group-${Date.now().toString(36)}`
    const created = await agentApi.createResourceGroup({
      namespace: 'online-shop',
      name,
      cluster: 'production-shanghai',
      defaultMode: 'readonly',
    })
    expect(created.metadata.namespace).toBe('online-shop')
    expect(created.spec.cluster).toBe('production-shanghai')
    expect((await agentApi.listResourceGroups('online-shop', 'production-shanghai')).items.map((group) => group.metadata.name)).toContain(
      name,
    )
    // The same namespace addressed in another cluster does not list it.
    expect((await agentApi.listResourceGroups('online-shop', 'staging-hangzhou')).items.map((group) => group.metadata.name)).not.toContain(
      name,
    )
    await agentApi.deleteResourceGroup('online-shop', name, 'production-shanghai')
  })

  it('offers the namespace objects a person can declare next, excluding current members', async () => {
    const candidates = await agentApi.listMemberCandidates('online-shop', 'shop-web', 'production-shanghai')
    expect(candidates).toMatchObject({ group: 'shop-web', namespace: 'online-shop', cluster: 'production-shanghai' })
    expect(candidates.count).toBe(candidates.candidates.length)
    const keys = candidates.candidates.map((candidate) => `${candidate.kind}/${candidate.name}`)
    expect(keys).toEqual(
      expect.arrayContaining([
        'AgentEnvironment/env-order-preview',
        'AgentEnvironment/env-shop-web-canary',
        'ConfigMap/shop-web-config',
        'Deployment/order-service',
        'LogConfig/shop-stdout',
      ]),
    )
    expect(candidates.candidates.find((candidate) => candidate.name === 'env-shop-web-canary')).toMatchObject({
      apiVersion: 'app.kubecube.io/v1',
      kind: 'AgentEnvironment',
      name: 'env-shop-web-canary',
      environmentName: '在线商城金丝雀环境',
      templateName: 'builtin-agent-runtime',
    })
    expect(candidates.candidates.find((candidate) => candidate.name === 'shop-web-config')).toMatchObject({
      apiVersion: 'v1',
      kind: 'ConfigMap',
      name: 'shop-web-config',
    })
    // Current members and their derived objects, owned children, Secrets and
    // the platform denylist are never offered.
    expect(keys).not.toContain('Deployment/shop-web')
    expect(keys).not.toContain('AgentEnvironment/env-shop-web-prod')
    expect(keys).not.toContain('Secret/shop-registry')
    expect(keys).not.toContain('PersistentVolumeClaim/postgresql-data')
    expect(keys).not.toContain('Pod/shop-web-00-x7d9f')
    expect(candidates.candidates.every((candidate) => candidate.namespace === 'online-shop')).toBe(true)

    // The candidate read is gated by the declaration permission, like the write
    // it prepares for.
    window.localStorage.setItem('kubecube-mock-deny-member-declare', '1')
    try {
      await expect(agentApi.listMemberCandidates('online-shop', 'shop-web', 'production-shanghai')).rejects.toMatchObject({
        status: 403,
      })
    } finally {
      window.localStorage.removeItem('kubecube-mock-deny-member-declare')
    }
  })

  it('offers permission target kinds, objects with UIDs and metadata pairs', async () => {
    const options = await agentApi.listPermissionOptions('online-shop', 'shop-web', {
      cluster: 'production-shanghai',
      namespaces: ['online-shop'],
      kinds: ['apps/v1/ReplicaSet'],
    })
    expect(options).toMatchObject({ group: 'shop-web', namespace: 'online-shop', cluster: 'production-shanghai' })
    expect(options.kinds).toEqual(
      expect.arrayContaining([
        { apiVersion: 'apps/v1', kind: 'Deployment' },
        { apiVersion: 'v1', kind: 'ConfigMap' },
      ]),
    )
    expect(options.kinds?.some((kind) => kind.kind === 'Secret')).toBe(false)
    expect(options.objects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          apiVersion: 'apps/v1',
          kind: 'Deployment',
          namespace: 'online-shop',
          name: 'shop-web',
          uid: 'deployment-shop-web',
        }),
        expect.objectContaining({ kind: 'ReplicaSet', name: 'shop-web-6d8f', uid: 'replicaset-shop-web-6d8f' }),
      ]),
    )
    expect(options.labels).toEqual(expect.arrayContaining([{ key: 'app', value: 'shop-web' }]))
    expect(options.annotations).toEqual(expect.arrayContaining([{ key: 'deployment.kubernetes.io/revision', value: '2' }]))
    expect(options.truncated).toBe(false)

    window.localStorage.setItem('kubecube-mock-deny-permission-create', '1')
    try {
      await expect(
        agentApi.listPermissionOptions('online-shop', 'shop-web', {
          cluster: 'production-shanghai',
          namespaces: ['online-shop'],
        }),
      ).rejects.toMatchObject({ status: 403 })
    } finally {
      window.localStorage.removeItem('kubecube-mock-deny-permission-create')
    }
  })

  it('creates a session with 202 and no token, then issues the token once it is Ready', async () => {
    const name = `sess-contract-${Date.now().toString(36)}`
    const created = await agentApi.createSession('online-shop', 'shop-web', { name, mode: 'readonly', client: 'vitest' })
    expect(created.metadata.name).toBe(name)
    expect(created.status?.phase).toBe('Pending')
    expect(created).not.toHaveProperty('token')

    // A Pending session refuses a token: the human API's ordering is the point.
    await expect(agentApi.issueSessionToken('online-shop', name)).rejects.toMatchObject({ status: 409 })

    await wait(1000)
    const ready = await agentApi.getSession('online-shop', name)
    expect(ready.status?.phase).toBe('Ready')

    const issued = await agentApi.issueSessionToken('online-shop', name)
    expect(issued.token).toMatch(/^mcp_/)
    expect(issued.session.status?.tokenJTI).toBeTruthy()

    // The string is never stored: a later read only carries the jti.
    const reloaded = await agentApi.getSession('online-shop', name)
    expect(JSON.stringify(reloaded)).not.toContain(issued.token)
  })

  it('creates a session with an embedded policy and sends an explicit recreate policy on rebuild', async () => {
    const name = `sess-policy-${Date.now().toString(36)}`
    const created = await agentApi.createSession('online-shop', 'shop-web', {
      name,
      mode: 'readonly',
      modificationApproval: {
        defaultAction: 'Manual',
        decisionTimeout: '9m',
        allowedTools: ['request_scale_workload'],
        defaultApprovedMembers: [
          {
            cluster: 'production-shanghai',
            namespace: 'online-shop',
            kind: 'Deployment',
            name: 'shop-web',
            uid: '',
            tools: ['request_scale_workload'],
          },
        ],
      },
    })
    expect(created.spec.modificationApproval?.defaultApprovedMembers?.[0]?.uid).toBe('deployment-shop-web')
    expect(created.spec.modificationApproval).not.toHaveProperty('scope')

    await agentApi.revokeSession('online-shop', name)
    // `recreate: true` is a top-level field: the mock would answer 409 without
    // it, and the explicit `{}` must clear the inherited policy.
    const rebuilt = await agentApi.createSession('online-shop', 'shop-web', {
      name,
      mode: 'readonly',
      recreate: true,
      modificationApproval: {},
    })
    expect(rebuilt.metadata.uid).not.toBe(created.metadata.uid)
    expect(rebuilt.spec.modificationApproval).toBeUndefined()
    expect((await agentApi.getSession('online-shop', name)).metadata.uid).toBe(rebuilt.metadata.uid)
  })

  it('replaces and clears the embedded policy through the session PUT route', async () => {
    const name = `sess-policy-put-${Date.now().toString(36)}`
    await agentApi.createSession('online-shop', 'shop-web', { name, mode: 'readonly' })
    const updated = await agentApi.updateSessionModificationApproval(
      'online-shop',
      name,
      {
        decisionTimeout: '8m',
        defaultApprovedMembers: [
          {
            cluster: 'production-shanghai',
            namespace: 'online-shop',
            kind: 'Deployment',
            name: 'shop-web',
            uid: '',
            tools: ['request_scale_workload'],
          },
        ],
      },
      'production-shanghai',
    )
    expect(updated.spec.modificationApproval).toMatchObject({
      decisionTimeout: '8m',
      defaultApprovedMembers: [{ uid: 'deployment-shop-web', tools: ['request_scale_workload'] }],
    })
    expect((await agentApi.getSession('online-shop', name)).spec.modificationApproval).toEqual(updated.spec.modificationApproval)

    const cleared = await agentApi.updateSessionModificationApproval('online-shop', name, {}, 'production-shanghai')
    expect(cleared.spec.modificationApproval).toBeUndefined()
    expect((await agentApi.getSession('online-shop', name)).spec.modificationApproval).toBeUndefined()
  })

  it('answers a request view with the verdict that travels beside the object', async () => {
    // The verdict is the backend's, not the console's: the row carries the
    // request, whether this caller may decide it, and the tenant it belongs to.
    const list = await agentApi.listPermissionRequests()
    const row = list.items.find((view) => view.request.metadata.name === 'pr-3d91c4a0b7f18e22')
    expect(row?.request.status?.phase).toBe('Pending')
    expect(row?.access).toBe('decide')
    expect(row?.decidable).toBe(true)
    expect(row?.tenant).toBeTruthy()
    expect(row?.decisionAction).toBe('approve')
    expect(row?.escalated).toBe(false)

    const detail = await agentApi.getPermissionRequest('online-shop', 'pr-3d91c4a0b7f18e22')
    expect(detail.request.status?.phase).toBe('Pending')
    expect(detail.request.status?.requiredApprovers).toBe(1)
    expect(detail.decidable).toBe(true)
  })

  it('shares a private read request with a reviewer only after the owner explicitly asks', async () => {
    const name = 'pr-3d91c4a0b7f18e22'
    const original = agentPermissionRequests[0]
    agentPermissionRequests[0] = structuredClone(original)
    try {
      window.localStorage.setItem('kubecube-mock-role', 'reviewer')
      expect((await agentApi.listPermissionRequests()).total).toBe(0)
      await expect(agentApi.getPermissionRequest('online-shop', name)).rejects.toMatchObject({ status: 403 })
      await expect(agentApi.resolvePermissionRequest('online-shop', name)).rejects.toMatchObject({ status: 403 })

      window.localStorage.setItem('kubecube-mock-role', 'user')
      expect((await agentApi.getPermissionRequest('online-shop', name)).decisionAction).toBe('escalate')
      await expect(agentApi.approvePermissionRequest('online-shop', name)).rejects.toMatchObject({ status: 409 })
      await agentApi.approvePermissionRequest('online-shop', name, { escalate: true })
      expect(await agentApi.getPermissionRequest('online-shop', name)).toMatchObject({
        escalated: true,
        decisionAction: 'none',
        decidable: false,
      })

      window.localStorage.setItem('kubecube-mock-role', 'reviewer')
      expect(await agentApi.getPermissionRequest('online-shop', name)).toMatchObject({ decisionAction: 'review', decidable: true })
      await agentApi.approvePermissionRequest('online-shop', name)
      expect((await agentApi.getPermissionRequest('online-shop', name)).request.status?.approvals).toEqual([
        { user: 'demo-reviewer', at: expect.any(String) },
      ])
    } finally {
      window.localStorage.removeItem('kubecube-mock-role')
      agentPermissionRequests[0] = original
    }
  })

  it('records an approval on the ledger and answers a 202 receipt', async () => {
    const receipt = await agentApi.approvePermissionRequest('online-shop', 'pr-3d91c4a0b7f18e22')
    expect(receipt.requestId).toBe('pr-3d91c4a0b7f18e22')
    expect(receipt.kind).toBe('PermissionRequest')
    expect(receipt.nextAction).toBe('await')

    const after = await agentApi.listPermissionRequests()
    const updated = after.items.find((view) => view.request.metadata.name === 'pr-3d91c4a0b7f18e22')
    expect(updated?.request.status?.approvals?.length).toBe(1)
  })

  it('reads the request scope preview as a count and lines a reader can use', async () => {
    const preview = await agentApi.resolvePermissionRequest('online-shop', 'pr-3d91c4a0b7f18e22')
    expect(preview.objects).toBe(6)
    expect(preview.namespaces).toBe(1)
    // The backend's sample is a list of objects; the console shows lines. Both
    // spellings must normalise to the same strings.
    expect(preview.sample?.length).toBeGreaterThan(0)
    expect(preview.sample?.[0]).toBe('shop-staging/Deployment/shop-web')
  })

  it('carries the covering authorization in an authorization preview', async () => {
    // The backend has always answered `absorbedBy`; the console used to drop it,
    // which hid from a reviewer that a wider grant already covers this scope.
    const preview = await agentApi.resolveAgentPermission('online-shop', 'perm-shop-label')
    expect(preview.absorbedBy).toBe('perm-shop-wide')

    const baseline = await agentApi.resolveAgentPermission('online-shop', 'baseline-shop-web')
    expect(baseline.source).toBe('Baseline')
    expect(baseline.members).toBe(5)
  })

  it('reads both halves of a scope preview through one reader', async () => {
    // The permission half is stated as data, not left to the console's own reading
    // of the spec: "is this too wide?" is a question about the permission, and an
    // object count alone cannot answer it. Both endpoints answer the same shape,
    // and reading them through two copies of the mapping is how one of them ends
    // up without a field the other has.
    const authorization = await agentApi.resolveAgentPermission('online-shop', 'perm-shop-wide')
    expect(authorization.tools).toEqual(['get_resource', 'get_events', 'get_logs'])
    expect(authorization.kinds).toEqual(['apps/v1/Deployment', 'v1/ConfigMap'])
    expect(authorization.matchLabels).toEqual({ app: 'shop-web' })
    expect(authorization.byKind).toEqual({ Deployment: 9, ConfigMap: 3 })
    expect(authorization.source).toBe('Manual')

    const request = await agentApi.resolvePermissionRequest('online-shop', 'pr-3d91c4a0b7f18e22')
    expect(request.tools).toEqual(['get_resource'])
    expect(request.request).toBe('pr-3d91c4a0b7f18e22')
    expect(request.source).toBe('Request')
  })

  it('revokes and deletes an authorization whose phase was never written', async () => {
    // A Request-sourced authorization carries no status.phase until a lifecycle
    // pass stamps one. The console used to print a Pending it invented and to
    // hide every action behind `phase === 'Active'`, so a row like this had no
    // way out; the API accepted both calls all along.
    const listed = await agentApi.listAgentPermissions()
    const row = listed.items.find((permission) => permission.metadata.name === 'perm-shop-request')
    expect(row).toBeTruthy()
    expect(row?.status?.phase).toBeUndefined()

    const revoked = await agentApi.revokeAgentPermission('online-shop', 'perm-shop-request')
    expect(revoked.status?.phase).toBe('Revoked')

    await agentApi.deleteAgentPermission('online-shop', 'perm-shop-request')
    const after = await agentApi.listAgentPermissions()
    expect(after.items.map((permission) => permission.metadata.name)).not.toContain('perm-shop-request')
  })

  it('records a pause on the baseline instead of pretending a phase will hold', async () => {
    // The baseline's phase is derived from whether the group still has a
    // session, so a revoked phase alone is recomputed back to Active on the
    // next pass - which is what made the old button answer 200 and change
    // nothing. The decision travels in the annotation, and the console reads it.
    const listed = await agentApi.listAgentPermissions()
    const baseline = listed.items.find((permission) => permission.spec.source === 'Baseline')
    expect(baseline).toBeTruthy()

    const paused = await agentApi.revokeAgentPermission(baseline?.metadata.namespace || '', baseline?.metadata.name || '')
    expect(paused.status?.phase).toBe('Revoked')
    expect(paused.metadata.annotations?.['kubecube.io/agent-baseline-paused']).toBe('true')

    const restored = await agentApi.restoreAgentPermission(baseline?.metadata.namespace || '', baseline?.metadata.name || '')
    expect(restored.metadata.annotations?.['kubecube.io/agent-baseline-paused']).toBeUndefined()
    // The phase is left for the controller to recompute from the group, so a
    // restore does not claim Active by itself.
    expect(restored.status?.phase).toBe('Revoked')
  })

  it('keeps change-request evidence bound to its change set and answers a receipt', async () => {
    const detail = await agentApi.getChangeRequest('online-shop', 'cr-7a12c4e9d0b3')
    expect(detail.spec.changeSet.digest).toBe(detail.spec.evidence?.digest)
    expect(detail.spec.evidence?.dryRun).toBe('passed')
    expect(detail.spec.evidence?.policy).toBe('passed')
    expect(detail.spec.evidence?.smokeTest).toBe('passed')
    expect(detail.status?.requiredApprovers).toBe(2)

    const receipt = await agentApi.approveChangeRequest('online-shop', 'cr-7a12c4e9d0b3')
    expect(receipt.kind).toBe('ChangeRequest')
    expect(['Pending', 'Accepted']).toContain(receipt.phase)
  })
})

describe('namespace-grain agent workspaces', () => {
  const grainCluster = 'vendor-suzhou'
  const grainNamespace = 'vendor-prod'

  it('addresses groups by cluster and logical member namespace and supports CRUD', async () => {
    const grain = await agentApi.listResourceGroups(grainNamespace, grainCluster)
    expect(grain.items.map((group) => group.metadata.name)).toContain('vendor-portal')
    expect(grain.items.every((group) => group.spec.cluster === grainCluster && group.metadata.namespace === grainNamespace)).toBe(true)

    const normal = await agentApi.listResourceGroups('online-shop', 'production-shanghai')
    expect(normal.items.map((group) => group.metadata.name)).toContain('shop-web')
    expect(normal.items.map((group) => group.metadata.name)).not.toContain('vendor-portal')
    // Grain objects are addressed through their cluster context, never through
    // the platform-wide list.
    const platformWide = await agentApi.listResourceGroups()
    expect(platformWide.items.map((group) => group.metadata.name)).toContain('shop-web')
    expect(platformWide.items.map((group) => group.metadata.name)).not.toContain('vendor-portal')
    // Without the cluster context even the logical namespace does not reach a
    // grain object, mirroring its derived storage address.
    expect((await agentApi.listResourceGroups(grainNamespace)).items).toHaveLength(0)
    await expect(agentApi.getResourceGroup(grainNamespace, 'vendor-portal')).rejects.toMatchObject({ status: 404 })

    const name = `grain-group-${Date.now().toString(36)}`
    const created = await agentApi.createResourceGroup({
      namespace: grainNamespace,
      name,
      cluster: grainCluster,
      defaultMode: 'readonly',
    })
    expect(created.metadata.namespace).toBe(grainNamespace)
    expect(created.spec.cluster).toBe(grainCluster)
    expect(created.spec.agent?.defaultMode).toBe('readonly')
    expect(created.status?.phase).toBe('Pending')

    await expect(agentApi.getResourceGroup(grainNamespace, name, grainCluster)).resolves.toMatchObject({
      metadata: { name, namespace: grainNamespace },
      spec: { cluster: grainCluster },
    })
    await expect(agentApi.getResourceGroup(grainNamespace, name, 'production-shanghai')).rejects.toMatchObject({ status: 404 })

    const patched = await agentApi.patchResourceGroup(grainNamespace, name, { spec: { displayName: '受限更新' } }, grainCluster)
    expect(patched.spec.displayName).toBe('受限更新')
    await expect(
      agentApi.patchResourceGroup(grainNamespace, name, { spec: { agent: { defaultMode: 'sandbox' } } }, grainCluster),
    ).rejects.toMatchObject({ status: 400 })
    await expect(
      agentApi.patchResourceGroup(grainNamespace, name, { spec: { cluster: 'production-shanghai' } }, grainCluster),
    ).rejects.toMatchObject({ status: 400 })

    await agentApi.deleteResourceGroup(grainNamespace, name, grainCluster)
    await expect(agentApi.getResourceGroup(grainNamespace, name, grainCluster)).rejects.toMatchObject({ status: 404 })

    // A grain group cannot default to sandbox, must stay on its grain cluster,
    // and must live in the grain's one managed namespace.
    await expect(
      agentApi.createResourceGroup({ namespace: grainNamespace, name: `${name}-sandbox`, cluster: grainCluster, defaultMode: 'sandbox' }),
    ).rejects.toMatchObject({ status: 400 })
    await expect(
      agentApi.createResourceGroup({ namespace: grainNamespace, name: `${name}-wrong-cluster`, cluster: 'production-shanghai' }),
    ).rejects.toMatchObject({ status: 400 })
    await expect(
      agentApi.createResourceGroup({ namespace: 'online-shop', name: `${name}-wrong-ns`, cluster: grainCluster }),
    ).rejects.toMatchObject({ status: 400 })
  })

  it('lists grain ordinary members and refuses binding its environment anchors', async () => {
    await expect(agentApi.listMembers(grainNamespace, 'vendor-portal')).rejects.toMatchObject({ status: 404 })
    const before = await agentApi.listMembers(grainNamespace, 'vendor-portal', grainCluster)
    expect(before.namespace).toBe(grainNamespace)
    expect(before.groupUID).toBeTruthy()
    expect(before.declared.map((member) => `${member.kind}/${member.name}`)).toEqual(['Deployment/vendor-portal'])
    expect(before.derived).toEqual([])

    await expect(
      agentApi.declareMember(
        grainNamespace,
        'vendor-portal',
        { apiVersion: 'app.kubecube.io/v1', kind: 'AgentEnvironment', name: 'env-vendor' },
        grainCluster,
      ),
    ).rejects.toMatchObject({ status: 400 })
    await expect(
      agentApi.releaseMember(grainNamespace, 'vendor-portal', 'AgentEnvironment', 'env-vendor', 'app.kubecube.io/v1', grainCluster),
    ).rejects.toMatchObject({ status: 400 })

    // Ordinary Kubernetes resources remain declarable in a grain workspace.
    await agentApi.declareMember(
      grainNamespace,
      'vendor-portal',
      { apiVersion: 'apps/v1', kind: 'Deployment', name: 'vendor-portal-api' },
      grainCluster,
    )
    const declared = await agentApi.listMembers(grainNamespace, 'vendor-portal', grainCluster)
    expect(declared.declared.map((member) => `${member.kind}/${member.name}`)).toEqual(
      expect.arrayContaining(['Deployment/vendor-portal', 'Deployment/vendor-portal-api']),
    )
    await agentApi.releaseMember(grainNamespace, 'vendor-portal', 'Deployment', 'vendor-portal-api', 'apps/v1', grainCluster)
    expect((await agentApi.listMembers(grainNamespace, 'vendor-portal', grainCluster)).declared.map((member) => member.name)).toEqual([
      'vendor-portal',
    ])
  })

  it('offers ordinary namespace candidates in a grain workspace', async () => {
    const candidates = await agentApi.listMemberCandidates(grainNamespace, 'vendor-portal', grainCluster)
    const keys = candidates.candidates.map((candidate) => `${candidate.kind}/${candidate.name}`)
    expect(keys).toEqual(
      expect.arrayContaining(['ConfigMap/vendor-portal-config', 'Deployment/vendor-portal-api', 'Service/vendor-portal']),
    )
    expect(keys).not.toContain('Deployment/vendor-portal')
    expect(keys).not.toContain('Secret/shop-registry')
    expect(candidates.candidates.every((candidate) => candidate.kind !== 'AgentEnvironment')).toBe(true)
    await expect(agentApi.listMemberCandidates(grainNamespace, 'vendor-portal')).rejects.toMatchObject({ status: 404 })
  })

  it('creates, lists, reads, connects and revokes readonly sessions in a grain group', async () => {
    const sessionName = `grain-session-${Date.now().toString(36)}`

    // Sandbox mode, a sandbox TTL and write tools are all refused explicitly.
    await expect(
      agentApi.createSession(grainNamespace, 'vendor-portal', { name: `${sessionName}-sandbox`, mode: 'sandbox' }, grainCluster),
    ).rejects.toMatchObject({ status: 400 })
    await expect(
      agentApi.createSession(grainNamespace, 'vendor-portal', { name: `${sessionName}-ttl`, mode: 'readonly', ttl: '1h' }, grainCluster),
    ).rejects.toMatchObject({ status: 400 })
    await expect(
      request({
        url: '/api/v1/cube/resourcegroups/vendor-prod/vendor-portal/sessions',
        method: 'POST',
        params: { cluster: grainCluster },
        data: {
          apiVersion: 'app.kubecube.io/v1',
          kind: 'AgentSession',
          metadata: { name: `${sessionName}-tools`, namespace: grainNamespace },
          spec: { mode: 'readonly', tools: ['sandbox_apply'] },
        },
      }),
    ).rejects.toMatchObject({ status: 400 })

    const created = await agentApi.createSession(
      grainNamespace,
      'vendor-portal',
      { name: sessionName, mode: 'readonly', client: 'vitest' },
      grainCluster,
    )
    expect(created.metadata.name).toBe(sessionName)
    expect(created.metadata.namespace).toBe(grainNamespace)
    expect(created.spec.groupRef).toMatchObject({ cluster: grainCluster, namespace: grainNamespace })
    expect(created.spec.mode).toBe('readonly')
    expect(created.spec.sandbox).toBeUndefined()
    expect(created.status?.phase).toBe('Pending')
    await expect(agentApi.getSession(grainNamespace, sessionName)).rejects.toMatchObject({ status: 404 })

    // A Pending session still refuses a token.
    await expect(agentApi.issueSessionToken(grainNamespace, sessionName, grainCluster)).rejects.toMatchObject({ status: 409 })

    await wait(1000)
    const ready = await agentApi.getSession(grainNamespace, sessionName, grainCluster)
    expect(ready.status?.phase).toBe('Ready')
    // The same logical namespace under another cluster cannot read it.
    await expect(agentApi.getSession(grainNamespace, sessionName, 'production-shanghai')).rejects.toMatchObject({ status: 404 })

    const listed = await agentApi.listSessions(grainNamespace, 'vendor-portal', grainCluster)
    const row = listed.items.find((session) => session.metadata.name === sessionName)
    expect(row?.metadata.namespace).toBe(grainNamespace)
    expect(row?.spec.groupRef.namespace).toBe(grainNamespace)
    expect(row?.spec.groupRef.cluster).toBe(grainCluster)
    expect(row?.spec.mode).toBe('readonly')

    const issued = await agentApi.issueSessionToken(grainNamespace, sessionName, grainCluster)
    expect(issued.token).toMatch(/^mcp_/)
    expect(issued.session.status?.tokenJTI).toBeTruthy()

    const revoked = await agentApi.revokeSession(grainNamespace, sessionName, grainCluster)
    expect(revoked.status?.phase).toBe('Revoked')
  })

  it('refuses the authorization and approval families in a grain workspace but keeps them for normal clusters', async () => {
    for (const [path, expected] of [
      ['/api/v1/cube/agentpermissions', 'manual authorizations'],
      ['/api/v1/cube/permissionrequests', 'permission requests'],
      ['/api/v1/cube/changerequests', 'change requests'],
    ] as const) {
      const failure = await request({ url: path, params: { cluster: grainCluster, namespace: grainNamespace } }).catch(
        (caught: unknown) => caught,
      )
      expect(failure).toMatchObject({ status: 400 })
      expect(String((failure as Error).message)).toContain(expected)
    }
    // Even without a cluster query, a grain namespace is not a normal queue.
    await expect(agentApi.listAgentPermissions(grainNamespace)).rejects.toMatchObject({ status: 400 })

    // Normal workspaces keep the queues they always had.
    const permissions = await agentApi.listAgentPermissions('online-shop')
    expect(permissions.items.map((permission) => permission.metadata.name)).toContain('perm-shop-wide')
    await expect(agentApi.listPermissionRequests({ namespace: 'online-shop' })).resolves.toMatchObject({ total: 1 })
    await expect(agentApi.listChangeRequests('online-shop')).resolves.toMatchObject({ total: 1 })
  })

  it('lets only a platform administrator operate a grain workspace', async () => {
    await expect(
      canAccessResource({
        user: 'admin',
        cluster: grainCluster,
        namespace: grainNamespace,
        verb: 'create',
        resource: 'resourcegroups',
      }),
    ).resolves.toBe(true)

    window.localStorage.setItem('kubecube-mock-role', 'tenant')
    try {
      await expect(
        canAccessResource({
          user: 'admin',
          cluster: grainCluster,
          namespace: grainNamespace,
          verb: 'create',
          resource: 'resourcegroups',
        }),
      ).resolves.toBe(false)
      await expect(agentApi.listResourceGroups(grainNamespace, grainCluster)).rejects.toMatchObject({ status: 403 })
    } finally {
      window.localStorage.removeItem('kubecube-mock-role')
    }
  })

  it('patches the resource group access-policy fields the group editor sends', async () => {
    const policy = {
      readPolicy: { allowMembers: true, contents: ['configmaps'] },
      operationLimits: [{ operation: 'apply', action: 'ChangeRequest' as const }],
      environmentPolicy: {
        allowedCapabilities: ['status', 'access'],
        deniedCapabilities: ['shell'],
      },
      helmBindings: [
        {
          cluster: 'production-shanghai',
          namespace: 'online-shop',
          name: 'shop-web-release',
          uid: 'helm-release-shop-web-uid',
          chartVersion: '1.2.0',
          revision: 4,
          resources: [
            {
              apiVersion: 'apps/v1',
              kind: 'Deployment',
              name: 'shop-web',
              namespace: 'online-shop',
              uid: 'deployment-shop-web',
            },
          ],
        },
      ],
    }
    const patched = await agentApi.patchResourceGroup('online-shop', 'shop-web', { spec: policy })
    expect(patched.spec.readPolicy).toEqual(policy.readPolicy)
    expect(patched.spec.operationLimits).toEqual(policy.operationLimits)
    expect(patched.spec.environmentPolicy).toEqual(policy.environmentPolicy)
    expect(patched.spec.helmBindings).toEqual(policy.helmBindings)
  })

  it('previews a Helm Release binding and only writes it after the digest is confirmed', async () => {
    const preview = await agentApi.bindHelmRelease('online-shop', 'shop-web', { name: 'order-cache-release' }, 'production-shanghai')
    expect(preview.binding).toMatchObject({
      cluster: 'production-shanghai',
      namespace: 'online-shop',
      name: 'order-cache-release',
    })
    expect(preview.binding.resources?.length).toBeGreaterThan(0)
    expect(preview.digest).toBeTruthy()

    const before = await agentApi.getResourceGroup('online-shop', 'shop-web', 'production-shanghai')
    expect(before.spec.helmBindings?.some((binding) => binding.name === 'order-cache-release')).toBe(false)

    await expect(
      agentApi.bindHelmRelease(
        'online-shop',
        'shop-web',
        { name: 'order-cache-release', confirm: true, digest: 'stale-digest' },
        'production-shanghai',
      ),
    ).rejects.toMatchObject({ status: 409 })

    const confirmed = await agentApi.bindHelmRelease(
      'online-shop',
      'shop-web',
      { name: 'order-cache-release', confirm: true, digest: preview.digest },
      'production-shanghai',
    )
    expect(confirmed.binding.name).toBe('order-cache-release')

    const after = await agentApi.getResourceGroup('online-shop', 'shop-web', 'production-shanghai')
    expect(after.spec.helmBindings?.some((binding) => binding.name === 'order-cache-release')).toBe(true)

    await expect(
      agentApi.bindHelmRelease('online-shop', 'shop-web', { name: 'order-cache-release' }, 'production-shanghai'),
    ).rejects.toMatchObject({ status: 409 })
  })
})
