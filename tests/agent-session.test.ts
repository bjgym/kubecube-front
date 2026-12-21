import { describe, expect, it } from 'vitest'
import {
  denyConfirmation,
  isSessionTerminal,
  parseKinds,
  parseMatchLabelList,
  parseMatchLabels,
  parseNamespaces,
  parseTools,
  permissionProblem,
  PERMISSION_EFFECTS,
  SESSION_MODES,
  SESSION_PHASE_LABELS,
  SESSION_TTL_OPTIONS,
  sessionConnectBlockedReason,
  sessionBucketsOf,
  sessionInput,
  sessionModeLabel,
  sessionModesFor,
  sessionPhaseLabel,
  sessionProblem,
  suggestCloneSessionName,
  TTL_OPTIONS,
  ttlProblem,
  validTtl,
} from '@/domain/agent-session'
import type { AgentSession } from '@/types/agent'

describe('session input', () => {
  it('carries the owning client and the sandbox TTL the dialog now collects', () => {
    expect(sessionInput({ name: ' shop-dev ', mode: 'sandbox', client: 'claude-code', ttl: '8h' })).toEqual({
      name: 'shop-dev',
      mode: 'sandbox',
      client: 'claude-code',
      ttl: '8h',
    })
  })

  it('omits the optional fields when they were not filled', () => {
    expect(sessionInput({ name: 'shop-dev', mode: 'readonly', client: '  ', ttl: '' })).toEqual({
      name: 'shop-dev',
      mode: 'readonly',
    })
  })

  it('refuses a name that is not a resource name', () => {
    expect(sessionProblem({ name: 'Shop-Dev', mode: 'readonly' })).toContain('小写字母')
    expect(sessionProblem({ name: '', mode: 'readonly' })).toContain('请填写')
    expect(sessionProblem({ name: 'shop-dev', mode: 'readonly', ttl: '8 hours' })).toContain('时长')
    expect(sessionProblem({ name: 'shop-dev', mode: 'readonly', ttl: '8h' })).toBeNull()
  })

  it('offers only session durations the 24-hour API limit accepts', () => {
    expect(SESSION_MODES.map((entry) => entry.value)).toEqual(['readonly', 'sandbox'])
    const readonly = SESSION_MODES.find((entry) => entry.value === 'readonly')
    expect(readonly?.label).toBe('读取与申请')
    expect(readonly?.hint).toContain('权限申请')
    expect(readonly?.hint).toContain('变更单')
    expect(TTL_OPTIONS.map((entry) => entry.value)).toEqual(['', '30m', '2h', '8h', '24h', '168h'])
    expect(SESSION_TTL_OPTIONS.map((entry) => entry.value)).toEqual(['', '30m', '2h', '8h', '24h'])
    expect(SESSION_MODES.find((entry) => entry.value === 'sandbox')?.hint).toContain('变更单')
  })

  it('offers readonly only in a namespace-grain workspace', () => {
    expect(sessionModesFor(true).map((entry) => entry.value)).toEqual(['readonly'])
    expect(sessionModesFor(false).map((entry) => entry.value)).toEqual(['readonly', 'sandbox'])
    expect(sessionModesFor(true)[0]?.label).toBe('只读')
    expect(sessionModesFor(false)[0]?.label).toBe('读取与申请')
    expect(sessionModeLabel('readonly')).toBe('读取与申请')
    expect(sessionModeLabel('readonly', true)).toBe('只读')
    expect(sessionModeLabel('sandbox')).toBe('沙箱')
    // Callers may sort or filter the list without mutating the shared table.
    expect(sessionModesFor(false)).not.toBe(SESSION_MODES)
  })
})

describe('clone naming', () => {
  it('suggests a source-derived name and advances the suffix when it is taken', () => {
    expect(suggestCloneSessionName('sess-audit-readonly', [])).toBe('sess-audit-readonly-new')
    expect(suggestCloneSessionName('sess-audit-readonly', ['sess-audit-readonly-new'])).toBe('sess-audit-readonly-new-2')
    expect(suggestCloneSessionName('sess-audit-readonly', ['sess-audit-readonly-new', 'sess-audit-readonly-new-2'])).toBe(
      'sess-audit-readonly-new-3',
    )
    // A terminal record still occupies its name, so a clone never collides.
    expect(suggestCloneSessionName('sess-old', ['sess-old', 'sess-old-new'])).toBe('sess-old-new-2')
  })

  it('keeps the suggestion inside the DNS label budget', () => {
    const longName = 'a'.repeat(63)
    const suggestion = suggestCloneSessionName(longName, [])
    expect(suggestion.length).toBeLessThanOrEqual(63)
    expect(suggestion.endsWith('-new')).toBe(true)
    expect(suggestion).toMatch(/^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/)
    expect(suggestCloneSessionName('', [])).toBe('sess-new')
  })
})

describe('session phase labels', () => {
  it('names every lifecycle phase and falls back to the raw phase', () => {
    expect(Object.keys(SESSION_PHASE_LABELS)).toEqual(['Ready', 'Pending', 'Expired', 'Revoked'])
    expect(sessionPhaseLabel('Ready')).toBe('就绪')
    expect(sessionPhaseLabel('Pending')).toBe('等待中')
    expect(sessionPhaseLabel('Expired')).toBe('已过期')
    expect(sessionPhaseLabel('Revoked')).toBe('已撤销')
    expect(sessionPhaseLabel('Unknown')).toBe('Unknown')
    expect(sessionPhaseLabel(undefined)).toBe('等待中')
  })
})

describe('session connect availability', () => {
  it('allows only a ready session and explains every blocked phase', () => {
    expect(sessionConnectBlockedReason('Ready')).toBeNull()
    expect(sessionConnectBlockedReason('Pending')).toContain('准备中')
    expect(sessionConnectBlockedReason('Expired')).toContain('已过期')
    expect(sessionConnectBlockedReason('Expired')).toContain('新建会话')
    expect(sessionConnectBlockedReason('Revoked')).toContain('已撤销')
    expect(sessionConnectBlockedReason('Revoked')).toContain('新建会话')
    expect(sessionConnectBlockedReason(undefined)).toContain('只有就绪')
  })
})

describe('session recycle bin', () => {
  it('keeps terminal records out of the active session list', () => {
    expect(isSessionTerminal('Expired')).toBe(true)
    expect(isSessionTerminal('Revoked')).toBe(true)
    expect(isSessionTerminal('Ready')).toBe(false)
    expect(isSessionTerminal('Pending')).toBe(false)
    expect(isSessionTerminal(undefined)).toBe(false)

    const session = (name: string, phase?: string) => ({ metadata: { name }, status: { phase } }) as unknown as AgentSession
    const { active, trashed } = sessionBucketsOf([
      session('ready', 'Ready'),
      session('revoked', 'Revoked'),
      session('pending', 'Pending'),
      session('expired', 'Expired'),
    ])
    expect(active.map((entry) => entry.metadata.name)).toEqual(['ready', 'pending'])
    expect(trashed.map((entry) => entry.metadata.name)).toEqual(['revoked', 'expired'])
  })
})

describe('TTL', () => {
  it('accepts a duration and an empty field, and refuses anything else', () => {
    expect(validTtl('')).toBe(true)
    expect(validTtl('30m')).toBe(true)
    expect(validTtl('24h')).toBe(true)
    expect(validTtl('7d')).toBe(false)
    expect(validTtl('8 hours')).toBe(false)
    expect(ttlProblem('7d')).toContain('时长')
    expect(ttlProblem('', '会话有效期')).toBeNull()
  })
})

describe('authorisation', () => {
  it('names the two effects and what a Deny means', () => {
    expect(PERMISSION_EFFECTS.map((entry) => entry.value)).toEqual(['Allow', 'Deny'])
    expect(PERMISSION_EFFECTS.find((entry) => entry.value === 'Deny')?.hint).toContain('不能操作')
  })

  it('refuses an authorisation with no namespace or a bad name', () => {
    expect(permissionProblem({ name: 'read-shop', namespaces: [], effect: 'Allow' })).toContain('命名空间')
    expect(permissionProblem({ name: 'Read-Shop', namespaces: ['shop'], effect: 'Allow' })).toContain('小写字母')
    expect(permissionProblem({ name: 'read-shop', namespaces: ['shop'], effect: 'Allow', ttl: 'forever' })).toContain('时长')
    expect(permissionProblem({ name: 'read-shop', namespaces: ['shop'], effect: 'Allow' })).toBeNull()
  })

  it('validates namespaces, tools and label pairs before submitting', () => {
    expect(parseNamespaces('online-shop, shop-staging')).toEqual(['online-shop', 'shop-staging'])
    expect(parseNamespaces('online-shop，shop-staging')).toEqual(['online-shop', 'shop-staging'])
    expect(parseTools('get_resource, get_events')).toEqual(['get_resource', 'get_events'])
    expect(parseMatchLabels('app=shop-web, tier=web')).toEqual({ labels: { app: 'shop-web', tier: 'web' }, problem: null })
    expect(parseMatchLabels('app=shop=web').labels.app).toBe('shop=web')
    expect(parseMatchLabels('app').problem).toContain('key=value')
    expect(parseMatchLabels('=shop').problem).toContain('key=value')
    expect(parseMatchLabelList(['app=shop-web', 'note=hello, world'])).toEqual({
      labels: { app: 'shop-web', note: 'hello, world' },
      problem: null,
    })
    expect(parseMatchLabelList(['app']).problem).toContain('key=value')
    expect(permissionProblem({ name: 'read-shop', namespaces: ['Shop'], effect: 'Allow' })).toContain('命名空间')
    expect(permissionProblem({ name: 'read-shop', namespaces: ['shop'], effect: 'Allow', tools: [] })).toContain('工具')
    expect(permissionProblem({ name: 'read-shop', namespaces: ['shop'], effect: 'Allow', tools: ['get_logs'] })).toBeNull()
    expect(permissionProblem({ name: 'read-shop', namespaces: ['shop'], effect: 'Allow', tools: ['delete_pod'] })).toContain(
      '不在可授权范围',
    )
  })

  it('states what a Deny rule will block before it is created', () => {
    expect(denyConfirmation({ namespaces: ['shop'], kinds: ['Secret'] })).toContain('Secret')
    expect(denyConfirmation({ namespaces: ['shop'], kinds: [] })).toContain('全部类型')
    expect(denyConfirmation({ namespaces: ['a', 'b'], kinds: [] })).toContain('a、b')
  })

  it('parses a comma or space separated kind list and omits an empty one', () => {
    expect(parseKinds('Secret, ConfigMap')).toEqual(['Secret', 'ConfigMap'])
    expect(parseKinds('Secret ConfigMap，Deployment')).toEqual(['Secret', 'ConfigMap', 'Deployment'])
    expect(parseKinds('   ')).toEqual([])
  })
})
