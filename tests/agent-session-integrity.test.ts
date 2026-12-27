import { expect, it } from 'vitest'
import { sessionLifetime } from '@/domain/agent-session'
import {
  applyQuickConfig,
  buildUnifiedSpec,
  draftFromSession,
  emptySessionWizardDraft,
  durationSeconds,
  wizardStepProblem,
} from '@/domain/agent-session-unified'
import type { AgentSessionUnified } from '@/types/agent-session-unified'
const draft = emptySessionWizardDraft({
  name: 'name',
  level: 'ResourceGroup',
  group: { name: 'g', namespace: 'ns', uid: 'id', cluster: 'sh' },
})
it('round-trips dynamic selection and leaves platform default duration unset', () => {
  const selection = { mode: 'Dynamic', matchLabels: { app: 'api' }, kinds: ['Deployment'] }
  const source = {
    metadata: { name: 'name', namespace: 'ns' },
    spec: { ...buildUnifiedSpec(draft, 'me'), selection, ttl: undefined },
  } as AgentSessionUnified
  const spec = buildUnifiedSpec(draftFromSession(source), 'me')
  expect(spec.selection).toEqual(selection)
  expect(spec.ttl).toBeUndefined()
})
it('keeps permanent session lifetime separate from the sandbox and the platform default', () => {
  const permanent = applyQuickConfig({ ...draft, ttl: '0s' }, 'sandbox')
  expect(wizardStepProblem(permanent, 0)).toBeNull()
  expect(wizardStepProblem(permanent, 0, '2h0m0s')).toContain('资源组')
  expect(wizardStepProblem(permanent, 0, '168h')).toContain('资源组')
  expect(wizardStepProblem({ ...permanent, ttl: '2h0m0s' }, 0, '2h')).toBeNull()
  const spec = buildUnifiedSpec(permanent, 'me')
  expect(spec.ttl).toBe('0s')
  const expiresAt = '2027-01-01T13:00:00Z'
  const session = { metadata: { name: 'name' }, spec, status: { expiresAt } }
  expect(sessionLifetime(session)).toEqual({ label: '永久', expiresAt: undefined })
  const limited = { ...session, status: { expiresAt, conditions: [{ type: 'Permanent', status: 'False' }] } }
  expect(sessionLifetime(limited)).toEqual({ label: '资源组限制', expiresAt })
  expect(spec.sandbox?.ttl).toBe('2h')
  expect(draftFromSession({ metadata: { name: 'name' }, spec }).ttl).toBe('0s')
  expect(wizardStepProblem({ ...permanent, sandboxTtl: '0s' }, 2)).toContain('沙箱有效期')
  expect(wizardStepProblem({ ...permanent, ttl: '0h' }, 0)).toContain('有效期')
})
it('does not implicitly restore a disabled sandbox', () => {
  const spec = buildUnifiedSpec({ ...applyQuickConfig(draft, 'sandbox'), sandboxEnabled: false }, 'me')
  expect(spec.mode).toBe('readonly')
  expect(spec.sandbox).toEqual({ enabled: false })
  expect(spec.capabilities).not.toContain('sandbox')
  expect(spec.tools).not.toContain('sandbox_apply')
})
it('allows callers to follow up on submitted requests', () => {
  for (const id of ['troubleshoot', 'change', 'operate', 'sandbox'] as const)
    expect(buildUnifiedSpec(applyQuickConfig(draft, id), 'me').tools).toEqual(
      expect.arrayContaining(['get_request', 'list_requests', 'await_request', 'cancel_request']),
    )
})
it('enforces a 24 hour upper bound and reads cluster duration units', () => {
  expect(durationSeconds('1h0m0s')).toBe(3600)
  expect(durationSeconds('60m')).toBe(3600)
  expect(wizardStepProblem({ ...draft, ttl: '168h' }, 0)).toContain('24')
})
