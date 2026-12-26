import { expect, it } from 'vitest'
import { stageDraft, matchingDraft, dismissDraft, platformDraftTask } from '@/domain/console-draft'
it('passes allowed fields only to the same account, target and operation, once', () => {
  stageDraft('admin', '/control/groups?namespace=ns', 'create', { namespace: 'ns', name: 'one', password: 'omit', token: 'omit' })
  expect(matchingDraft('another', '/control/groups', 'create')).toBeNull()
  expect(matchingDraft('admin', '/control/groups', 'remove')).toBeNull()
  expect(matchingDraft('admin', '/control/groups', 'create', { namespace: 'moved' })).toBeNull()
  const draft = matchingDraft('admin', '/control/groups', 'create', { namespace: 'ns' })!
  expect(draft.fields).toEqual({ namespace: 'ns', name: 'one' })
  dismissDraft(draft)
  expect(matchingDraft('admin', '/control/groups', 'create')).toBeNull()
})

it.each([
  ['platform_user', '/platform/member', { area: 'member', username: 'alice' }, ['成员管理', 'alice']],
  ['platform_quota', '/platform/quota', { scope: 'project', tenant: 'shop', project: 'web' }, ['项目配额', 'shop', 'web']],
  ['platform_quota', '/platform/quota', { scope: 'tenant', tenant: 'shop' }, ['租户配额', 'shop']],
  ['platform_quota', '/platform/nsquota', { scope: 'namespace', cluster: 'c1', namespace: 'shop' }, ['空间配额', 'c1', 'shop']],
  ['platform_config', '/platform/bootstrap', {}, ['初始化设置']],
] as const)('keeps the prepared target visible for %s at %s', (action, path, fields, expected) => {
  stageDraft('admin', path, action, fields)
  const draft = matchingDraft('admin', path, action)!
  expect(platformDraftTask(draft)).toEqual(expect.arrayContaining([...expected]))
  dismissDraft(draft)
  expect(matchingDraft('admin', path, action)).toBeNull()
})
