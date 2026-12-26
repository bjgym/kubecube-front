import { expect, it } from 'vitest'
import { stageDraft, matchingDraft, dismissDraft } from '@/domain/console-draft'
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
