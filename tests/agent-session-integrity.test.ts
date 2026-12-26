import { expect, it } from 'vitest'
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
