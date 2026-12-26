import { describe, it, expect, vi } from 'vitest'
import { createApi, writeResponseFromError, previewFromError } from '@/plugins/netmgmt/domain/api'
import {
  applyTemplate,
  draftFromObject,
  draftToCandidate,
  emptyDraft,
  emptyRule,
  parseCandidateJson,
  validateDraft,
} from '@/plugins/netmgmt/domain/policy-form'
import { normalizeImpact, normalizeWriteResponse } from '@/plugins/netmgmt/domain/normalize'
import { canPreviewAgain, describeWriteOutcome, externalPortLabel, previewBlockReasons } from '@/plugins/netmgmt/domain/write-state'
import type { ImpactRequest, Operation } from '@/plugins/netmgmt/domain/types'

const metadata = { name: 'web.policy', namespace: 'shop' }
const base = { kind: 'NetworkPolicy', apiVersion: 'networking.k8s.io/v1', metadata, spec: { podSelector: {} } }

describe('network policy editor', () => {
  it('round-trips empty matchLabels and a numeric-looking named port', () => {
    const draft = {
      ...emptyDraft('shop'),
      name: 'test',
      ingress: [{ ...emptyRule(), ports: [{ protocol: 'TCP' as const, port: '1e3', endPort: '' }] }],
    }
    const candidate = draftToCandidate(draft)
    const converted = draftFromObject(candidate, 'shop')
    expect(converted.unrepresentable).toEqual([])
    expect(converted.draft.ingress[0].ports[0].port).toBe('1e3')
    expect(draftToCandidate(converted.draft)).toEqual(candidate)
  })
  it.each([
    {},
    { from: [{ podSelector: {} }] },
    { from: [{ namespaceSelector: {} }] },
    { from: [{ namespaceSelector: {}, podSelector: {} }] },
    {
      from: [
        {
          podSelector: { matchLabels: { 'app.kubernetes.io/name': 'web' } },
          namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': 'shop' } },
        },
      ],
    },
    { ports: [{ protocol: 'UDP' }] },
    { from: [{ ipBlock: { cidr: '192.0.2.0/24', except: ['192.0.2.10/32'] } }], ports: [{ port: 5000, endPort: 5010, protocol: 'TCP' }] },
  ])('keeps the scope of %j through a form edit', (rule) => {
    const { draft, unrepresentable } = draftFromObject({ ...base, spec: { ...base.spec, ingress: [rule] } }, 'shop')
    expect(unrepresentable).toEqual([])
    expect(validateDraft(draft)).toEqual([])
    expect((draftToCandidate(draft).spec as { ingress: unknown[] }).ingress).toEqual([rule])
  })

  it('defaults policy directions and preserves long, whitespace-sensitive annotations', () => {
    const annotations = { 'example.org/summary': '  ' + 'a'.repeat(100) + '  ' }
    const { draft } = draftFromObject(
      { ...base, metadata: { ...metadata, annotations }, spec: { ...base.spec, egress: [{ to: [{ podSelector: {} }] }] } },
      'shop',
    )
    expect(validateDraft(draft)).toEqual([])
    expect(draftToCandidate(draft)).toMatchObject({
      metadata: { annotations },
      spec: { policyTypes: ['Ingress', 'Egress'], egress: [{ to: [{ podSelector: {} }] }] },
    })
  })
  it('keeps unsupported rule and selector shapes in JSON mode', () => {
    const spec = { podSelector: { matchExpressions: [{ key: 'app', operator: 'Exists' }] }, ingress: [{ from: [{}] }] }
    expect(draftFromObject({ ...base, spec }, 'shop').unrepresentable).toEqual(['ingress[0].from[0]', 'spec.podSelector.matchExpressions'])
  })
  it.each(['a/b/c', 'bad./foo', 'Bad.Prefix/app', 'example.org/', '/foo', 'a'.repeat(64)])('rejects malformed key %s', (key) => {
    expect(validateDraft({ ...emptyDraft('shop'), name: 'shop', podSelector: [{ key, value: 'web' }] })).toContainEqual(
      expect.stringContaining('不是合法的标签键'),
    )
  })
  it('does not leave a partial rule when changing the template', () => {
    const draft = { ...emptyDraft('shop'), name: 'web', podSelector: [{ key: 'app', value: 'web' }], ingress: [emptyRule()] }
    expect(draftToCandidate(applyTemplate(draft, 'local'))).toMatchObject({ spec: { ingress: [{ from: [{ podSelector: {} }] }] } })
    const isolated = applyTemplate(draft, 'both')
    expect(isolated.podSelector).toEqual(draft.podSelector)
    expect(draftToCandidate(isolated).spec).toEqual({ podSelector: { matchLabels: { app: 'web' } }, policyTypes: ['Ingress', 'Egress'] })
  })
  it('creates from JSON without a prior form name, filling only a missing namespace', () => {
    const source = JSON.stringify({ ...base, metadata: { name: metadata.name } })
    expect(parseCandidateJson(source, { namespace: 'shop' })).toEqual({ candidate: base, target: metadata })
    expect(parseCandidateJson(JSON.stringify(base), { namespace: 'elsewhere' })).toHaveProperty('error')
    expect(parseCandidateJson(JSON.stringify(base), { namespace: 'shop', name: 'other' })).toHaveProperty('error')
  })
})

describe('network policy preview and commit', () => {
  it('retains the full applied write on HTTP 502 without confusing it with an impact conflict', async () => {
    const api = createApi({ cluster: 'test', apiBase: '/api/v1/netmgmt' })
    const applied = {
      writeState: 'written-with-difference',
      deletionState: 'not-applicable',
      target: { cluster: 'test', ...metadata },
      writeResultUID: 'uid-1',
      writeResultResourceVersion: '35',
      details: { reason: 'ADMISSION_MISMATCH', writeApplied: true },
    }
    const conflict = { reason: 'IMPACT_CHANGED', details: { preview: { impactDigest: 'updated' } } }
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json(applied, { status: 502 }))
      .mockResolvedValueOnce(Response.json(conflict, { status: 409 }))
    vi.stubGlobal('fetch', fetchMock)
    try {
      const create = () => api.createPolicy('test', metadata.namespace, base, normalizeImpact({}))
      const error = await create().catch((error) => error)
      expect(error).toMatchObject({ status: 502, reason: 'ADMISSION_MISMATCH' })
      expect(writeResponseFromError(error)).toMatchObject(applied)
      const next = await create().catch((error) => error)
      expect(writeResponseFromError(next)).toBeNull()
      expect(previewFromError(next)).toMatchObject({ impactDigest: 'updated' })
    } finally {
      vi.unstubAllGlobals()
    }
  })
  it('distinguishes an explicitly rejected delete from an unconfirmed delete', () => {
    const denied = describeWriteOutcome(
      normalizeWriteResponse({ writeState: 'not-written', deletionState: 'unknown', details: { reason: 'FORBIDDEN' } }),
      'delete',
    )
    expect(denied.title).toBe('未写入')
    expect(denied.message).toContain('权限')
    expect(describeWriteOutcome(normalizeWriteResponse({ writeState: 'written' }), 'delete').mustVerify).toBe(true)
  })
  it('distinguishes an empty port set, one port, a range, and every port in external deltas', () => {
    expect(externalPortLabel([])).toEqual('无')
    expect(externalPortLabel([{ from: 443 }, { from: 5000, to: 5010 }])).toEqual('443、5000-5010')
    expect(externalPortLabel([{ from: 0, to: 65535 }])).toEqual('全部端口')
  })
  it.each<Operation>(['create', 'update', 'delete'])('requires a bound %s preview with complete coverage and admission', (operation) => {
    const create = operation === 'create'
    const candidate = operation === 'delete' ? null : base
    const request: ImpactRequest = {
      operation,
      scope: 'cluster',
      target: metadata,
      editorTargetUID: create ? '' : 'uid',
      editorTargetResourceVersion: create ? '' : '21',
      candidate,
    }
    const preview = normalizeImpact({
      coverage: {
        scope: 'cluster',
        status: 'complete',
        pairScope: 'cluster',
        derived: true,
        writeEligible: true,
        intraWorkload: 'modeled',
        policyProfile: { state: 'verified' },
        endpointModel: { source: 'pods', mixed: false, hostNetwork: 'none' },
      },
      admission: { writeGate: 'clear', mutatingWebhookState: 'clear' },
      candidateDigest: 'candidate',
      effectiveCandidateDigest: 'effective',
      semanticInputDigest: 'semantic',
      impactDigest: 'impact',
      commitObject: candidate,
      commitObjectDigest: candidate ? 'commit' : '',
      targetUID: request.editorTargetUID,
      targetResourceVersion: request.editorTargetResourceVersion,
      targetObject: create ? null : base,
      targetObjectDigest: create ? '' : 'old',
    })
    expect(previewBlockReasons(preview, request)).toEqual([])
    expect(previewBlockReasons({ ...preview, impactDigest: '' }, request)).not.toEqual([])
    expect(previewBlockReasons({ ...preview, coverage: { ...preview.coverage, writeEligible: false } }, request)).not.toEqual([])
    expect(previewBlockReasons({ ...preview, admission: { ...preview.admission, writeGate: 'blocked' } }, request)).not.toEqual([])
    if (!create) expect(previewBlockReasons({ ...preview, targetResourceVersion: '22' }, request)).not.toEqual([])
    if (candidate)
      expect(previewBlockReasons({ ...preview, commitObject: { metadata: { ...metadata, namespace: 'other' } } }, request)).not.toEqual([])
  })
  it.each(['unknown', 'written-with-difference'])('does not offer a quick retry for %s', (writeState) => {
    const result = describeWriteOutcome(normalizeWriteResponse({ writeState }), 'update')
    expect(result.mustVerify).toBe(true)
    expect(canPreviewAgain(result)).toBe(false)
  })
})
