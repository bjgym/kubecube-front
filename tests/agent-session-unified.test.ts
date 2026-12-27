import { describe, expect, it } from 'vitest'
import {
  CHANGE_ENVIRONMENT_OPTIONS,
  SESSION_APPROVAL_ACTION_OPTIONS,
  AGENT_TOOL_CAPABILITY,
  SESSION_QUICK_CONFIGS,
  addResourceRule,
  applyQuickConfig,
  approvalRows,
  buildClonedUnifiedSpec,
  buildUnifiedSpec,
  changeApprovalCountsOf,
  changeApprovalCountsProblem,
  changeApprovalSpecFromCounts,
  defaultEnvironmentCapabilities,
  draftFromSession,
  effectiveKindAction,
  emptySessionWizardDraft,
  helmTargetSelectionResources,
  previewGroups,
  quickConfigsForLevel,
  removeResourceRule,
  resourceRuleKey,
  resourcesForDraft,
  sessionApprovalRuleSummary,
  sessionScenarioText,
  setApprovalDefault,
  setKindRuleAction,
  wizardStepProblem,
} from '@/domain/agent-session-unified'
import type { AgentSessionResourceRule, AgentSessionUnified } from '@/types/agent-session-unified'

const group = {
  name: 'shop-web',
  namespace: 'online-shop',
  uid: 'group-uid',
  cluster: 'production-shanghai',
}

const envTarget = {
  apiVersion: 'app.kubecube.io/v1',
  kind: 'AgentEnvironment',
  name: 'env-01',
  namespace: 'online-shop',
  uid: 'env-uid',
}

describe('session approval rule summary', () => {
  it('counts rule entries without implying an approval decision', () => {
    expect(sessionApprovalRuleSummary()).toBe('')
    expect(sessionApprovalRuleSummary({ defaultAction: 'Manual', kindRules: [], resourceRules: [] })).toBe('')
    const kindRules = [{ kind: 'Deployment', action: 'Deny' as const }]
    const resourceRules = [{ uid: 'web', action: 'Manual' as const }]
    expect(sessionApprovalRuleSummary({ kindRules })).toBe('类型规则 1 条')
    expect(sessionApprovalRuleSummary({ resourceRules })).toBe('具体资源规则 1 条')
    expect(sessionApprovalRuleSummary({ kindRules: [...kindRules, { kind: 'Service', action: 'Auto' }], resourceRules })).toBe(
      '类型规则 2 条 · 具体资源规则 1 条',
    )
  })
})

describe('three-level session quick configurations', () => {
  it('offers tenant and project only the inspection, troubleshooting, change and custom presets', () => {
    for (const level of ['Tenant', 'Project'] as const) {
      expect(quickConfigsForLevel(level).map((config) => config.id)).toEqual(['inspect', 'troubleshoot', 'change', 'custom'])
    }
    expect(quickConfigsForLevel('ResourceGroup').map((config) => config.id)).toEqual([
      'inspect',
      'troubleshoot',
      'change',
      'operate',
      'sandbox',
      'environment',
      'helm',
      'custom',
    ])
    expect(SESSION_QUICK_CONFIGS).toHaveLength(8)
  })

  it('keeps an environment preset on the selected environments and environment capabilities only', () => {
    let draft = emptySessionWizardDraft({ name: 'env-dev', group, quickConfig: 'environment' })
    draft = { ...draft, environmentTargets: [envTarget] }
    const spec = buildUnifiedSpec(draft, 'admin')
    expect(spec.scope).toMatchObject({ kind: 'ResourceGroup', ref: group })
    expect(spec.selection).toEqual({ mode: 'Explicit', resources: [envTarget] })
    expect(spec.capabilities).toEqual(['environment'])
    expect(spec.environmentCapabilities).toEqual(['status', 'access', 'file_read'])
    expect(spec.tools).toContain('agent_environment')
    expect(spec.tools).not.toContain('get_logs')
    expect(spec.tools).not.toContain('sandbox_apply')
    expect(spec.approval).toMatchObject({
      defaultAction: 'Manual',
      kindRules: [{ kind: 'AgentEnvironment', operations: ['delete'], action: 'Deny' }],
    })
    expect(spec.sandbox).toEqual({ enabled: false })
    expect(spec.ttl).toBe('2h')
    expect(spec.owner).toEqual({ user: 'admin' })
    expect(spec).not.toHaveProperty('modificationApproval')
  })

  it('routes Helm writes through change requests and binds the selected release resources', () => {
    let draft = emptySessionWizardDraft({ name: 'helm-ops', group, quickConfig: 'helm' })
    const release = {
      apiVersion: 'helm.sh/v3',
      kind: 'HelmRelease',
      name: 'frontend',
      namespace: 'online-shop',
      uid: 'release-uid',
    }
    const deployment = {
      apiVersion: 'apps/v1',
      kind: 'Deployment',
      name: 'frontend',
      namespace: 'online-shop',
      uid: 'frontend-uid',
    }
    const binding = {
      cluster: group.cluster,
      namespace: 'online-shop',
      name: 'frontend',
      uid: 'release-uid',
      resources: [deployment],
    }
    draft = { ...draft, helmTargets: [release] }
    const selectionResources = helmTargetSelectionResources(draft, [binding])
    expect(selectionResources).toEqual([deployment])
    const spec = buildUnifiedSpec({ ...draft, selectionResources }, 'admin')
    expect(spec.selection).toEqual({ mode: 'Explicit', resources: [release, deployment] })
    expect(spec.capabilities).toEqual(['helm'])
    expect(spec.approval?.defaultAction).toBe('Deny')
    expect(spec.approval?.kindRules).toContainEqual({
      kind: 'HelmRelease',
      operations: ['upgrade', 'rollback', 'uninstall'],
      action: 'ChangeRequest',
    })
    expect(spec.tools).toEqual(
      expect.arrayContaining([
        'list_chart_versions',
        'helm_list_releases',
        'helm_get_release',
        'helm_release_history',
        'helm_release_values',
        'helm_render_release',
        'helm_release_diff',
        'helm_upgrade',
        'helm_rollback',
        'helm_uninstall',
      ]),
    )
    expect(spec.tools).not.toContain('helm_install')
    expect(spec.tools).not.toContain('render_member')
    expect(spec.tools).not.toContain('validate_change')
    expect(spec.tools).not.toContain('get_resource')
    const installRow = approvalRows(draft).find((row) => row.kind === 'HelmRelease' && row.operation === 'install')
    expect(installRow).toMatchObject({ action: 'Deny', actions: ['Deny'] })
    expect(draft.quickConfig).toBe('helm')
  })

  it('keeps every quick-configuration tool inside the capabilities it declares', () => {
    const tools = Object.keys(AGENT_TOOL_CAPABILITY)
    expect(tools).toHaveLength(63)
    expect(tools).toEqual(expect.arrayContaining(['helm_upgrade', 'env_describe', 'middleware_mount']))
    for (const config of SESSION_QUICK_CONFIGS) {
      for (const tool of config.tools) {
        const capability = AGENT_TOOL_CAPABILITY[tool]
        expect(capability === '' || config.capabilities.includes(capability), `${config.id} → ${tool}`).toBe(true)
      }
    }
  })

  it('copies the source session policy for a clone', () => {
    const draft = emptySessionWizardDraft({ name: 'clone', group, quickConfig: 'inspect' })
    const source: AgentSessionUnified = {
      metadata: { name: 'source' },
      spec: {
        owner: { user: 'admin' },
        modificationApproval: { defaultAction: 'Reject', allowedTools: ['request_restart_workload'] },
      },
    }
    expect(buildClonedUnifiedSpec(draft, 'admin', source).modificationApproval).toEqual(source.spec.modificationApproval)
    expect(buildUnifiedSpec(draft, 'admin')).not.toHaveProperty('modificationApproval')
  })

  it('moves a single-selected environment into the environment preset target list', () => {
    const draft = emptySessionWizardDraft({
      name: 'env-single',
      group,
      quickConfig: 'environment',
      selectionResources: [envTarget],
    })
    expect(draft.environmentTargets).toEqual([envTarget])
    expect(draft.selectionResources).toEqual([])
    expect(draft.selectionMode).toBe('Explicit')
  })
})

describe('session approval rules', () => {
  it('lets a specific operation override the kind rule and removes the exception when it returns to default', () => {
    let draft = emptySessionWizardDraft({ name: 'ops', group, quickConfig: 'operate' })
    expect(effectiveKindAction(draft, 'Deployment', 'scale')).toBe('Auto')
    expect(effectiveKindAction(draft, 'Deployment', 'restart')).toBe('Manual')

    draft = setKindRuleAction(draft, 'Deployment', 'restart', 'Deny')
    expect(effectiveKindAction(draft, 'Deployment', 'restart')).toBe('Deny')
    expect(effectiveKindAction(draft, 'Deployment', 'scale')).toBe('Auto')

    draft = setKindRuleAction(draft, 'Deployment', 'restart', 'Manual')
    expect(effectiveKindAction(draft, 'Deployment', 'restart')).toBe('Manual')
    expect(draft.kindRules.some((rule) => rule.operations?.includes('restart'))).toBe(false)
  })

  it('keeps concrete resource exceptions and compacts operations by target and action', () => {
    let draft = emptySessionWizardDraft({ name: 'ops', group, quickConfig: 'operate' })
    const rule: AgentSessionResourceRule = {
      uid: 'frontend-uid',
      kind: 'Deployment',
      name: 'frontend',
      operations: ['scale'],
      action: 'Auto',
    }
    draft = addResourceRule(draft, rule)
    draft = addResourceRule(draft, { ...rule, operations: ['restart', 'scale'] })
    expect(draft.resourceRules).toHaveLength(2)
    const spec = buildUnifiedSpec(draft, 'admin')
    expect(spec.approval?.resourceRules).toEqual([
      { uid: 'frontend-uid', kind: 'Deployment', name: 'frontend', operations: ['scale'], action: 'Auto' },
      { uid: 'frontend-uid', kind: 'Deployment', name: 'frontend', operations: ['restart', 'scale'], action: 'Auto' },
    ])
    draft = removeResourceRule(draft, resourceRuleKey(rule))
    expect(draft.resourceRules).toHaveLength(1)
  })

  it('changing the default action prunes rules that no longer add anything', () => {
    let draft = emptySessionWizardDraft({ name: 'ops', group, quickConfig: 'operate' })
    draft = setApprovalDefault(draft, 'Auto')
    expect(draft.approvalDefault).toBe('Auto')
    expect(draft.kindRules.every((rule) => rule.action !== 'Auto')).toBe(true)
  })

  it('shows only rows supported by the current capabilities', () => {
    const draft = emptySessionWizardDraft({ name: 'env', group, quickConfig: 'environment' })
    const rows = approvalRows(draft)
    expect(rows.map((row) => [row.kind, row.operation])).toEqual([
      ['AgentEnvironment', 'reset'],
      ['AgentEnvironment', 'mount_middleware'],
      ['AgentEnvironment', 'delete'],
    ])
    expect(rows.map((row) => row.action)).toEqual(['Manual', 'Manual', 'Deny'])
    expect(defaultEnvironmentCapabilities()).toEqual(['status', 'access', 'file_read'])
    expect(SESSION_APPROVAL_ACTION_OPTIONS.map((option) => option.value)).toEqual(['Auto', 'Manual', 'ChangeRequest', 'Deny'])
  })
})

describe('session payload validation', () => {
  it('requires a name, a scope with UID and a valid lifetime', () => {
    const draft = emptySessionWizardDraft({ name: '', group, quickConfig: 'inspect' })
    expect(wizardStepProblem(draft, 0)).toContain('会话名称')
    expect(wizardStepProblem({ ...draft, name: 'sess', groupUID: '' }, 0)).toContain('资源组的 UID')
    expect(wizardStepProblem({ ...draft, name: 'sess', ttl: '2 hours' }, 0)).toContain('有效期')
    const tenantDraft = emptySessionWizardDraft({ name: 'sess', level: 'Tenant', tenant: 'digital-retail', quickConfig: 'inspect' })
    expect(wizardStepProblem(tenantDraft, 0)).toContain('租户的 UID')
    expect(wizardStepProblem({ ...tenantDraft, tenantUID: 'tenant-uid' }, 0)).toBeNull()
  })

  it('requires an explicit selection to name complete, unique UID-bound resources', () => {
    let draft = emptySessionWizardDraft({ name: 'sess', group, quickConfig: 'custom' })
    draft = { ...draft, selectionMode: 'Explicit' }
    expect(wizardStepProblem(draft, 2)).toContain('至少选择一个资源')
    expect(wizardStepProblem({ ...draft, selectionResources: [{ kind: 'Deployment', name: 'frontend' }] }, 2)).toContain('缺少对象 UID')
    expect(
      wizardStepProblem(
        { ...draft, selectionResources: [{ apiVersion: 'apps/v1', kind: 'Deployment', name: 'frontend', uid: 'uid-1' }] },
        2,
      ),
    ).toBeNull()
    expect(
      wizardStepProblem(
        {
          ...draft,
          selectionResources: [
            { apiVersion: 'apps/v1', kind: 'Deployment', name: 'frontend', uid: 'uid-1' },
            { apiVersion: 'apps/v1', kind: 'Deployment', name: 'other', uid: 'uid-1' },
          ],
        },
        2,
      ),
    ).toContain('重复列出 UID')
  })

  it('requires an environment or Helm target for those presets', () => {
    const envDraft = emptySessionWizardDraft({ name: 'env', group, quickConfig: 'environment' })
    expect(wizardStepProblem(envDraft, 1)).toContain('至少选择一个智能体环境')
    expect(wizardStepProblem({ ...envDraft, environmentTargets: [envTarget] }, 1)).toBeNull()
    const helmDraft = emptySessionWizardDraft({ name: 'helm', group, quickConfig: 'helm' })
    expect(wizardStepProblem(helmDraft, 1)).toContain('至少选择一个 Helm Release')
    expect(
      wizardStepProblem(
        { ...helmDraft, helmTargets: [{ apiVersion: 'helm.sh/v3', kind: 'HelmRelease', name: 'frontend', uid: 'release-uid' }] },
        1,
      ),
    ).toBeNull()
  })

  it('lists explicit resources only when the selection mode is explicit', () => {
    const draft = emptySessionWizardDraft({ name: 'sess', group, quickConfig: 'custom' })
    expect(resourcesForDraft(draft)).toEqual([])
    expect(resourcesForDraft({ ...draft, selectionMode: 'Explicit', selectionResources: [envTarget] })).toEqual([envTarget])
  })
})

describe('session preview, labels and change approval policy', () => {
  it('groups the server preview without inventing a verdict', () => {
    const groups = previewGroups({
      items: [
        { label: '读取日志', outcome: 'Allowed' },
        { label: '删除资源', outcome: 'Denied' },
        { label: '扩缩容', outcome: 'ApprovalRequired' },
      ],
    })
    expect(groups.map((group) => group.outcome)).toEqual(['Allowed', 'ApprovalRequired', 'Denied'])
    expect(groups.find((group) => group.outcome === 'Denied')?.items[0]?.label).toBe('删除资源')
  })

  it('labels a session scenario and round-trips its spec into an editable draft', () => {
    const session: AgentSessionUnified = {
      metadata: { name: 'sess-env', namespace: 'online-shop', uid: 'session-uid' },
      spec: {
        owner: { user: 'admin', client: 'Claude Code' },
        scope: { kind: 'ResourceGroup', ref: group },
        selection: { mode: 'Explicit', resources: [envTarget] },
        capabilities: ['environment'],
        environmentCapabilities: ['status', 'access', 'file_read'],
        tools: ['agent_environment'],
        approval: { defaultAction: 'Manual', kindRules: [{ kind: 'AgentEnvironment', operations: ['delete'], action: 'Deny' }] },
        sandbox: { enabled: false },
        ttl: '8h',
      },
    }
    expect(sessionScenarioText(session)).toBe('环境开发')
    const draft = draftFromSession(session)
    expect(draft).toMatchObject({
      level: 'ResourceGroup',
      groupName: 'shop-web',
      groupNamespace: 'online-shop',
      groupUID: 'group-uid',
      ttl: '8h',
      client: 'Claude Code',
      selectionMode: 'Explicit',
      environmentTargets: [envTarget],
      environmentCapabilities: ['status', 'access', 'file_read'],
    })
    expect(draft.name).toBe('sess-env')
  })

  it('reads change approval defaults, validates 0 to 5 and sends the singleton map', () => {
    expect(CHANGE_ENVIRONMENT_OPTIONS.map((option) => option.value)).toEqual(['dev', 'staging', 'prod'])
    expect(changeApprovalCountsOf(undefined)).toEqual({ dev: 0, staging: 1, prod: 2 })
    expect(changeApprovalCountsOf({ requiredApprovers: { prod: 4 } })).toEqual({ dev: 0, staging: 1, prod: 4 })
    expect(changeApprovalCountsProblem({ dev: 0, staging: 1, prod: 5 })).toBeNull()
    expect(changeApprovalCountsProblem({ dev: 0, staging: 1, prod: 6 })).toContain('0 到 5')
    expect(changeApprovalSpecFromCounts({ dev: 0, staging: 2, prod: 3 })).toEqual({
      requiredApprovers: { dev: 0, staging: 2, prod: 3 },
    })
  })

  it('applying a quick configuration resets an unrelated environment target list', () => {
    let draft = emptySessionWizardDraft({ name: 'ops', group, quickConfig: 'environment' })
    draft = { ...draft, environmentTargets: [envTarget] }
    draft = applyQuickConfig(draft, 'inspect')
    expect(draft.environmentTargets).toEqual([])
    expect(draft.environmentCapabilities).toEqual([])
    expect(draft.capabilities).toEqual(['kubernetes'])
    expect(draft.selectionMode).toBe('All')
  })
})
