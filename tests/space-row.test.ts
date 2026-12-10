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
    ).toMatchObject({
      key: 'pivot-cluster/legacy-import',
      tenant: '',
      project: '',
      level: '',
      unmanaged: true,
      quotaMissing: false,
    })
  })

  // A space adopted without a quota is a managed space the platform does not
  // bound. The backend says so on the row, and the console has to carry the flag
  // through rather than infer it from a missing tenant or project.
  it('carries the backend\u0027s quotaMissing flag for a managed space without a quota', () => {
    expect(
      spaceRow({
        namespace: 'hand-built',
        cluster: 'pivot-cluster',
        tenant: 'tenant-e2e',
        project: 'proj-e2e',
        quotaMissing: true,
        namespaceBody: {
          metadata: {
            name: 'hand-built',
            labels: {
              'kubecube.io/namespace-owner': 'project-proj-e2e',
              'kubecube.io/namespace-tenant': 'tenant-e2e',
              'kubecube.io/namespace-level': 'space',
            },
          },
          status: { phase: 'Active' },
        },
      }),
    ).toMatchObject({
      level: 'space',
      unmanaged: false,
      quotaMissing: true,
    })
  })
})
