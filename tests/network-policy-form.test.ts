import { describe, expect, it } from 'vitest'
import { draftToCandidate, emptyDraft, emptyRule, validateDraft } from '@/plugins/netmgmt/domain/policy-form'

describe('network policy policyTypes', () => {
  it('rejects rules whose direction is not enabled', () => {
    const draft = {
      ...emptyDraft('default'),
      name: 'allow-web',
      ingress: [],
      egress: [emptyRule()],
    }
    expect(validateDraft(draft)).toContain('已填写出站规则，但未启用 Egress 策略类型。')
    expect(draftToCandidate(draft).spec).toMatchObject({ policyTypes: ['Ingress'] })
  })

  it('accepts egress rules when Egress is enabled and serializes them', () => {
    const draft = {
      ...emptyDraft('default'),
      name: 'allow-web',
      ingress: [],
      policyTypes: ['Egress'] as Array<'Ingress' | 'Egress'>,
      egress: [emptyRule()],
    }
    expect(validateDraft(draft)).toEqual([])
    expect(draftToCandidate(draft).spec).toMatchObject({ policyTypes: ['Egress'] })
  })
})
