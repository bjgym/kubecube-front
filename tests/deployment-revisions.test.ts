import { describe, expect, it } from 'vitest'
import {
  currentRevision,
  filterPodsByRevision,
  revisionLabel,
  revisionOf,
  revisionRows,
  REVISION_ANNOTATION,
} from '@/domain/deployment-revisions'
import type { KubeResource } from '@/types/api'

const set = (name: string, revision: string | undefined, uid: string, replicas = 1, available = 1): KubeResource =>
  ({
    metadata: { name, uid, annotations: revision ? { [REVISION_ANNOTATION]: revision } : {} },
    status: { replicas, availableReplicas: available },
  }) as unknown as KubeResource

const pod = (name: string, ownerUid: string): KubeResource =>
  ({ metadata: { name, ownerReferences: [{ uid: ownerUid, kind: 'ReplicaSet' }] } }) as unknown as KubeResource

const deployment = { metadata: { name: 'shop-web' } } as unknown as KubeResource
const sets = [set('shop-web-1', '1', 'uid-1', 0, 0), set('shop-web-2', '2', 'uid-2', 2, 1), set('shop-web-3', '3', 'uid-3', 2, 2)]
const pods = [pod('shop-web-a', 'uid-1'), pod('shop-web-b', 'uid-2'), pod('shop-web-c', 'uid-3'), pod('shop-web-d', 'uid-3')]

describe('revision number', () => {
  it('reads the annotation and treats a missing or invalid one as unknown', () => {
    expect(revisionOf(set('x', '7', 'u'))).toBe(7)
    expect(revisionOf(set('x', undefined, 'u'))).toBeNull()
    expect(revisionOf(set('x', 'zero', 'u'))).toBeNull()
    expect(revisionOf(set('x', '0', 'u'))).toBeNull()
  })

  it('names the newest revision as current', () => {
    expect(currentRevision(sets)).toBe(3)
    expect(currentRevision([set('x', undefined, 'u')])).toBeNull()
  })
})

describe('revision rows', () => {
  it('groups the replicas by revision, newest first, and marks which is current', () => {
    const rows = revisionRows(deployment, sets, pods)
    expect(rows.map((row) => [row.revision, row.state])).toEqual([
      [3, 'current'],
      [2, 'history'],
      [1, 'history'],
    ])
  })

  it('attaches each Pod to the ReplicaSet that owns it', () => {
    const rows = revisionRows(deployment, sets, pods)
    expect(rows.find((row) => row.revision === 3)?.pods).toEqual(['shop-web-c', 'shop-web-d'])
    expect(rows.find((row) => row.revision === 1)?.pods).toEqual(['shop-web-a'])
  })

  it('sums the replicas of several ReplicaSets sharing one revision', () => {
    const rows = revisionRows(deployment, [set('a', '2', 'u1', 1, 1), set('b', '2', 'u2', 2, 0)], [])
    expect(rows).toHaveLength(1)
    expect(rows[0]!.desired).toBe(3)
    expect(rows[0]!.available).toBe(1)
  })

  it('labels the current and the historical revisions', () => {
    const rows = revisionRows(deployment, sets, pods)
    expect(revisionLabel(rows[0]!)).toContain('当前版本')
    expect(revisionLabel(rows[1]!)).toContain('历史版本')
  })
})

describe('filtering pods by revision', () => {
  it('keeps the Pods of the chosen revision and everything for "all"', () => {
    const rows = revisionRows(deployment, sets, pods)
    expect(filterPodsByRevision(pods, rows, 'all')).toHaveLength(4)
    expect(filterPodsByRevision(pods, rows, 3).map((entry) => entry.metadata.name)).toEqual(['shop-web-c', 'shop-web-d'])
  })

  it('falls back to every Pod when the revision is unknown', () => {
    const rows = revisionRows(deployment, sets, pods)
    expect(filterPodsByRevision(pods, rows, 99)).toHaveLength(4)
  })
})
