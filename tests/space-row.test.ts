import { describe, expect, it } from 'vitest'
import type { Subnamespace } from '@/api/cluster'
import { spaceRow } from '@/plugins/platform-cluster/space-row'

describe('spaceRow', () => {
  it('reads the namespaceBody wrapper returned by the live API', () => {
    const space: Subnamespace = {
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
    }

    expect(spaceRow(space)).toEqual({
      key: 'pivot-cluster/space-e2e',
      cluster: 'pivot-cluster',
      namespace: 'space-e2e',
      tenant: 'tenant-e2e',
      project: 'proj-e2e',
      status: 'Active',
      unmanaged: false,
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
    ).toMatchObject({
      key: 'pivot-cluster/legacy-import',
      tenant: '',
      project: '',
      unmanaged: true,
    })
  })
})
