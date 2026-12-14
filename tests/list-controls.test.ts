import { describe, expect, it } from 'vitest'
import {
  AUTO_REFRESH_MS,
  DEFAULT_LIST_SORT,
  SEARCH_DEBOUNCE_MS,
  batchDeleteMessage,
  listStateKey,
  pageAfterSort,
  pruneSelection,
  readListState,
  searchSelector,
  selectableIds,
  type ListSort,
} from '@/domain/list-controls'

describe('list selection', () => {
  it('never offers a protected or a read-only row for a batch', () => {
    const rows = [{ name: 'app-config' }, { name: 'system/defaultImagePullSecret', protected: true }]
    expect(selectableIds(rows, true)).toEqual(['app-config'])
    expect(selectableIds(rows, false)).toEqual([])
  })

  it('drops a selection that the new scope no longer contains', () => {
    expect(pruneSelection(['a', 'b'], ['b', 'c'])).toEqual(['b'])
  })

  it('states the count before a batch delete', () => {
    expect(batchDeleteMessage([])).toBe('请先选择要删除的资源')
    expect(batchDeleteMessage(['a', 'b'])).toContain('2 项')
  })
})

describe('list page state', () => {
  const fallback = { keyword: '', pageNum: 1, pageSize: 10, sortName: DEFAULT_LIST_SORT.sortName, sortOrder: 'desc' as const }

  it('keys the state by cluster, space and resource', () => {
    expect(listStateKey('prod', 'online-shop', 'deployments')).toBe('kubecube:list:prod:online-shop:deployments')
    expect(listStateKey('prod', 'other', 'deployments')).not.toBe(listStateKey('prod', 'online-shop', 'deployments'))
  })

  it('round-trips a stored state and repairs an invalid one', () => {
    const stored = JSON.stringify({ keyword: 'shop', pageNum: 3, pageSize: 50, sortName: 'metadata.creationTimestamp', sortOrder: 'asc' })
    expect(readListState(stored, fallback)).toEqual({
      keyword: 'shop',
      pageNum: 3,
      pageSize: 50,
      sortName: 'metadata.creationTimestamp',
      sortOrder: 'asc',
    })
    expect(readListState('not-json', fallback)).toEqual(fallback)
    expect(readListState(JSON.stringify({ pageNum: -1, sortOrder: 'sideways' }), fallback)).toEqual(fallback)
  })
})

describe('list query shape', () => {
  it('turns a search into a name selector and an empty one into nothing', () => {
    expect(searchSelector('  shop ')).toBe('metadata.name~shop')
    expect(searchSelector('')).toBeUndefined()
    expect(searchSelector('   ')).toBeUndefined()
  })

  it('returns to the first page after a sort change', () => {
    expect(pageAfterSort()).toBe(1)
  })

  it('keeps the timing the console documented', () => {
    expect(SEARCH_DEBOUNCE_MS).toBe(400)
    expect(AUTO_REFRESH_MS).toBe(30_000)
  })

  it('sorts by creation time descending by default', () => {
    const fallback: ListSort = DEFAULT_LIST_SORT
    expect(fallback).toEqual({ sortName: 'metadata.creationTimestamp', sortOrder: 'desc', sortFunc: 'time' })
  })
})
