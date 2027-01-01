import { describe, expect, it } from 'vitest'
import {
  CHANGE_ENVIRONMENT_OPTIONS,
  SESSION_APPROVAL_ACTION_OPTIONS,
  AGENT_TOOL_CAPABILITY,
  SESSION_QUICK_CONFIGS,
  addResourceRule,
  applyQuickConfig,
  approvalRows,
  permissionDefault,
  buildClonedUnifiedSpec,
  buildUnifiedSpec,
  changeApprovalCountsOf,
  changeApprovalCountsProblem,
  changeApprovalSpecFromCounts,
  compatibleAgentEnvTools,
  compatibleApproval,
  groupApprovalAction,
  defaultEnvironmentCapabilities,
  draftFromSession,
  effectiveKindAction,
  emptySessionWizardDraft,
  enrichWizardDraft,
  helmTargetSelectionResources,
  ordinaryAgentEnvPreviewMatches,
  permissionRowsForDraft,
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
import type { AgentTool } from '@/types/agent'
import type { AgentSessionKindRule, AgentSessionResourceRule, AgentSessionUnified, SessionPermissions } from '@/types/agent-session-unified'
import { AGENT_ENV_USER_TOOLS, groupAgentEnvTools } from '@/domain/agent-env-tools'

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
  it('offers the gateway preset only at tenant and project scope', () => {
    for (const level of ['Tenant', 'Project'] as const) {
      expect(quickConfigsForLevel(level).map((config) => config.id)).toEqual([
        'inspect',
        'troubleshoot',
        'change',
        'operate',
        'gateway',
        'custom',
      ])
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
    expect(SESSION_QUICK_CONFIGS).toHaveLength(9)
  })

  it('combines Kubernetes and native AgentEnv tools in an ordinary tenant session without a gateway', () => {
    const draft = {
      ...emptySessionWizardDraft({
        name: 'tenant-env',
        level: 'Tenant',
        tenant: 'digital-retail',
        tenantUID: 'tenant-uid',
        quickConfig: 'inspect',
      }),
      capabilities: ['kubernetes', 'environment'] as const,
      tools: ['get_resource', 'app_list', 'env_describe'] as const,
      selectionMode: 'Explicit' as const,
      environmentTargets: [
        { apiVersion: 'app.kubecube.io/v1', kind: 'AgentEnvironment', name: 'env-one', namespace: 'shop', uid: 'anchor-uid' },
      ],
    }
    const spec = buildUnifiedSpec({ ...draft, capabilities: [...draft.capabilities], tools: [...draft.tools] }, 'admin')
    expect(spec).not.toHaveProperty('agentEnvGateway')
    expect(spec.capabilities).toEqual(expect.arrayContaining(['kubernetes', 'environment']))
    expect(spec.tools).toEqual(expect.arrayContaining(['get_resource', 'app_list', 'env_describe']))
    expect(spec.selection).toEqual({
      mode: 'Explicit',
      resources: [expect.objectContaining({ kind: 'AgentEnvironment', uid: 'anchor-uid' })],
    })
  })

  it('presents all 57 user native tools by Chinese resource and operation', () => {
    expect(AGENT_ENV_USER_TOOLS).toHaveLength(57)
    const groups = groupAgentEnvTools(AGENT_ENV_USER_TOOLS)
    expect(groups).toHaveLength(12)
    expect(groups.find((group) => group.key === 'project')?.resource).toBe('工程')
    expect(groups.find((group) => group.key === 'project')?.tools).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'project_create', operation: '创建' })]),
    )
    expect(groups.flatMap((group) => group.tools)).toHaveLength(57)
  })

  it('keeps the common operate preset valid in every scope and offers Pod Exec', () => {
    const tenant = emptySessionWizardDraft({
      name: 'tenant-ops',
      level: 'Tenant',
      tenant: 'digital-retail',
      tenantUID: 'tenant-uid',
      quickConfig: 'operate',
    })
    const tenantSpec = buildUnifiedSpec(tenant, 'admin')
    expect(tenantSpec.capabilities).toEqual(['kubernetes'])
    expect(tenantSpec.tools).toEqual(expect.arrayContaining(['resource_apply', 'resource_delete', 'pod_exec']))
    expect(tenantSpec.tools).not.toContain('agent_environment')
    expect(tenantSpec.approval?.kindRules).not.toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'AgentEnvironment' })]))

    const groupDraft = emptySessionWizardDraft({ name: 'group-ops', group, quickConfig: 'operate' })
    const groupSpec = buildUnifiedSpec(groupDraft, 'admin')
    expect(groupSpec.capabilities).toEqual(expect.arrayContaining(['kubernetes', 'environment']))
    expect(groupSpec.tools).toEqual(expect.arrayContaining(['agent_environment', 'pod_exec']))
    expect(groupSpec.approval?.kindRules).not.toContainEqual({ kind: 'Pod', operations: ['exec'], action: 'Deny' })
  })

  it('keeps the sandbox preset dedicated and its Pod exec denial in place', () => {
    const draft = emptySessionWizardDraft({ name: 'sandbox', group, quickConfig: 'sandbox' })
    const spec = buildUnifiedSpec(draft, 'admin')
    expect(spec.sandbox).toEqual({ enabled: true })
    expect(spec.tools).not.toContain('pod_exec')
    expect(spec.approval).toBeUndefined()
    expect(spec.tools).not.toContain('get_resource')
    expect(spec.tools).not.toContain('resource_apply')
    expect(spec.tools).toContain('propose_change')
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
      kindRules: [
        { kind: 'AgentEnvironment', operations: ['reset', 'mount_middleware'], action: 'Manual' },
        { kind: 'AgentEnvironment', operations: ['delete'], action: 'Deny' },
      ],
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
    expect(spec.approval).toBeUndefined()
    const rows = approvalRows({ ...draft, selectionResources })
    expect(rows.some((row) => row.kind === 'HelmRelease' && row.operation !== 'chart_versions')).toBe(false)
    expect(rows.find((row) => row.kind === 'Deployment' && row.operation === 'update')?.actions).toEqual(['Auto', 'Manual', 'Deny'])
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
    expect(draft.quickConfig).toBe('helm')
  })

  it('keeps every quick-configuration tool inside the capabilities it declares', () => {
    const tools = Object.keys(AGENT_TOOL_CAPABILITY)
    expect(tools).toHaveLength(97)
    expect(AGENT_TOOL_CAPABILITY.request_create_deployment).toBe('kubernetes')
    expect(tools).toEqual(expect.arrayContaining(['helm_upgrade', 'env_describe', 'middleware_mount']))
    for (const config of SESSION_QUICK_CONFIGS) {
      for (const tool of config.tools) {
        const capability = AGENT_TOOL_CAPABILITY[tool]
        expect(capability === '' || config.capabilities.includes(capability), `${config.id} → ${tool}`).toBe(true)
      }
    }
  })

  it('rebuilds a clone from the draft and no longer copies the legacy approval', () => {
    const draft = emptySessionWizardDraft({ name: 'clone', group, quickConfig: 'inspect' })
    const source: AgentSessionUnified & { spec: { modificationApproval: unknown } } = {
      metadata: { name: 'source' },
      spec: {
        owner: { user: 'admin' },
        modificationApproval: { defaultAction: 'Reject', allowedTools: ['request_restart_workload'] },
      },
    }
    expect(buildClonedUnifiedSpec(draft, 'admin', source)).not.toHaveProperty('modificationApproval')
    expect(buildUnifiedSpec(draft, 'admin')).not.toHaveProperty('modificationApproval')
    // An edited draft decision window travels on the clone in the unified block.
    const edited = { ...draft, decisionTimeout: '5m' }
    expect(buildClonedUnifiedSpec(edited, 'admin', source).approval).toMatchObject({ decisionTimeout: '5m' })
  })

  it('keeps fixed-environment compatible tools and verifies ordinary AgentEnv previews', () => {
    const tools: AgentTool[] = ['get_resource', 'file_read', 'env_describe', 'project_create']
    expect(compatibleAgentEnvTools(tools, ['file_read', 'env_describe'])).toEqual(['get_resource', 'file_read', 'env_describe'])
    const draft = {
      ...emptySessionWizardDraft({
        name: 'tenant-env',
        level: 'Tenant',
        tenant: 'digital-retail',
        tenantUID: 'tenant-uid',
        quickConfig: 'inspect',
      }),
      capabilities: ['kubernetes', 'environment'] as const,
      tools,
      selectionMode: 'Explicit' as const,
      environmentTargets: [envTarget],
    }
    const spec = buildUnifiedSpec({ ...draft, capabilities: [...draft.capabilities], tools: [...draft.tools] }, 'admin')
    const preview = { items: [], tools: [...tools], selection: spec.selection }
    expect(ordinaryAgentEnvPreviewMatches(spec, preview)).toBe(true)
    expect(ordinaryAgentEnvPreviewMatches(spec, { items: [] })).toBe(false)
    expect(
      ordinaryAgentEnvPreviewMatches(spec, { ...preview, selection: { mode: 'Explicit', resources: [{ ...envTarget, uid: 'other' }] } }),
    ).toBe(false)
    expect(ordinaryAgentEnvPreviewMatches(spec, { ...preview, configuredTools: [...tools], tools: ['get_resource'] })).toBe(true)
    expect(ordinaryAgentEnvPreviewMatches(spec, { items: [], tools: tools.filter((tool) => tool !== 'project_create') })).toBe(false)
    expect(ordinaryAgentEnvPreviewMatches(spec, undefined)).toBe(false)
    expect(ordinaryAgentEnvPreviewMatches({ ...spec, agentEnvGateway: { scope: 'user', tools: ['env_list'] } }, { items: [] })).toBe(true)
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
    expect(effectiveKindAction(draft, 'Deployment', 'restart')).toBeUndefined()

    draft = setKindRuleAction(draft, 'Deployment', 'restart', 'Deny')
    expect(effectiveKindAction(draft, 'Deployment', 'restart')).toBe('Deny')
    expect(effectiveKindAction(draft, 'Deployment', 'scale')).toBe('Auto')

    draft = setKindRuleAction(draft, 'Deployment', 'restart', undefined)
    expect(effectiveKindAction(draft, 'Deployment', 'restart')).toBeUndefined()
    expect(draft.kindRules.some((rule) => rule.operations?.includes('restart'))).toBe(false)
  })

  it('keeps the other operations of a rule when only one of them changes', () => {
    let draft = emptySessionWizardDraft({ name: 'ops', group, quickConfig: 'operate' })
    // One rule carries two operations; editing one must not drop the other.
    draft = {
      ...draft,
      approvalDefault: 'Auto',
      kindRules: [{ kind: 'Deployment', operations: ['scale', 'restart'], action: 'Deny' }],
    }
    expect(effectiveKindAction(draft, 'Deployment', 'scale')).toBe('Deny')
    expect(effectiveKindAction(draft, 'Deployment', 'restart')).toBe('Deny')

    draft = setKindRuleAction(draft, 'Deployment', 'restart', 'Auto')
    // An explicit Auto survives even when it matches the current default.
    expect(effectiveKindAction(draft, 'Deployment', 'restart')).toBe('Auto')
    expect(effectiveKindAction(draft, 'Deployment', 'scale')).toBe('Deny')
    expect(draft.kindRules).toContainEqual({ kind: 'Deployment', operations: ['scale'], action: 'Deny' })
    expect(buildUnifiedSpec(draft, 'admin').approval?.kindRules).toContainEqual({
      kind: 'Deployment',
      operations: ['restart'],
      action: 'Auto',
    })
  })

  it('leaves the no-operations wildcard rule untouched when one kind rule changes', () => {
    let draft = emptySessionWizardDraft({ name: 'ops', group, quickConfig: 'operate' })
    draft = {
      ...draft,
      kindRules: [
        { kind: 'Deployment', action: 'Deny' },
        { kind: 'Deployment', operations: ['restart', 'scale'], action: 'Auto' },
      ],
    }
    draft = setKindRuleAction(draft, 'Deployment', 'restart', 'Manual')
    expect(draft.kindRules).toContainEqual({ kind: 'Deployment', action: 'Deny' })
    expect(effectiveKindAction(draft, 'Deployment', 'restart')).toBe('Manual')
    expect(effectiveKindAction(draft, 'Deployment', 'scale')).toBe('Auto')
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

  it('clearing the default action inherits instead of pruning explicit rules', () => {
    let draft = emptySessionWizardDraft({ name: 'ops', group, quickConfig: 'operate' })
    draft = setKindRuleAction(draft, 'Deployment', 'restart', 'Auto')
    expect(draft.kindRules).toContainEqual({ kind: 'Deployment', operations: ['restart'], action: 'Auto' })
    draft = setApprovalDefault(draft, 'Auto')
    expect(draft.approvalDefault).toBe('Auto')
    // A default change never rewrites a rule a person configured.
    expect(draft.kindRules).toContainEqual({ kind: 'Deployment', operations: ['restart'], action: 'Auto' })
    draft = setApprovalDefault(draft, undefined)
    expect(draft.approvalDefault).toBeUndefined()
    expect(draft.kindRules).toContainEqual({ kind: 'Deployment', operations: ['restart'], action: 'Auto' })
  })

  it('omits the whole approval block when a session inherits everything', () => {
    // A restricted workspace refuses a non-nil policy field, so a fully
    // inherited session must carry no `approval` at all.
    const draft = {
      ...emptySessionWizardDraft({ name: 'ops', group, quickConfig: 'operate' }),
      approvalDefault: undefined,
      decisionTimeout: '',
      kindRules: [],
      resourceRules: [],
    }
    expect(buildUnifiedSpec(emptySessionWizardDraft({ group }), 'admin')).not.toHaveProperty('approval')
    const spec = buildUnifiedSpec(draft, 'admin')
    expect(spec).not.toHaveProperty('approval')
  })

  it('omits an inherited default from the created spec and keeps explicit rules', () => {
    const rules: AgentSessionKindRule[] = [{ kind: 'Deployment', operations: ['restart'], action: 'Manual' }]
    const draft = {
      ...emptySessionWizardDraft({ name: 'ops', group, quickConfig: 'operate' }),
      approvalDefault: undefined,
      kindRules: rules,
    }
    const spec = buildUnifiedSpec(draft, 'admin')
    expect(spec.approval).not.toHaveProperty('defaultAction')
    expect(spec.approval?.kindRules).toEqual([{ kind: 'Deployment', operations: ['restart'], action: 'Manual' }])
  })

  it('round-trips a stored session without a default action as inherited', () => {
    const stored = {
      metadata: { name: 'ops', namespace: 'online-shop', uid: 'uid-ops' },
      spec: { owner: { user: 'admin' }, approval: { kindRules: [{ kind: 'Deployment', operations: ['restart'], action: 'Deny' }] } },
    }
    const draft = draftFromSession(stored as never)
    expect(draft.approvalDefault).toBeUndefined()
    const spec = buildUnifiedSpec(draft, 'admin')
    expect(spec.approval).not.toHaveProperty('defaultAction')
    expect(spec.approval?.kindRules).toContainEqual({ kind: 'Deployment', operations: ['restart'], action: 'Deny' })
  })

  it('shows only rows supported by the current capabilities', () => {
    const draft = emptySessionWizardDraft({ name: 'env', group, quickConfig: 'environment' })
    const rows = approvalRows(draft)
    expect(rows.every((row) => row.kind === 'AgentEnvironment')).toBe(true)
    expect(rows.find((row) => row.operation === 'reset')?.action).toBe('Manual')
    expect(rows.find((row) => row.operation === 'delete')?.action).toBe('Deny')
    expect(rows.some((row) => row.operation === 'shell_exec')).toBe(true)
    expect(defaultEnvironmentCapabilities()).toEqual(['status', 'access', 'file_read'])
    expect(SESSION_APPROVAL_ACTION_OPTIONS.map((option) => option.value)).toEqual(['Auto', 'Manual', 'Deny'])
  })

  it('maps app environment tools to their own approval kind only when selected', () => {
    const draft = emptySessionWizardDraft({ name: 'apps', group, quickConfig: 'environment' })
    const appEnvDraft: typeof draft = {
      ...draft,
      tools: ['app_env_create', 'app_env_rebuild', 'app_env_runtime_start', 'app_env_runtime_stop', 'app_env_delete'],
    }
    const appEnvRows = approvalRows(appEnvDraft)
    const appEnvOperations = appEnvRows.filter((row) => row.kind === 'ApplicationEnvironment').map((row) => row.operation)
    expect(appEnvOperations).toEqual(['create', 'update', 'delete', 'get', 'list'])
    expect(appEnvRows.some((row) => row.kind === 'AgentEnvironment')).toBe(true)
    expect(appEnvRows.some((row) => row.kind === 'ApplicationBlueprint')).toBe(false)
    expect(approvalRows({ ...appEnvDraft, capabilities: [] }).some((row) => row.kind === 'ApplicationEnvironment')).toBe(false)
    expect(approvalRows(draft).some((row) => row.kind === 'ApplicationEnvironment')).toBe(false)
    const appRows = approvalRows({ ...draft, tools: ['app_create', 'app_update', 'app_delete'] })
    expect(appRows.some((row) => row.kind === 'ApplicationBlueprint')).toBe(true)
    expect(appRows.some((row) => row.kind === 'ApplicationEnvironment')).toBe(false)
  })

  it('gives ordinary kinds the five resource verbs and a Pod exec and logs', () => {
    const draft = emptySessionWizardDraft({ name: 'ops', group, quickConfig: 'operate' })
    const serviceRows = approvalRows(draft).filter((row) => row.kind === 'Service')
    expect(serviceRows.map((row) => row.operation).slice(0, 5)).toEqual(['create', 'update', 'delete', 'get', 'list'])
    const podRows = approvalRows(draft).filter((row) => row.kind === 'Pod')
    expect(podRows.map((row) => row.operation).slice(0, 7)).toEqual(['create', 'update', 'delete', 'get', 'list', 'exec', 'logs'])
    const deploymentRows = approvalRows(draft).filter((row) => row.kind === 'Deployment')
    expect(deploymentRows.map((row) => row.operation).slice(0, 8)).toEqual([
      'create',
      'update',
      'delete',
      'get',
      'list',
      'scale',
      'restart',
      'set_image',
    ])
    // apply stays its own existing tool; it is not folded into create/update.
    expect(deploymentRows.some((row) => row.operation === 'apply')).toBe(false)
  })

  it('adds discovered and selected custom resources to the approval table', () => {
    const draft = emptySessionWizardDraft({ name: 'crd', group, quickConfig: 'custom' })
    // Source 1: a discovered kind passed in by the caller.
    const discoveredRows = approvalRows(draft, ['example.com/v1/Widget']).filter((row) => row.kind === 'Widget')
    expect(discoveredRows.map((row) => row.operation).slice(0, 5)).toEqual(['create', 'update', 'delete', 'get', 'list'])
    // Source 2: a kind the draft already selected, with no discovery argument.
    const withSelection = {
      ...draft,
      selectionMode: 'Explicit' as const,
      selectionResources: [{ apiVersion: 'example.com/v1', kind: 'Gadget', name: 'g', uid: 'gadget-uid' }],
    }
    const selectedRows = approvalRows(withSelection).filter((row) => row.kind === 'Gadget')
    expect(selectedRows.map((row) => row.operation).slice(0, 5)).toEqual(['create', 'update', 'delete', 'get', 'list'])
    // A kind-specific capability kind never slips into the custom path.
    const mixed = approvalRows(draft, ['AgentEnvironment'])
    expect(mixed.some((row) => row.kind === 'AgentEnvironment')).toBe(false)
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

describe('session permission rows and round trip', () => {
  it('returns approval rows with their API group and fine-grained environment tools', () => {
    const draft = emptySessionWizardDraft({ name: 'ops', group, quickConfig: 'operate' })
    const rows = permissionRowsForDraft(draft, ['v1/Pod', 'example.com/v1/Widget', 'apps/v1/Deployment'])
    expect(rows).toContainEqual({ group: '', kind: 'Pod', operation: 'logs', label: '查看日志', apiVersion: 'v1' })
    expect(rows).toContainEqual({ group: '', kind: 'Pod', operation: 'exec', label: '执行命令', apiVersion: 'v1' })
    expect(rows).toContainEqual({ group: 'apps', kind: 'Deployment', operation: 'update', label: '修改', apiVersion: 'apps/v1' })
    expect(rows).toContainEqual({ group: 'apps', kind: 'Deployment', operation: 'scale', label: '扩缩容', apiVersion: 'apps/v1' })
    expect(rows).toContainEqual({ group: 'apps', kind: 'Deployment', operation: 'set_image', label: '更新镜像', apiVersion: 'apps/v1' })
    expect(rows).toContainEqual({ group: 'example.com', kind: 'Widget', operation: 'get', label: '查看', apiVersion: 'example.com/v1' })
    expect(rows).toContainEqual({
      group: 'app.kubecube.io',
      kind: 'AgentEnvironment',
      operation: 'file_list',
      label: '列出文件',
      apiVersion: 'app.kubecube.io/v1',
    })
    expect(rows).toContainEqual({
      group: 'app.kubecube.io',
      kind: 'AgentEnvironment',
      operation: 'file_read',
      label: '读取文件',
      apiVersion: 'app.kubecube.io/v1',
    })
    expect(rows).toContainEqual({
      group: 'app.kubecube.io',
      kind: 'AgentEnvironment',
      operation: 'file_write',
      label: '写入文件',
      apiVersion: 'app.kubecube.io/v1',
    })
    expect(rows).toContainEqual({
      group: 'app.kubecube.io',
      kind: 'AgentEnvironment',
      operation: 'shell_exec',
      label: '执行 Shell 命令',
      apiVersion: 'app.kubecube.io/v1',
    })
    expect(rows).toContainEqual({
      group: 'app.kubecube.io',
      kind: 'AgentEnvironment',
      operation: 'browser_click',
      label: '点击',
      apiVersion: 'app.kubecube.io/v1',
    })
    expect(rows).toContainEqual({
      group: 'app.kubecube.io',
      kind: 'AgentEnvironment',
      operation: 'browser_eval',
      label: '执行脚本',
      apiVersion: 'app.kubecube.io/v1',
    })
    const environmentOperations = rows
      .filter((row) => row.group === 'app.kubecube.io' && row.kind === 'AgentEnvironment')
      .map((row) => row.operation)
    expect(environmentOperations).toEqual(expect.arrayContaining(['process_list', 'process_start', 'process_stop']))
    expect(environmentOperations).not.toContain('browser')
    expect(environmentOperations).not.toContain('shell')
    expect(
      permissionRowsForDraft(draft, ['apps/v1/Deployment'])
        .filter((row) => row.kind === 'Deployment')
        .map((row) => row.operation),
    ).toEqual(expect.arrayContaining(['scale', 'restart', 'set_image', 'get', 'list', 'update', 'create', 'delete']))
  })

  it('keeps a custom kind separate from the built-in kind with the same name', () => {
    const draft = emptySessionWizardDraft({ name: 'ops', group, quickConfig: 'custom' })
    const rows = permissionRowsForDraft(draft, ['apps/v1/Deployment', 'example.com/v1/Deployment'])
    const builtIn = rows.filter((row) => row.group === 'apps' && row.kind === 'Deployment')
    const custom = rows.filter((row) => row.group === 'example.com' && row.kind === 'Deployment')
    expect(builtIn.map((row) => row.operation)).toEqual([
      'create',
      'update',
      'delete',
      'get',
      'list',
      'scale',
      'restart',
      'set_image',
      'events',
      'render',
      'validate',
    ])
    expect(custom.map((row) => row.operation)).toEqual(['create', 'update', 'delete', 'get', 'list', 'events', 'render', 'validate'])
  })

  it('keeps read and runtime operations when the first permission switch builds an allowlist', () => {
    const draft = emptySessionWizardDraft({ name: 'matrix', level: 'Project', quickConfig: 'custom' })
    const rows = permissionRowsForDraft({
      ...draft,
      capabilities: ['environment'],
      tools: ['project_list', 'app_env_get', 'app_list', 'pipeline_run_logs', 'browser_snapshot', 'middleware_reset_seed'],
    })
    expect(rows.map((r) => r.kind + '/' + r.operation)).toEqual(
      expect.arrayContaining([
        'AgentEnvironment/browser_snapshot',
        'AgentEnvironment/middleware_reset_seed',
        'AgentEnvironment/env_expose',
        'PipelineRun/logs',
        'PipelineRun/get',
        'ProjectRepo/list',
        'ApplicationEnvironment/get',
        'ApplicationBlueprint/list',
      ]),
    )
  })

  it('uses the business resource kind groups for the AgentEnv business tools', () => {
    const draft = emptySessionWizardDraft({ name: 'env', group, quickConfig: 'environment' })
    const rows = permissionRowsForDraft({ ...draft, tools: [...draft.tools, 'project_list', 'app_env_list'] })
    expect(rows).toContainEqual({
      group: 'agentenv.kubecube.io',
      kind: 'ProjectRepo',
      operation: 'create',
      label: '创建',
      apiVersion: 'agentenv.kubecube.io/v1',
    })
    expect(rows).toContainEqual({
      group: 'agentenv.kubecube.io',
      kind: 'ApplicationEnvironment',
      operation: 'delete',
      label: '删除',
      apiVersion: 'agentenv.kubecube.io/v1',
    })
  })

  it('carries permissions through a draft and keeps explicit empty tables distinct', () => {
    const permissions: SessionPermissions = {
      operations: [
        { group: '', kind: 'Pod', operations: ['get', 'logs'] },
        { group: 'app.kubecube.io', kind: 'AgentEnvironment', operations: ['file_read', 'browser_click'] },
      ],
      additions: [
        {
          cluster: group.cluster,
          target: { apiVersion: 'v1', kind: 'Pod', namespace: 'payment-prod', name: 'checkout-api', uid: 'uid-a' },
          operations: ['get', 'logs'],
        },
      ],
      restrictions: [
        {
          cluster: group.cluster,
          target: { apiVersion: 'v1', kind: 'Pod', namespace: 'payment-prod', name: 'payment-worker', uid: 'uid-b' },
          operations: ['exec'],
        },
      ],
    }
    const session: AgentSessionUnified = {
      metadata: { name: 'perm', namespace: group.namespace, uid: 'session-uid' },
      spec: {
        owner: { user: 'admin' },
        scope: { kind: 'ResourceGroup', ref: group },
        permissions,
      },
    }
    const draft = draftFromSession(session)
    expect(draft.permissions).toEqual(permissions)
    expect(draft.permissions).not.toBe(permissions)
    expect(draft.permissions!.operations![0]).not.toBe(permissions.operations![0])
    expect(draft.permissions!.additions![0]!.target).not.toBe(permissions.additions![0]!.target)
    expect(buildUnifiedSpec(draft, 'admin').permissions).toEqual(permissions)
    expect(buildClonedUnifiedSpec(draft, 'admin', session).permissions).toEqual(permissions)
    expect(applyQuickConfig(draft, 'inspect').permissions).toEqual(permissions)

    const empty: SessionPermissions = { operations: [], additions: [], restrictions: [] }
    const emptyDraft = { ...draft, permissions: empty }
    const emptySpec = buildUnifiedSpec(emptyDraft, 'admin')
    expect(emptySpec.permissions).toEqual(empty)
    expect(emptySpec.permissions).not.toBe(empty)

    const omitted: SessionPermissions = { additions: [], restrictions: [] }
    const omittedDraft = { ...draft, permissions: omitted }
    const omittedSpec = buildUnifiedSpec(omittedDraft, 'admin')
    expect(omittedSpec.permissions).toEqual(omitted)
    expect(omittedSpec.permissions).not.toHaveProperty('operations')

    expect(buildUnifiedSpec(emptySessionWizardDraft({ name: 'plain', group }), 'admin')).not.toHaveProperty('permissions')
    expect(draftFromSession({ ...session, spec: { ...session.spec, permissions: undefined } }).permissions).toBeUndefined()
  })
})

it('preserves stored groups and the extra read operations of configured tools', () => {
  const draft = emptySessionWizardDraft({ group, quickConfig: 'inspect' })
  draft.permissions = { operations: [{ group: 'example.io', kind: 'Widget', operations: ['get'] }] }
  const rows = permissionRowsForDraft(draft, ['batch/v1/Job'])
  for (const [kind, api] of [
    ['Job', 'batch'],
    ['Widget', 'example.io'],
  ]) {
    expect(rows.filter((r) => r.kind === kind && r.group === api).map((r) => r.operation)).toEqual([
      'create',
      'update',
      'delete',
      'get',
      'list',
      'events',
      'render',
      'validate',
    ])
  }
})
it('accepts an unchanged set of group members and rejects a changed UID or multiple project pins', () => {
  const selected = [envTarget, { ...envTarget, name: 'second', uid: 'second-uid' }]
  const draft = emptySessionWizardDraft({ group, quickConfig: 'environment', environmentTargets: selected })
  const spec = buildUnifiedSpec(draft, 'admin')
  const response = { tools: spec.tools, items: [], selection: { mode: 'Explicit' as const, resources: [...selected].reverse() } }
  expect(ordinaryAgentEnvPreviewMatches(spec, response)).toBe(true)
  expect(ordinaryAgentEnvPreviewMatches({ ...spec, scope: { kind: 'Project', ref: { name: 'p' } } }, response)).toBe(false)
  response.selection.resources[0] = { ...envTarget, uid: 'changed' }
  expect(ordinaryAgentEnvPreviewMatches(spec, response)).toBe(false)
})

it('keeps restricted group discovery and qualified approvals separate', () => {
  const draft = emptySessionWizardDraft({ name: 'ops', group, quickConfig: 'operate' })
  const types = ['a.example/v1/Widget', 'b.example/v1/Widget']
  expect(permissionRowsForDraft(draft, types).some((r) => r.kind === 'Service')).toBe(false)
  const first = approvalRows(draft, types).find((r) => r.group === 'a.example' && r.operation === 'update')!
  expect(first.ruleKind).toBe('a.example/v1/Widget')
  const next = setKindRuleAction({ ...draft, approvalDefault: 'Auto' }, first.ruleKind, 'update', 'Manual')
  expect(
    approvalRows(next, types)
      .filter((r) => r.kind === 'Widget' && r.operation === 'update')
      .map((r) => r.action),
  ).toEqual(['Manual', 'Auto'])
})
it('only fills an unambiguous UID from the matching group and namespace', () => {
  const obj = { apiVersion: 'b.example/v1', kind: 'Widget', namespace: 'demo', name: 'one' }
  const draft = { ...emptySessionWizardDraft({ name: 'ops', group }), selectionResources: [obj] }
  const other = { ...obj, apiVersion: 'a.example/v1', uid: 'A' },
    right = { ...obj, uid: 'B' }
  expect(enrichWizardDraft(draft, [other, { ...right, namespace: 'elsewhere', uid: 'C' }, right]).selectionResources[0]?.uid).toBe('B')
  expect(enrichWizardDraft(draft, [right, { ...right, uid: 'C' }]).selectionResources[0]?.uid).toBeUndefined()
})

it('keeps custom kinds separate from built-in capabilities in all scopes', () => {
  for (const level of ['Tenant', 'Project', 'ResourceGroup'] as const) {
    const draft = emptySessionWizardDraft({ level, group, quickConfig: 'operate' })
    draft.permissions = { operations: [{ group: 'app.kubecube.io', kind: 'AgentEnvironment', operations: ['update'] }] }
    const runtime = permissionRowsForDraft(draft).filter((r) => r.group === 'app.kubecube.io' && r.kind === 'AgentEnvironment')
    expect(runtime.map((r) => r.operation)).not.toContain('update')
    expect(runtime.map((r) => r.operation)).toContain('process_start')
    for (const kind of ['AgentEnvironment', 'PipelineRun', 'HelmRelease']) {
      const rows = permissionRowsForDraft(draft, ['example.org/v1/' + kind]).filter((r) => r.group === 'example.org')
      expect(rows.filter(permissionDefault).map((r) => r.operation)).not.toContain('update')
      expect(rows.map((r) => r.operation)).toEqual(expect.arrayContaining(['create', 'update', 'delete', 'get', 'list']))
    }
  }
})

it('requires manual review for legacy non-Helm session and group rules', () => {
  expect(compatibleApproval('ChangeRequest', 'Deployment')).toBe('Manual')
  expect(groupApprovalAction('scale', 'ChangeRequest')).toBe('Manual')
  expect(groupApprovalAction('upgrade', 'ChangeRequest')).toBe('ChangeRequest')
})
