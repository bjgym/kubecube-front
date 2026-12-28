import { msg } from '@/shell/i18n/messages'
import type { KubeResource } from '@/types/api'

/**
 * A Deployment's revision history.
 *
 * The Vue detail page filtered a Deployment's Pods between the current revision
 * and the historical ones, showed a 版本 column, and let the filter reach the
 * event/condition/log tabs. The React page lists all Pods together, so a rollout
 * that is half-way through shows old and new side by side with nothing saying
 * which is which -- and a Pod left over from a failed three-revisions-ago rollout
 * looks like a live replica.
 */

/** The revision number a Deployment's ReplicaSet declares in its annotation. */
export const REVISION_ANNOTATION = 'deployment.kubernetes.io/revision'

function record(value: unknown): Record<string, any> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, any>) : {}
}

/** The revision a ReplicaSet belongs to, or null when the annotation is absent. */
export function revisionOf(replicaSet: KubeResource): number | null {
  const raw = record(replicaSet.metadata.annotations)[REVISION_ANNOTATION]
  const value = Number(raw)
  return Number.isFinite(value) && value > 0 ? value : null
}

/** The Deployment's newest revision, which is the one a rollout is moving to. */
export function currentRevision(replicaSets: KubeResource[]): number | null {
  const revisions = replicaSets.map(revisionOf).filter((value): value is number => value !== null)
  if (!revisions.length) return null
  return Math.max(...revisions)
}

export interface RevisionRow {
  revision: number
  replicaSets: string[]
  /** The Pod names that belong to this revision's ReplicaSets. */
  pods: string[]
  /** `current` when this is the newest revision, `history` otherwise. */
  state: 'current' | 'history'
  /** The newest revision is the one being rolled out; the rest are history. */
  desired: number | null
  available: number | null
}

/**
 * Folds the ReplicaSets of a Deployment into one row per revision.
 *
 * Kubernetes creates one ReplicaSet per revision, but a failed rollout can leave
 * two ReplicaSets with the same revision number, and a rolled-down revision
 * keeps its ReplicaSet at zero replicas. Grouping by the number rather than by
 * the ReplicaSet is what makes the list readable.
 */
export function revisionRows(deployment: KubeResource, replicaSets: KubeResource[], pods: KubeResource[]): RevisionRow[] {
  const current = currentRevision(replicaSets)
  const byRevision = new Map<number, { replicaSets: KubeResource[] }>()
  for (const set of replicaSets) {
    const revision = revisionOf(set)
    if (revision === null) continue
    const entry = byRevision.get(revision) || { replicaSets: [] }
    entry.replicaSets.push(set)
    byRevision.set(revision, entry)
  }
  const podOwnerUids = new Map<string, string>()
  for (const pod of pods) {
    for (const ref of record(pod.metadata).ownerReferences || []) {
      const uid = String(record(ref).uid || '')
      if (uid) podOwnerUids.set(pod.metadata.name, uid)
    }
  }
  void deployment
  return [...byRevision.entries()]
    .sort((left, right) => right[0] - left[0])
    .map(([revision, entry]) => {
      const uids = new Set(entry.replicaSets.map((set) => String(set.metadata.uid || '')).filter(Boolean))
      return {
        revision,
        replicaSets: entry.replicaSets.map((set) => set.metadata.name),
        pods: pods.filter((pod) => uids.has(podOwnerUids.get(pod.metadata.name) || '')).map((pod) => pod.metadata.name),
        state: revision === current ? 'current' : 'history',
        desired: sumOf(entry.replicaSets, (set) => Number(record(set.status).replicas ?? 0)),
        available: sumOf(entry.replicaSets, (set) => Number(record(set.status).availableReplicas ?? 0)),
      }
    })
}

function sumOf(items: KubeResource[], pick: (item: KubeResource) => number): number {
  return items.reduce((total, item) => total + (Number.isFinite(pick(item)) ? pick(item) : 0), 0)
}

/** The label the filter offers for a revision; the current one is named. */
export function revisionLabel(row: RevisionRow): string {
  return row.state === 'current' ? msg('当前版本 r{{0}}', row.revision) : msg('历史版本 r{{0}}', row.revision)
}

/** Keeps only the Pods of the chosen revision; `all` keeps every Pod. */
export function filterPodsByRevision(pods: KubeResource[], rows: RevisionRow[], revision: number | 'all'): KubeResource[] {
  if (revision === 'all') return pods
  const row = rows.find((entry) => entry.revision === revision)
  if (!row) return pods
  return pods.filter((pod) => row.pods.includes(pod.metadata.name))
}
