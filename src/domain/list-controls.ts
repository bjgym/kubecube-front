import { msg } from '@/shell/i18n/messages'
/**
 * The list controls the Vue console offered on every resource list, and which
 * the rewrite lost: a debounced search, a server-side sort, an auto refresh,
 * multi-select with a batch delete, and a persisted page state.
 *
 * The pieces are pure functions so the behaviour can be tested without a
 * table, and every list page can share the same answers.
 */

export interface ListSort {
  /** The column prop the API sorts on. */
  sortName: string
  sortOrder: 'asc' | 'desc'
  /** The comparator the API uses; dates need `time`. */
  sortFunc?: string
}

export const DEFAULT_LIST_SORT: ListSort = { sortName: 'metadata.creationTimestamp', sortOrder: 'desc', sortFunc: 'time' }

/**
 * One row's selection state.
 *
 * A batch delete must not include a row the operator cannot delete: the
 * protected image-pull Secret, or anything when the session is read-only.
 */
export function selectableIds(resources: Array<{ name: string; protected?: boolean }>, writable: boolean): string[] {
  if (!writable) return []
  return resources.filter((resource) => !resource.protected).map((resource) => resource.name)
}

/** The selection after a batch completes or the scope changes. */
export function pruneSelection(selected: readonly string[], available: readonly string[]): string[] {
  return selected.filter((name) => available.includes(name))
}

/** The confirmation line a batch delete shows, with the count spelled out. */
export function batchDeleteMessage(selected: readonly string[]): string {
  const count = selected.length
  if (!count) return msg('请先选择要删除的资源')
  return msg('将删除已选的 {{0}} 项资源，删除后无法恢复。确定继续吗？', count)
}

/**
 * The page state a list persists.
 *
 * It is keyed by cluster and space so two workspaces do not share a page
 * number, and the Vue console kept exactly this across a reload.
 */
export interface PersistedListState {
  keyword: string
  pageNum: number
  pageSize: number
  sortName: string
  sortOrder: 'asc' | 'desc'
}

export function listStateKey(cluster: string, namespace: string, resource: string): string {
  return `kubecube:list:${cluster}:${namespace}:${resource}`
}

export function readListState(raw: string | null, fallback: PersistedListState): PersistedListState {
  if (!raw) return fallback
  try {
    const value = JSON.parse(raw) as Partial<PersistedListState>
    return {
      keyword: typeof value.keyword === 'string' ? value.keyword : fallback.keyword,
      pageNum: Number.isFinite(value.pageNum) && Number(value.pageNum) > 0 ? Number(value.pageNum) : fallback.pageNum,
      pageSize: Number.isFinite(value.pageSize) && Number(value.pageSize) > 0 ? Number(value.pageSize) : fallback.pageSize,
      sortName: typeof value.sortName === 'string' && value.sortName ? value.sortName : fallback.sortName,
      sortOrder: value.sortOrder === 'asc' ? 'asc' : value.sortOrder === 'desc' ? 'desc' : fallback.sortOrder,
    }
  } catch {
    return fallback
  }
}

/** The search the API is asked for, after the debounce has settled. */
export function searchSelector(search: string): string | undefined {
  const trimmed = search.trim()
  return trimmed ? `metadata.name~${trimmed}` : undefined
}

/** How long the list waits after the last keystroke before it queries. */
export const SEARCH_DEBOUNCE_MS = 400

/** The list's refresh period when auto refresh is on. */
export const AUTO_REFRESH_MS = 30_000

/** A sort change always returns to the first page, because page numbers no longer mean the same rows. */
export function pageAfterSort(): number {
  return 1
}
