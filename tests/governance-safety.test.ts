import { it, expect, vi } from 'vitest'
import { allBindings, scopeStep, replaceGrant, quotaSummaryText } from '@/domain/governance'
const binding = (i: number) => ({ metadata: { name: String(i) } })
it('checks binding 1001 and rejects incomplete or repeated pages', async () => {
  const items = Array.from({ length: 1000 }, (_, i) => binding(i))
  const load = async (page: number) => ({ items: page === 1 ? items : [binding(1000)], total: 1001 })
  expect((await allBindings(load)).items[1000]?.metadata.name).toBe('1000')
  await expect(allBindings(async () => ({ items, total: 1001 }))).rejects.toThrow('重复')
  await expect(allBindings(async () => ({ items: [], total: 1 }))).rejects.toThrow('不完整')
})
it('never revokes the same grant twice and refreshes after a failed grant', async () => {
  const revoke = vi.fn(async () => {}),
    grant = vi.fn(async () => {}).mockRejectedValueOnce(new Error('denied')),
    refresh = vi.fn(async () => {})
  let retry = false
  const update = () =>
    replaceGrant(
      retry,
      revoke,
      grant,
      () => {
        retry = true
      },
      refresh,
    )
  await expect(update()).rejects.toThrow('denied')
  expect(refresh).toHaveBeenCalledTimes(1)
  await update()
  expect(revoke).toHaveBeenCalledTimes(1)
  expect(grant).toHaveBeenCalledTimes(2)
  expect(refresh).toHaveBeenCalledTimes(2)
})
it('wizard progress belongs to its own tenant, cluster and project', () => {
  for (const tuple of [
    ['t2', 'p', 'c'],
    ['t', 'p2', 'c'],
    ['t', 'p', 'c2'],
  ])
    expect(scopeStep('namespaceQuota', 't', 'p', 'c')).not.toBe(scopeStep('namespaceQuota', tuple[0]!, tuple[1]!, tuple[2]!))
})
it('does not confuse missing limits with zero', () => {
  expect(quotaSummaryText({ 'requests.cpu': 0 })).toContain('CPU Request 0 · Limit 未设置')
})
