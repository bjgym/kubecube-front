import { expect, it } from 'vitest'
import { matchRequest, sameRequest, queueDelay } from '@/domain/approval-search'
it('distinguishes homonyms and recreated requests', () => {
  const record = { namespace: 'ns1', name: 'same', uid: 'uid1' }
  expect(matchRequest(record, 'NS1/same')).toBe(true)
  expect(matchRequest(record, 'ns2/same')).toBe(false)
  expect(sameRequest(record, { ...record, namespace: 'ns2' })).toBe(false)
  expect(sameRequest(record, { ...record, uid: 'uid2' })).toBe(false)
})
it('keeps empty queues alive at low frequency and stops persistent errors', () => {
  expect(queueDelay(false, false, 0, true)).toBe(30000)
  expect(queueDelay(false, true, 0, false)).toBe(5000)
  expect(queueDelay(true, true, 15, false)).toBe(false)
  expect(queueDelay(false, false, 2, false)).toBe(false)
  expect(queueDelay(false, true, 12, false)).toBe(false)
})
