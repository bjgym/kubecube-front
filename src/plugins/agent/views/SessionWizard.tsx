import { msg as currentMessage, useMessage } from '@/shell/i18n/messages'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Alert, Button, Checkbox, Input, Modal, Select, Segmented, Space, Steps, Switch, Table, Tag, Typography, message } from 'antd'
import { ChevronDown, ChevronRight, Plus, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { AgentApi } from '@/api/agent'
import type { AgentMemberView, AgentTargetObject, AgentTool, ResourceGroup } from '@/types/agent'
import type {
  AgentSessionApprovalAction,
  AgentSessionApprovalOperation,
  AgentSessionUnified,
  SessionKindPermission,
} from '@/types/agent-session-unified'
import {
  ENVIRONMENT_CAPABILITY_OPTIONS,
  SESSION_APPROVAL_ACTION_LABELS,
  SESSION_APPROVAL_ACTION_OPTIONS,
  SESSION_APPROVAL_OPERATION_LABELS,
  SESSION_CAPABILITY_LABELS,
  SESSION_SCOPE_LEVELS,
  SESSION_SELECTION_MODE_LABELS,
  addResourceRule,
  AGENT_TOOL_CAPABILITY,
  SESSION_PREVIEW_OUTCOME_LABELS,
  approvalOperationForPermission,
  approvalRows,
  permissionDefault,
  type ApprovalRow as PermissionMatrixRow,
  applyQuickConfig,
  permissionKindOf,
  isSpecialTarget,
  sameTargetIdentity,
  buildClonedUnifiedSpec,
  buildUnifiedSpec,
  draftFromSession,
  emptySessionWizardDraft,
  enrichWizardDraft,
  compatibleAgentEnvTools,
  gatewayPreviewMatches,
  helmTargetSelectionResources,
  permissionRowsForDraft,
  quickConfigsForLevel,
  ordinaryAgentEnvPreviewMatches,
  replicaDescription,
  removeResourceRule,
  resourceRuleKey,
  resourcesForDraft,
  scopeDraft,
  setApprovalDefault,
  setEnvironmentCapability,
  setKindRuleAction,
  wizardStepProblem,
  type AgentQuickConfigId,
  type AgentAccessMigration,
  type SessionWizardDraft,
} from '@/domain/agent-session-unified'
import { PERMANENT_SESSION_TTL, sessionTtlLabel, sessionTtlOptions, suggestCloneSessionName } from '@/domain/agent-session'
import { modificationDecisionTimeoutError } from '@/domain/agent-modification'
import { groupAgentEnvTools, isAgentEnvNativeTool } from '@/domain/agent-env-tools'
import { environmentAnchorUID } from '@/api/resource'
import type { AgentScope } from '../scope'
import { userFacingError } from '../../shared'
import './session-permissions.css'
import { SessionKindNav } from './SessionKindNav'
import { SessionPolicyDetails } from './SessionPolicyDetails'
import { SessionEffectivePreview } from './SessionEffectivePreview'
import { SessionGateway } from './SessionGateway'
import { SessionResourceAdjustments } from './SessionResourceAdjustments'
import type { AgentEnvApi } from '../../agentenv/domain/api'

export type SessionWizardMode = 'create' | 'edit' | 'clone' | 'rebuild'

function resourceKey(resource: AgentTargetObject): string {
  return [resource.apiVersion || '', resource.kind || '', resource.namespace || '', resource.name || '', resource.uid || ''].join('|')
}

function targetFromMember(member: AgentMemberView, fallbackNamespace: string): AgentTargetObject {
  return {
    apiVersion: member.apiVersion,
    kind: member.kind,
    name: member.name,
    namespace: member.namespace || fallbackNamespace,
    ...(member.uid ? { uid: member.uid } : {}),
  }
}

function permissionRowKeyOf(row: Pick<PermissionMatrixRow, 'group' | 'kind' | 'operation'>): string {
  return `${row.group}|${row.kind}|${row.operation}`
}

/**
 * The four-step session wizard.
 *
 * Step one chooses the three-level scope, step two a quick configuration,
 * step three the resource range, operations and approval rules, and step four
 * shows the server's effective-permission preview. The wizard never decides
 * what a configuration effectively allows; it only sends the draft spec and
 * renders the preview answer.
 */
export function SessionWizard({
  api,
  gatewayApi,
  gatewayRoles,
  migration,
  scope,
  group,
  mode = 'create',
  sourceSession,
  initialSelection,
  initialQuickConfig,
  initialLevel,
  initialTenant,
  initialProject,
  existingNames = [],
  currentUser = '',
  draftPrefill,
  onClose,
  onCreated,
  onUpdated,
}: {
  api: AgentApi
  gatewayApi?: Pick<AgentEnvApi, 'listGatewayTools'> & Partial<Pick<AgentEnvApi, 'listEnvironments'>>
  gatewayRoles?: { platformAdmin?: boolean; tenantAdmin?: boolean; projectAdmin?: boolean }
  migration?: AgentAccessMigration
  scope: AgentScope & { restricted?: boolean }
  group?: ResourceGroup
  mode?: SessionWizardMode
  sourceSession?: AgentSessionUnified
  initialSelection?: AgentTargetObject[]
  initialQuickConfig?: AgentQuickConfigId
  initialLevel?: SessionWizardDraft['level']
  initialTenant?: string
  initialProject?: string
  existingNames?: string[]
  currentUser?: string
  /** Non-secret fields a staged draft may prefill; never scope or permissions. */
  draftPrefill?: { draftId?: string; name?: string; ttl?: string; client?: string }
  onClose: () => void
  onCreated?: (session: AgentSessionUnified) => void
  onUpdated?: (session: AgentSessionUnified) => void
}) {
  const msg = useMessage()

  const restricted = Boolean(scope.restricted)
  const scopeNamespace = scope.namespace || ''
  const scopeCluster = scope.cluster || ''
  const [step, setStep] = useState(0)
  const [replicaUIDs, setReplicaUIDs] = useState<string[]>()
  const [selectedKind, setSelectedKind] = useState('')
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const [manualKind, setManualKind] = useState('Deployment')
  const [manualName, setManualName] = useState('')
  const [manualUid, setManualUid] = useState('')
  const [ruleResourceKey, setRuleResourceKey] = useState('')
  const [ruleUid, setRuleUid] = useState('')
  const [ruleOperation, setRuleOperation] = useState<AgentSessionApprovalOperation>('scale')
  const [ruleAction, setRuleAction] = useState<AgentSessionApprovalAction>('Manual')
  const [approvalSelection, setApprovalSelection] = useState<string[]>([])
  const [batchApprovalAction, setBatchApprovalAction] = useState<AgentSessionApprovalAction>()

  const [draft, setDraft] = useState<SessionWizardDraft>(() => {
    if (sourceSession) {
      const fromSession = draftFromSession(sourceSession)
      if (mode === 'clone') {
        if (fromSession.sandboxEnabled) fromSession.selectionResources = []
        fromSession.name = suggestCloneSessionName(sourceSession.metadata.name, existingNames)
      }
      return fromSession
    }
    const level = initialLevel || 'ResourceGroup'
    const tenant = initialTenant || scope.tenant || ''
    const project = initialProject || scope.project || ''
    const initial = emptySessionWizardDraft({
      name: draftPrefill?.name || '',
      level: level === 'Tenant' || level === 'Project' ? level : 'ResourceGroup',
      tenant,
      tenantUID: scope.tenants?.find((entry) => entry.name === tenant)?.uid || '',
      project,
      projectUID: scope.projects?.find((entry) => entry.name === project)?.uid || '',
      group: group
        ? {
            name: group.metadata.name,
            namespace: group.metadata.namespace,
            uid: group.metadata.uid || group.status?.groupUID,
            cluster: group.spec.cluster || scopeCluster,
          }
        : { name: '', namespace: scopeNamespace, uid: '', cluster: scopeCluster },
      cluster: scopeCluster,
      ttl: draftPrefill?.ttl || '2h',
      client: draftPrefill?.client || '',
      quickConfig: restricted ? 'inspect' : migration?.kind || initialQuickConfig || 'inspect',
      agentEnvGateway: migration?.kind === 'gateway' ? migration.gateway : undefined,
      selectionResources: initialSelection,
    })
    if (
      !restricted &&
      level !== 'ResourceGroup' &&
      !migration &&
      initialSelection?.length === 1 &&
      initialSelection[0] &&
      isSpecialTarget(initialSelection[0], 'AgentEnvironment')
    ) {
      initial.selectionResources = []
      initial.environmentTargets = initialSelection
      initial.capabilities = ['environment']
      initial.tools = ['list_permissions']
    }
    if (!restricted && migration?.kind === 'environment') {
      initial.tools = [...migration.tools]
      initial.environmentCapabilities = [...migration.environmentCapabilities]
    }
    return initial
  })

  const levelOptions = useMemo(() => SESSION_SCOPE_LEVELS.filter((level) => !restricted || level.value === 'ResourceGroup'), [restricted])
  const groupNamespace = draft.groupNamespace || group?.metadata.namespace || scopeNamespace
  const groupCluster = draft.groupCluster || group?.spec.cluster || scopeCluster
  const groupsEnabled = draft.level === 'ResourceGroup' && !group && Boolean(groupNamespace && groupCluster)
  const groupsQuery = useQuery({
    queryKey: ['agent', 'session-wizard-groups', groupCluster, groupNamespace],
    queryFn: () => api.listResourceGroups(groupNamespace, groupCluster),
    enabled: groupsEnabled,
    retry: false,
  })
  const groupChoices = useMemo(() => {
    const list: ResourceGroup[] = groupsQuery.data?.items ? [...groupsQuery.data.items] : []
    if (group && !list.some((item) => item.metadata.name === group.metadata.name && item.metadata.namespace === group.metadata.namespace)) {
      list.unshift(group)
    }
    return list.map((item) => ({
      value: `${item.metadata.namespace || ''}/${item.metadata.name}`,
      label: `${item.spec.displayName || item.metadata.name}${item.metadata.namespace ? ` · ${item.metadata.namespace}` : ''}`,
      group: item,
    }))
  }, [groupsQuery.data, group])
  const membersQuery = useQuery({
    queryKey: ['agent', 'members', groupCluster, groupNamespace, draft.groupName],
    queryFn: () => api.listMembers(draft.groupNamespace || groupNamespace, draft.groupName, groupCluster),
    enabled: draft.level === 'ResourceGroup' && Boolean(draft.groupName && (draft.groupNamespace || groupNamespace)),
    retry: false,
  })
  const members = useMemo(() => [...(membersQuery.data?.declared || []), ...(membersQuery.data?.derived || [])], [membersQuery.data])
  // Member rows do not always carry a UID, while an explicit selection must be
  // bound by UID. The authorization picker already walks the same namespace and
  // returns UIDs, so ask it for the objects the group can reach when the caller
  // holds that permission; a refusal only leaves the member's own UID (or a
  // manual entry) in charge.
  // The option read always answers every kind the caller may target; the kinds
  // query only widens the object walk. Ask for the kinds a member row could not
  // spell a UID for, so their objects are resolvable without naming a fixed
  // list the backend would ignore for the kind picker anyway.
  const memberKindTokens = useMemo(
    () => [
      ...new Set(
        members
          .filter((member) => !member.uid)
          .map((member) => `${member.apiVersion}/${member.kind}`)
          .filter((token) => token !== '/'),
      ),
    ],
    [members],
  )
  const permissionOptionsQuery = useQuery({
    queryKey: ['agent', 'session-wizard-permission-options', groupCluster, groupNamespace, draft.groupName, memberKindTokens.join(',')],
    queryFn: () =>
      api.listPermissionOptions(draft.groupNamespace || groupNamespace, draft.groupName, {
        cluster: groupCluster,
        ...(memberKindTokens.length ? { kinds: memberKindTokens } : {}),
      }),
    enabled:
      draft.level === 'ResourceGroup' &&
      !restricted &&
      Boolean(draft.groupName && (draft.groupNamespace || groupNamespace) && groupCluster) &&
      membersQuery.isSuccess,
    retry: false,
  })
  const memberResources = useMemo(
    () =>
      members.map((member) => {
        const resource = targetFromMember(member, draft.groupNamespace || groupNamespace)
        if (!resource.uid) {
          const uids = new Set(
            (permissionOptionsQuery.data?.objects || [])
              .filter((item) => sameTargetIdentity(item, resource))
              .map((item) => item.uid)
              .filter(Boolean),
          )
          if (uids.size === 1) resource.uid = [...uids][0]
        }
        return resource
      }),
    [members, draft.groupNamespace, groupNamespace, permissionOptionsQuery.data],
  )
  const resourceLabel = useCallback(
    (resource: AgentTargetObject) => `${resource.kind || msg('资源')}/${resource.name || msg('未命名')}`,
    [msg],
  )
  const memberOptions = useMemo(
    () => memberResources.map((resource) => ({ value: resourceKey(resource), label: resourceLabel(resource) })),
    [memberResources, resourceLabel],
  )
  const environmentChoices = useMemo(
    () =>
      members
        .filter((member) => isSpecialTarget(member, 'AgentEnvironment'))
        .map((member) => ({
          value: member.name,
          label: member.environmentName || member.name,
          resource: targetFromMember(member, draft.groupNamespace || groupNamespace),
        })),
    [members, draft.groupNamespace, groupNamespace],
  )
  const [updatedGroup, setUpdatedGroup] = useState<ResourceGroup>()
  const selectedGroup = useMemo(
    () =>
      (updatedGroup &&
      updatedGroup.metadata.name === draft.groupName &&
      updatedGroup.metadata.namespace === groupNamespace &&
      updatedGroup.spec.cluster === groupCluster
        ? updatedGroup
        : undefined) ||
      group ||
      groupChoices.find(
        (choice) =>
          choice.group.metadata.name === draft.groupName && (choice.group.metadata.namespace || '') === (draft.groupNamespace || ''),
      )?.group,
    [group, groupChoices, draft.groupName, draft.groupNamespace, updatedGroup, groupCluster, groupNamespace],
  )
  const helmChoices = useMemo(() => {
    const memberTargetsByName = new Map(
      members
        .filter((entry) => entry.kind === 'HelmRelease')
        .map((member) => [member.name, targetFromMember(member, draft.groupNamespace || groupNamespace)]),
    )
    return (selectedGroup?.spec.helmBindings || []).map((binding) => {
      const uid = binding.uid || memberTargetsByName.get(binding.name)?.uid
      const resources = (binding.resources || []).map((resource) => ({
        apiVersion: resource.apiVersion,
        kind: resource.kind,
        name: resource.name,
        ...(resource.namespace || binding.namespace ? { namespace: resource.namespace || binding.namespace } : {}),
        ...(resource.uid ? { uid: resource.uid } : {}),
      }))
      return {
        value: binding.name,
        label: `${binding.name}${binding.chartVersion ? ` · ${binding.chartVersion}` : ''}`,
        resource: {
          apiVersion: 'helm.sh/v3',
          kind: 'HelmRelease',
          name: binding.name,
          namespace: binding.namespace || draft.groupNamespace || groupNamespace,
          ...(uid ? { uid } : {}),
        },
        ...(resources.length ? { resources } : {}),
      }
    })
  }, [members, selectedGroup, draft.groupNamespace, groupNamespace])
  const needsGroup = draft.level === 'ResourceGroup' && !selectedGroup
  const ttlLimit = draft.level === 'ResourceGroup' ? selectedGroup?.spec.agent?.maxSessionTTL : undefined
  const ttlOptions = sessionTtlOptions(ttlLimit, !needsGroup && !draft.sandboxEnabled)
  const permanent = draft.ttl === PERMANENT_SESSION_TTL
  const unavailable = permanent && !ttlOptions.some((item) => item.value === draft.ttl)
  const selectedQuickConfig = quickConfigsForLevel(draft.level).find((config) => config.id === draft.quickConfig)
  const [waitingHelm, setWaitingHelm] = useState(false)
  const refreshMembers = membersQuery.refetch
  useEffect(() => {
    if (!waitingHelm || selectedQuickConfig?.target !== 'helm') return
    let current = true
    const refresh = async () => {
      try {
        const fresh = await api.getResourceGroup(groupNamespace, draft.groupName, groupCluster)
        if (!current) return
        if (fresh.metadata.uid && draft.groupUID && fresh.metadata.uid !== draft.groupUID) {
          void message.error(currentMessage('资源组已重建，请重新选择'))
          return
        }
        setUpdatedGroup(fresh)
        await refreshMembers()
        const bindings = fresh.spec.helmBindings || []
        if (current && bindings.length === 1) {
          const binding = bindings[0]!
          setDraft((prev) => ({
            ...prev,
            helmTargets: [
              {
                kind: 'HelmRelease',
                apiVersion: 'helm.sh/v3',
                name: binding.name,
                namespace: binding.namespace || groupNamespace,
                uid: binding.uid,
              },
            ],
          }))
        }
        if (current && bindings.length) setWaitingHelm(false)
      } catch {
        if (current) void message.warning(currentMessage('未能更新 Helm 绑定，请重试'))
      }
    }
    window.addEventListener('focus', refresh)
    return () => {
      current = false
      window.removeEventListener('focus', refresh)
    }
  }, [waitingHelm, selectedQuickConfig?.target, api, draft.groupName, draft.groupUID, groupCluster, groupNamespace, refreshMembers])
  const selectedEnvironmentNames = draft.environmentTargets.map((resource) => resource.name)
  const selectedHelmNames = draft.helmTargets.map((resource) => resource.name)
  const effectiveDraft = useMemo(() => {
    const enriched = enrichWizardDraft(draft, memberResources)
    const environmentNames = new Set(environmentChoices.map((choice) => choice.value))
    const helmNames = new Set(helmChoices.map((choice) => choice.value))
    const filtered = {
      ...enriched,
      environmentTargets:
        draft.level === 'ResourceGroup'
          ? enriched.environmentTargets.filter((resource) => environmentNames.has(resource.name || ''))
          : enriched.environmentTargets,
      helmTargets:
        draft.level === 'ResourceGroup'
          ? enriched.helmTargets.filter((resource) => helmNames.has(resource.name || ''))
          : enriched.helmTargets,
    }
    return {
      ...filtered,
      selectionResources: helmTargetSelectionResources(filtered, selectedGroup?.spec.helmBindings || []),
    }
  }, [draft, memberResources, environmentChoices, helmChoices, selectedGroup])
  const explicitResources = resourcesForDraft(effectiveDraft)
  const adjustmentResources = useMemo(() => {
    const seen = new Set<string>()
    const list: AgentTargetObject[] = []
    for (const resource of [...explicitResources, ...memberResources, ...(permissionOptionsQuery.data?.objects || [])]) {
      const key = resourceKey(resource)
      if (seen.has(key)) continue
      seen.add(key)
      list.push(resource)
    }
    return list
  }, [explicitResources, memberResources, permissionOptionsQuery.data])
  const previewSpec = useMemo(
    () =>
      mode === 'clone' && sourceSession
        ? buildClonedUnifiedSpec(effectiveDraft, currentUser, sourceSession)
        : buildUnifiedSpec(effectiveDraft, currentUser),
    [mode, sourceSession, effectiveDraft, currentUser],
  )
  const previewNamespace = draft.level === 'ResourceGroup' ? draft.groupNamespace || groupNamespace : undefined
  const previewCluster = groupCluster || scopeCluster || undefined
  const groupKinds = (permissionOptionsQuery.data?.kinds || []).map((k) => k.apiVersion + '/' + k.kind)
  // Removing all external access must also work when the original source
  // inventory is unavailable. The patch still goes through server validation.
  const clearingReads = mode === 'edit' && draft.sandboxEnabled && !draft.selectionResources.length
  const previewQuery = useQuery({
    queryKey: ['agent', 'session-preview', previewCluster, previewNamespace, currentUser, JSON.stringify(previewSpec)],
    queryFn: () => api.previewAgentSession(previewSpec, { namespace: previewNamespace, cluster: previewCluster }),
    enabled: !clearingReads && (step >= 2 || (draft.sandboxEnabled && Boolean(draft.groupUID))),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  })
  const replicas = previewQuery.data?.replicas ?? []
  const eligible = replicas.filter((r) => !r.blocked)
  const selection = replicaUIDs ?? eligible.map((r) => r.source.uid)
  const previewReplicas = useQuery({
    queryKey: ['agent', 'replica-preview', previewCluster, previewNamespace, previewSpec, replicaUIDs],
    queryFn: () => api.previewAgentSession(previewSpec, { namespace: previewNamespace, cluster: previewCluster, replicaUIDs }),
    enabled: draft.sandboxEnabled && Boolean(replicaUIDs?.length) && mode !== 'edit',
    retry: false,
    gcTime: 0,
  })
  const resolvedReplicas = replicaUIDs ? previewReplicas.data?.replicas : replicas
  const discoveredKinds = previewQuery.data?.permissions ?? groupKinds
  const permissionMatrixRows = approvalRows(effectiveDraft, discoveredKinds)
  const kindLabel = (row: PermissionMatrixRow) =>
    permissionMatrixRows.some((r) => r.kind === row.kind && r.group !== row.group) ? row.kind + ' · ' + (row.group || 'core') : row.kind
  const kinds = Array.from(new Set(permissionMatrixRows.map(kindLabel)))
  const activeKind = kinds.includes(selectedKind) ? selectedKind : ''
  const visibleRows = activeKind ? permissionMatrixRows.filter((row) => kindLabel(row) === activeKind) : permissionMatrixRows
  const allowedPermissionKeys = useMemo(() => {
    const operations = draft.permissions?.operations
    if (!operations) return null
    return new Set(
      operations.flatMap((entry) => (entry.operations || []).map((operation) => `${entry.group || ''}|${entry.kind}|${operation}`)),
    )
  }, [draft.permissions?.operations])
  const permissionAllowed = (row: Pick<PermissionMatrixRow, 'group' | 'kind' | 'operation'>) =>
    allowedPermissionKeys === null ? permissionDefault(row) : allowedPermissionKeys.has(permissionRowKeyOf(row))
  const previewPermissions = previewQuery.data?.permissions ?? []
  function renderPermissionResult(row: Pick<PermissionMatrixRow, 'group' | 'kind' | 'operation'>) {
    if (allowedPermissionKeys !== null && !permissionAllowed(row)) return <span className="text-ink-weak">{msg('未授权')}</span>
    if (previewQuery.isError || previewQuery.data?.truncated) return <span className="text-ink-weak">{msg('预览不可用')}</span>
    if (previewQuery.isLoading || previewQuery.isFetching) {
      return <span className="text-ink-weak">{msg('计算中')}</span>
    }
    const matches = previewPermissions.filter(
      (entry) => (entry.group || '') === row.group && entry.kind === row.kind && entry.operation === row.operation,
    )
    if (!matches.length) return <span className="text-ink-weak">{msg('待服务端确认')}</span>
    const outcomes = new Set(matches.map((entry) => `${entry.outcome}|${entry.action || ''}`))
    if (outcomes.size > 1) return <span className="text-ink-weak">{msg('按具体资源确认')}</span>
    const first = matches[0]!
    if (first.reason === 'target-required') return msg('按具体资源确认')
    if (first.reason === 'tool-unavailable') return msg('未授权')
    const label = first.action ? SESSION_APPROVAL_ACTION_LABELS[first.action] : SESSION_PREVIEW_OUTCOME_LABELS[first.outcome]
    return (
      <span
        className={
          first.action === 'Manual'
            ? 'text-info'
            : first.action === 'Auto'
              ? 'text-online'
              : first.action === 'Deny'
                ? 'text-danger'
                : undefined
        }
      >
        {label}
      </span>
    )
  }
  // Selection may span resource kinds and operations. Only an action every
  // selected row offers is choosable, so a batch write can never apply to part
  // of the selection.
  const selectedApprovalRows = permissionMatrixRows.filter(
    (row) => approvalSelection.includes(permissionRowKeyOf(row)) && permissionAllowed(row),
  )
  const selectedApprovalKindCount = new Set(selectedApprovalRows.map((row) => row.ruleKind)).size
  const batchApprovalActions: AgentSessionApprovalAction[] =
    selectedApprovalRows.length === 0
      ? []
      : SESSION_APPROVAL_ACTION_OPTIONS.map((option) => option.value).filter((action) =>
          selectedApprovalRows.every((row) => row.actions.includes(action)),
        )
  const batchApprovalActionUsable =
    batchApprovalAction !== undefined && batchApprovalActions.includes(batchApprovalAction) && selectedApprovalRows.length > 0
  const gateway = draft.agentEnvGateway
  const canManageGateway = Boolean(
    gatewayRoles?.platformAdmin ||
    (gatewayRoles?.tenantAdmin && (draft.tenant === scope.tenant || (draft.level === 'Project' && draft.project === scope.project))) ||
    (gatewayRoles?.projectAdmin && draft.level === 'Project' && draft.project === scope.project),
  )
  const gatewayCatalogue = useQuery({
    queryKey: ['agentenv', 'gateway-tools', gateway?.scope, currentUser],
    queryFn: ({ signal }) => gatewayApi!.listGatewayTools(gateway!.scope, { signal }),
    enabled: Boolean(gatewayApi && gateway && step >= 2),
    retry: false,
  })

  const ordinaryAgentEnv = !gateway && (draft.level === 'Tenant' || draft.level === 'Project')
  const fixedEnvironmentTarget = draft.environmentTargets[0]
  const agentEnvScope = fixedEnvironmentTarget ? 'env' : 'user'
  const sourceFixedEnvironment = Boolean(
    sourceSession &&
    (sourceSession.spec.agentEnvGateway?.scope === 'env' ||
      (!sourceSession.spec.agentEnvGateway &&
        (sourceSession.spec.scope?.kind === 'Tenant' || sourceSession.spec.scope?.kind === 'Project') &&
        sourceSession.spec.selection?.mode === 'Explicit' &&
        (sourceSession.spec.selection.resources || []).some((resource) => isSpecialTarget(resource, 'AgentEnvironment')))),
  )
  const fixedEnvironmentLocked = mode === 'edit' && sourceFixedEnvironment
  const agentEnvCatalogue = useQuery({
    queryKey: ['agentenv', 'gateway-tools', agentEnvScope, currentUser],
    queryFn: ({ signal }) => gatewayApi!.listGatewayTools(agentEnvScope, { signal }),
    enabled: Boolean(gatewayApi && ordinaryAgentEnv && step >= 2),
    retry: false,
  })
  const environmentDirectory = useQuery({
    queryKey: [
      'agentenv',
      'session-environments',
      currentUser,
      scope.cluster,
      scope.namespace,
      draft.tenant || scope.tenant,
      draft.project || scope.project,
    ],
    queryFn: async ({ signal }) => {
      const directory = await gatewayApi!.listEnvironments!(
        {
          cluster: scope.cluster,
          namespace: scope.namespace,
          tenant: draft.tenant || scope.tenant,
          project: draft.project || scope.project,
        },
        { signal },
      )
      const personalEnvironments = directory.items.filter(
        (env) =>
          env.owner_user === currentUser &&
          !env.group_uid &&
          env.id &&
          env.cluster &&
          env.namespace &&
          !['deleted', 'deleting', 'failed'].includes(env.status),
      )

      const entries = await Promise.all(
        personalEnvironments.map(async (env) => ({
          ...env,
          anchor_uid: await environmentAnchorUID(env).catch(() => undefined),
        })),
      )
      return entries.filter((env) => env.anchor_uid)
    },
    enabled: Boolean(gatewayApi?.listEnvironments && ordinaryAgentEnv && step >= 2),
    retry: false,
  })

  const updateDraft = (updater: (current: SessionWizardDraft) => SessionWizardDraft) => {
    setSubmitError('')
    setDraft((current) => updater(current))
  }

  const updateAgentEnvTools = (tool: string, checked: boolean) => {
    updateDraft((current) => {
      const tools = checked
        ? current.tools.includes(tool as AgentTool)
          ? current.tools
          : [...current.tools, tool as AgentTool]
        : current.tools.filter((item) => item !== tool)
      const needsEnvironment = tools.some(isAgentEnvNativeTool) || current.environmentTargets.length > 0
      const capabilities = needsEnvironment
        ? [...new Set([...current.capabilities, 'environment' as const])]
        : current.capabilities.filter((capability) => capability !== 'environment')
      return { ...current, tools, capabilities }
    })
  }

  const personalEnvironments = environmentDirectory.data || []
  const chooseFixedEnvironment = async (environmentID?: string) => {
    const environment = personalEnvironments.find((item) => item.id === environmentID)
    if (!environment) {
      updateDraft((current) => ({
        ...current,
        environmentTargets: [],
        capabilities: current.tools.some(isAgentEnvNativeTool)
          ? current.capabilities
          : current.capabilities.filter((capability) => capability !== 'environment'),
      }))
      return
    }
    if (!gatewayApi) return
    const fixed = await gatewayApi.listGatewayTools('env').catch(() => undefined)
    if (!fixed) {
      setSubmitError(msg('固定环境工具目录加载失败，请重试'))
      return
    }
    const uid = environment.anchor_uid
    if (!uid) {
      setSubmitError(msg('无法确认环境 UID，请刷新后重试'))
      return
    }
    const removed = draft.tools.filter((tool) => isAgentEnvNativeTool(tool) && !fixed.items.includes(tool))
    if (removed.length) void message.warning(msg('固定环境不支持以下工具，已取消选择') + ' ' + removed.join(', '))
    const target: AgentTargetObject = {
      apiVersion: 'app.kubecube.io/v1',
      kind: 'AgentEnvironment',
      name: environment.id,
      namespace: environment.namespace,
      ...(uid ? { uid } : {}),
    }
    updateDraft((current) => ({
      ...current,
      selectionMode: 'Explicit',
      environmentTargets: [target],
      tools: compatibleAgentEnvTools(current.tools, fixed.items),
      capabilities: [...new Set([...current.capabilities, 'environment' as const])],
    }))
  }

  // One update for the whole selection: every selected row gets the same action
  // through `setKindRuleAction`, so the draft never holds a partially applied
  // batch. The action is only offered when every row allows it.
  const applyBatchApprovalAction = () => {
    const action = batchApprovalAction
    if (action === undefined || !selectedApprovalRows.length || !batchApprovalActions.includes(action)) return
    updateDraft((current) =>
      selectedApprovalRows.reduce<SessionWizardDraft>((next, row) => {
        const operation = approvalOperationForPermission(row)
        return operation ? setKindRuleAction(next, row.ruleKind, operation, action) : next
      }, current),
    )
  }

  const setPermissionAllowed = (row: PermissionMatrixRow, allowed: boolean) => {
    updateDraft((current) => {
      const currentRows = permissionRowsForDraft(current, discoveredKinds)
      const existing = current.permissions
      const operations: SessionKindPermission[] = existing?.operations
        ? existing.operations.map((entry) => ({ ...entry, operations: [...(entry.operations || [])] }))
        : currentRows.filter(permissionDefault).reduce<SessionKindPermission[]>((entries, currentRow) => {
            let entry = entries.find((item) => item.group === currentRow.group && item.kind === currentRow.kind)
            if (!entry) {
              entry = { group: currentRow.group, kind: currentRow.kind, operations: [] }
              entries.push(entry)
            }
            if (!entry.operations.includes(currentRow.operation)) entry.operations.push(currentRow.operation)
            return entries
          }, [])
      const entry = operations.find((item) => (item.group || '') === row.group && item.kind === row.kind)
      if (allowed) {
        if (entry) {
          if (!entry.operations.includes(row.operation)) entry.operations.push(row.operation)
        } else {
          operations.push({ group: row.group, kind: row.kind, operations: [row.operation] })
        }
      } else if (entry) {
        entry.operations = entry.operations.filter((operation) => operation !== row.operation)
        if (!entry.operations.length) operations.splice(operations.indexOf(entry), 1)
      }
      return { ...current, permissions: { ...(existing || {}), operations } }
    })
  }

  const chooseLevel = (level: string) => {
    const nextLevel = level as SessionWizardDraft['level']
    updateDraft((current) => {
      const next: SessionWizardDraft = {
        ...current,
        level: nextLevel,
        quickConfig:
          quickConfigsForLevel(nextLevel).some((config) => config.id === current.quickConfig) || !restricted
            ? current.quickConfig
            : 'inspect',
      }
      if (!quickConfigsForLevel(nextLevel).some((config) => config.id === next.quickConfig)) {
        return applyQuickConfig(next, 'inspect', true)
      }
      return scopeDraft(next)
    })
  }

  const chooseTenant = (value: string) => {
    const found = scope.tenants?.find((tenant) => tenant.name === value)
    updateDraft((current) => ({ ...current, tenant: value, tenantUID: found?.uid || '' }))
  }

  const chooseProject = (value: string) => {
    const found = scope.projects?.find((project) => project.name === value)
    updateDraft((current) => ({ ...current, project: value, projectUID: found?.uid || '' }))
  }

  const chooseGroup = (value: string) => {
    setReplicaUIDs(undefined)
    const found = groupChoices.find((choice) => choice.value === value)
    if (!found) return
    updateDraft((current) => ({
      ...current,
      ...(current.sandboxEnabled ? { selectionResources: [] } : {}),
      groupName: found.group.metadata.name,
      groupNamespace: found.group.metadata.namespace || '',
      groupUID: found.group.metadata.uid || found.group.status?.groupUID || '',
      groupCluster: found.group.spec.cluster || groupCluster,
    }))
  }

  const chooseEnvironmentTargets = (names: string[]) => {
    const byName = new Map(environmentChoices.map((choice) => [choice.value, choice.resource]))
    updateDraft((current) => ({
      ...current,
      environmentTargets: names.map((name) => byName.get(name)).filter((resource): resource is AgentTargetObject => Boolean(resource)),
    }))
  }

  const chooseHelmTargets = (names: string[]) => {
    const byName = new Map<string, AgentTargetObject>(helmChoices.map((choice) => [choice.value, choice.resource]))
    updateDraft((current) => ({
      ...current,
      helmTargets: names.map((name) => byName.get(name)).filter((resource): resource is AgentTargetObject => Boolean(resource)),
    }))
  }

  const chooseExplicitResources = (keys: string[]) => {
    const byKey = new Map(memberResources.map((resource) => [resourceKey(resource), resource]))
    updateDraft((current) => {
      const preserved = current.sandboxEnabled ? [] : current.selectionResources.filter((resource) => !byKey.has(resourceKey(resource)))
      const chosen = keys.map((key) => byKey.get(key)).filter((resource): resource is AgentTargetObject => Boolean(resource))
      return { ...current, selectionResources: [...preserved, ...chosen] }
    })
  }

  const manualType = permissionKindOf(manualKind)
  const manualTarget = {
    kind: manualType?.kind,
    apiVersion: manualType?.apiVersion,
    name: manualName.trim(),
    namespace: draft.groupNamespace || groupNamespace,
  }
  const identified = new Set(adjustmentResources.filter((row) => row.uid && sameTargetIdentity(row, manualTarget)).map((row) => row.uid))
  const knownUID = identified.size === 1 ? [...identified][0] : undefined
  const mismatchedUID = identified.size > 1 || Boolean(knownUID && manualUid.trim() && knownUID !== manualUid.trim())
  const addManualResource = () => {
    if (mismatchedUID || !manualType?.apiVersion) {
      void message.warning(msg('请核对对象 UID 和资源类型，自定义类型请填写 apiVersion/Kind'))
      return
    }
    const name = manualName.trim()
    if (!name) return
    updateDraft((current) => ({
      ...current,
      selectionResources: [
        ...current.selectionResources,
        {
          apiVersion: manualType.apiVersion,
          kind: manualType.kind,
          name,
          namespace: current.groupNamespace || groupNamespace || undefined,
          ...(manualUid.trim() || knownUID ? { uid: manualUid.trim() || knownUID } : {}),
        },
      ],
    }))
    setManualName('')
    setManualUid('')
  }

  const removeExplicitResource = (key: string) => {
    updateDraft((current) => ({
      ...current,
      selectionResources: current.selectionResources.filter((resource) => resourceKey(resource) !== key),
    }))
  }

  const ruleResources = adjustmentResources.filter((resource) => resource.uid)
  const selectedRuleResource = ruleResources.find((resource) => resourceKey(resource) === ruleResourceKey)
  const chooseRuleResource = (key: string) => {
    setRuleResourceKey(key)
    const resource = ruleResources.find((entry) => resourceKey(entry) === key)
    if (resource?.uid) setRuleUid(resource.uid)
  }

  const addApprovalResourceRule = () => {
    const uid = ruleUid.trim()
    if (!uid || !ruleOperation) return
    updateDraft((current) =>
      addResourceRule(current, {
        uid,
        ...(selectedRuleResource?.apiVersion ? { apiVersion: selectedRuleResource.apiVersion } : {}),
        ...(selectedRuleResource?.kind ? { kind: selectedRuleResource.kind } : {}),
        ...(selectedRuleResource?.namespace ? { namespace: selectedRuleResource.namespace } : {}),
        ...(selectedRuleResource?.name ? { name: selectedRuleResource.name } : {}),
        ...(current.groupCluster ? { cluster: current.groupCluster } : {}),
        operations: [ruleOperation],
        action: ruleAction,
      }),
    )
    setRuleUid('')
    setRuleResourceKey('')
  }

  const createMutation = useMutation({
    mutationFn: (input: Parameters<AgentApi['createAgentSession']>[0]) =>
      draftPrefill?.draftId ? api.createAgentSession(input, draftPrefill.draftId) : api.createAgentSession(input),
    onSuccess: (session) => {
      void message.success(msg('会话 {{0}} 已创建，就绪后可接入 AI', session.metadata.name))
      onCreated?.(session)
    },
    onError: (error) => setSubmitError(userFacingError(error)),
  })
  const updateMutation = useMutation({
    mutationFn: (input: Parameters<AgentApi['patchAgentSession']>[0]) => api.patchAgentSession(input),
    onSuccess: (session) => {
      void message.success(msg('会话 {{0}} 已更新。', session.metadata.name))
      onUpdated?.(session)
    },
    onError: (error) => setSubmitError(userFacingError(error)),
  })
  const busy = createMutation.isPending || updateMutation.isPending

  const close = () => {
    if (busy) return
    onClose()
  }

  const checkStep = (i: number) => {
    if (i === 0 && draft.sandboxEnabled && draft.groupUID && mode !== 'edit') {
      if (previewQuery.isError || (replicaUIDs && previewReplicas.isError)) return msg('复刻预览失败，请重试')
      if (previewQuery.isFetching || (replicaUIDs && previewReplicas.isFetching)) return msg('正在检查可复刻资源')
      if (!selection.length || !resolvedReplicas?.length) return msg('请至少选择一项可安全复刻的资源')
      if (resolvedReplicas.some((r) => r.blocked && ['Deployment', 'StatefulSet'].includes(r.source.kind)))
        return msg('存在无法安全隔离的工作负载，请缩小复刻范围')
    }
    if (migration && restricted) return msg('受限工作空间不支持重建环境凭据')
    if (i === 0 && migration && draft.level === 'Project' && initialTenant && initialTenant !== scope.tenant)
      return msg('请先将工作空间切换到原凭据所属租户，再重建项目会话')
    if (i === 2 && gateway) {
      if (gateway.scope === 'ci' && !canManageGateway) return msg('CI 会话需要管理员权限')
      if (!gatewayCatalogue.data?.items.length || gatewayCatalogue.isError) return msg('请先获取可用网关工具目录')
      if (gateway.tools.some((tool) => !gatewayCatalogue.data.items.includes(tool)))
        return msg('白名单含当前目录不支持的工具，请先移除这些工具')
    }
    if (
      i === 2 &&
      (draft.helmTargets.length !== effectiveDraft.helmTargets.length ||
        draft.environmentTargets.length !== effectiveDraft.environmentTargets.length)
    )
      return msg('所选目标已不可用，请重新选择')
    if (i === 2 && fixedEnvironmentLocked && ordinaryAgentEnv) {
      const sourceFixed = sourceSession?.spec.selection?.resources?.find((resource) => isSpecialTarget(resource, 'AgentEnvironment'))
      if (draft.selectionMode !== 'Explicit' || !sourceFixed?.uid || fixedEnvironmentTarget?.uid !== sourceFixed.uid)
        return msg('固定环境需重建会话后更换')
    }
    if (i === 2 && ordinaryAgentEnv && fixedEnvironmentTarget && gatewayApi) {
      if (agentEnvCatalogue.isError) return msg('固定环境工具目录加载失败，请重试')
      if (!agentEnvCatalogue.isSuccess) return msg('正在读取固定环境工具目录，请稍候')
    }
    if (i === 3 && !clearingReads && previewQuery.data?.truncated) return msg('结果已截断，请缩小范围')
    if (i === 3 && gateway && previewQuery.isSuccess && !gatewayPreviewMatches(gateway, previewQuery.data.agentEnvGateway))
      return msg('服务端预览未确认相同的网关范围和工具白名单，请核对版本和授权后重试')
    if (i === 3 && !gateway && previewQuery.isSuccess && !ordinaryAgentEnvPreviewMatches(previewSpec, previewQuery.data))
      return msg('服务端预览未确认相同的普通 AgentEnv 工具或固定环境，请核对后重试')
    if (i === 2 && migration?.kind === 'environment' && !draft.tools.length) return msg('原凭据中没有受支持的环境工具')
    if (i === 0 && permanent && needsGroup) return msg('请先选择资源组并确认会话有效期上限')
    if (i === 2 && !draft.sandboxEnabled) {
      const timeoutProblem = modificationDecisionTimeoutError(draft.decisionTimeout || '')
      if (timeoutProblem) return timeoutProblem
    }
    return wizardStepProblem(effectiveDraft, i, ttlLimit)
  }
  const goNext = () => {
    const problem = checkStep(step)
    if (problem) {
      setSubmitError(problem)
      return
    }
    setSubmitError('')
    setStep((current) => (draft.sandboxEnabled && current === 0 ? 2 : Math.min(3, current + 1)))
  }

  const goBack = () => {
    setSubmitError('')
    setStep((current) => (draft.sandboxEnabled && current === 2 ? 0 : Math.max(0, current - 1)))
  }

  const submit = () => {
    if (busy) return
    for (let index = 0; index < 3; index += 1) {
      if (draft.sandboxEnabled && index === 1) continue
      const problem = checkStep(index)
      if (problem) {
        setStep(index)
        setSubmitError(problem)
        return
      }
    }
    if (step === 3 && !clearingReads && (!previewQuery.data || previewQuery.isFetching || previewQuery.isError)) {
      setSubmitError(msg('请等待生效权限预览完成后再提交'))
      return
    }
    setSubmitError('')
    const spec = {
      ...previewSpec,
      ...((mode === 'edit' || mode === 'rebuild') && sourceSession?.spec.ttl && !previewSpec.ttl ? { ttl: null } : {}),
      ...(draft.level === 'ResourceGroup' &&
      (mode === 'edit' || mode === 'rebuild') &&
      sourceSession?.spec.environmentCapabilities?.length &&
      !draft.environmentCapabilities.length
        ? { environmentCapabilities: [] }
        : {}),
    }
    if (mode === 'edit' && sourceSession) {
      const namespace = sourceSession.metadata.namespace || draft.groupNamespace || ''
      if (!namespace) {
        setSubmitError(msg('缺少会话命名空间，无法保存修改'))
        return
      }
      // A patch is a merge patch, so a cleared value must be an explicit null
      // while an unchanged empty value stays omitted. The policy and the
      // decision window clear independently.
      const cleared: Parameters<AgentApi['patchAgentSession']>[0]['spec'] = { ...spec }
      if (sourceSession.spec.approval?.defaultAction && !draft.approvalDefault) {
        cleared.approval = { ...cleared.approval, defaultAction: null }
      }
      if (sourceSession.spec.approval?.decisionTimeout && !draft.decisionTimeout?.trim()) {
        cleared.approval = { ...cleared.approval, decisionTimeout: null }
      }
      if (
        (sourceSession.spec.approval?.kindRules?.length || sourceSession.spec.approval?.resourceRules?.length) &&
        !draft.kindRules.length &&
        !draft.resourceRules.length
      ) {
        cleared.approval = { ...cleared.approval, kindRules: [], resourceRules: [] }
      }
      updateMutation.mutate({
        namespace,
        name: sourceSession.metadata.name,
        ...(previewCluster ? { cluster: previewCluster } : {}),
        spec: cleared,
      })
      return
    }
    const namespace = draft.level === 'ResourceGroup' ? draft.groupNamespace || groupNamespace : undefined
    createMutation.mutate({
      ...(draft.sandboxEnabled ? { replicaUIDs: resolvedReplicas?.filter((r) => !r.blocked).map((r) => r.source.uid) } : {}),
      name: draft.name.trim(),
      ...(namespace ? { namespace } : {}),
      ...(previewCluster ? { cluster: previewCluster } : {}),
      spec: mode === 'rebuild' && sourceSession?.spec.approval && !spec.approval ? { ...spec, approval: null } : spec,
      ...(mode === 'rebuild' ? { recreate: true } : {}),
    })
  }

  const title =
    mode === 'edit'
      ? msg('编辑会话 · {{0}}', sourceSession?.metadata.name || draft.name || draft.groupName)
      : mode === 'rebuild'
        ? msg('重建会话 · {{0}}', sourceSession?.metadata.name || draft.name)
        : mode === 'clone'
          ? msg('克隆会话 · {{0}}', sourceSession?.metadata.name || draft.name)
          : msg('新建会话')
  const submitText =
    mode === 'edit' ? msg('保存修改') : mode === 'rebuild' ? msg('重建会话') : mode === 'clone' ? msg('克隆会话') : msg('创建会话')
  const stepProblem = checkStep(step)
  const previewReady = clearingReads || (Boolean(previewQuery.data) && !previewQuery.isFetching && !previewQuery.isError)
  const nameLocked = mode === 'rebuild' || mode === 'edit'
  // A restricted workspace only creates resource-group read-only sessions, and a
  // group-scoped page pins the target group; both stay locked in the wizard.
  const groupSelectDisabled = mode === 'edit' || Boolean(group) || restricted
  const targetQuickConfig = selectedQuickConfig?.target
  const selectionLocked = targetQuickConfig === 'environment' || targetQuickConfig === 'helm'

  return (
    <Modal
      open
      title={title}
      onCancel={close}
      width={step === 2 ? 1072 : 960}
      destroyOnHidden
      data-test="session-wizard"
      mask={{ closable: !busy }}
      closable={!busy}
      keyboard={!busy}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button disabled={busy} onClick={close}>
            {msg('取消')}
          </Button>
          <Space wrap>
            {step > 0 ? (
              <Button disabled={busy} onClick={goBack} data-test="wizard-back">
                {msg('上一步')}
              </Button>
            ) : null}
            {step < 3 ? (
              <Button type="primary" disabled={Boolean(stepProblem)} onClick={goNext} data-test="wizard-next">
                {msg('下一步')}
              </Button>
            ) : (
              <Button
                type="primary"
                loading={busy}
                disabled={!previewReady || Boolean(stepProblem)}
                onClick={submit}
                data-test="wizard-submit"
              >
                {submitText}
              </Button>
            )}
          </Space>
        </div>
      }
    >
      <div className="grid gap-4">
        <Steps
          size="small"
          current={draft.sandboxEnabled && step > 0 ? step - 1 : step}
          items={
            draft.sandboxEnabled
              ? [{ title: msg('选择使用范围') }, { title: msg('选择沙箱外可读资源') }, { title: msg('确认生效权限') }]
              : [
                  { title: msg('选择使用范围') },
                  { title: msg('选择使用场景') },
                  { title: msg('配置权限与审批') },
                  { title: msg('确认生效权限') },
                ]
          }
          data-test="wizard-steps"
        />
        {migration && (
          <Alert
            type="info"
            showIcon
            title={msg('重建为会话会保留原凭据。请核对授权范围，连接新会话并验证后再吊销原凭据。')}
            description={
              migration.kind === 'environment'
                ? msg('固定使用原环境及以下工具：') + migration.tools.join(msg('、'))
                : msg('网关工具限定在原凭据范围内，按当前集群和所选租户或项目授权。')
            }
          />
        )}
        {restricted ? (
          <Alert
            type="info"
            showIcon
            title={msg('受限工作空间仅支持资源组级只读会话')}
            description={msg(
              '租户级、项目级、日常运维、沙箱、环境开发与 Helm 管理在此工作空间不可用；只读范围仍由资源组与组默认授权约束。',
            )}
          />
        ) : null}
        {step === 0 ? (
          <div className="grid gap-3" data-test="wizard-step-scope">
            <div>
              <Typography.Text strong>{msg('会话名称')}</Typography.Text>
              <Input
                className="mt-1"
                value={draft.name}
                disabled={nameLocked}
                placeholder={msg('如 web-daily-ops')}
                data-test="wizard-name"
                onChange={(event) => updateDraft((current) => ({ ...current, name: event.target.value }))}
              />
            </div>
            <div>
              <Typography.Text strong>{msg('会话级别')}</Typography.Text>
              <div className="mt-1">
                <Segmented
                  block
                  value={draft.level}
                  disabled={mode === 'edit' || restricted || Boolean(migration)}
                  options={levelOptions.map((level) => ({ value: level.value, label: level.label }))}
                  onChange={(value) => chooseLevel(String(value))}
                  data-test="wizard-level"
                />
              </div>
              <div className="mt-1 text-xs text-ink-weak">{SESSION_SCOPE_LEVELS.find((level) => level.value === draft.level)?.hint}</div>
            </div>
            {draft.level === 'Tenant' && (
              <div>
                <Typography.Text strong>{msg('所属租户')}</Typography.Text>
                <Select
                  className="mt-1 w-full"
                  aria-label={msg('所属租户')}
                  value={draft.tenant || undefined}
                  disabled={mode === 'edit' || Boolean(migration && initialTenant)}
                  placeholder={msg('选择租户')}
                  options={(scope.tenants || []).map((tenant) => ({
                    value: tenant.name,
                    label: tenant.name,
                  }))}
                  onChange={(value) => chooseTenant(String(value || ''))}
                  data-test="wizard-tenant"
                />
              </div>
            )}
            {draft.level === 'Project' && (
              <div>
                <Typography.Text strong>{msg('所属项目')}</Typography.Text>
                <Select
                  className="mt-1 w-full"
                  aria-label={msg('所属项目')}
                  value={draft.project || undefined}
                  disabled={mode === 'edit' || Boolean(migration && initialProject)}
                  placeholder={msg('选择项目')}
                  options={(scope.projects || []).map((project) => ({
                    value: project.name,
                    label: project.name,
                  }))}
                  onChange={(value) => chooseProject(String(value || ''))}
                  data-test="wizard-project"
                />
              </div>
            )}
            {draft.level === 'ResourceGroup' ? (
              <div>
                {!group && !restricted && (
                  <Select
                    className="mb-2 w-full"
                    aria-label={msg('会话目标空间')}
                    placeholder={msg('选择资源组所在空间')}
                    disabled={mode === 'edit'}
                    value={groupNamespace || undefined}
                    options={scope.namespaces.map((n) => ({ value: n }))}
                    onChange={(ns) =>
                      updateDraft((c) => ({
                        ...c,
                        groupNamespace: ns,
                        groupName: '',
                        groupUID: '',
                        selectionResources: [],
                        resourceRules: [],
                        environmentTargets: [],
                        helmTargets: [],
                      }))
                    }
                  />
                )}
                <Typography.Text strong>{msg('资源组')}</Typography.Text>
                <Select
                  className="mt-1 w-full"
                  aria-label={msg('资源组')}
                  value={draft.groupName ? `${draft.groupNamespace}/${draft.groupName}` : undefined}
                  disabled={groupSelectDisabled}
                  loading={groupsQuery.isFetching}
                  placeholder={groupNamespace ? msg('选择资源组') : msg('请先在页面顶部选择空间')}
                  options={groupChoices.map((choice) => ({ value: choice.value, label: choice.label }))}
                  onChange={(value) => chooseGroup(String(value || ''))}
                  data-test="wizard-group"
                />
                {!restricted && !migration && (
                  <div className="mt-2">
                    <Checkbox
                      data-test="wizard-sandbox-enabled"
                      disabled={mode === 'edit'}
                      checked={draft.sandboxEnabled}
                      onChange={(e) =>
                        updateDraft((current) => ({
                          ...applyQuickConfig(current, e.target.checked ? 'sandbox' : 'inspect'),
                          selectionResources: [],
                          environmentTargets: [],
                          helmTargets: [],
                          decisionTimeout: '',
                          permissions: undefined,
                          ttl: e.target.checked && current.ttl === '0s' ? '' : current.ttl,
                        }))
                      }
                    >
                      {msg('启用沙箱')}
                    </Checkbox>
                  </div>
                )}
                {draft.sandboxEnabled && draft.groupUID && mode !== 'edit' && (
                  <details className="mt-2 rounded-md border border-line-soft p-3">
                    <summary className="cursor-pointer">
                      {previewQuery.isError || previewReplicas.isError
                        ? msg('复刻预览失败')
                        : previewQuery.isFetching || previewReplicas.isFetching
                          ? msg('正在预览复刻清单')
                          : msg('预计自动复刻 {{0}} 项资源 · 查看复刻清单', resolvedReplicas?.filter((r) => !r.blocked).length ?? 0)}
                    </summary>
                    <p>{msg('默认复刻可安全隔离的业务资源，自动包含必要依赖。沙箱内业务操作无需审批，随会话回收。')}</p>
                    {previewQuery.isError || previewReplicas.isError ? (
                      <Button onClick={() => void (replicaUIDs ? previewReplicas : previewQuery).refetch()}>{msg('重试')}</Button>
                    ) : null}
                    <Table
                      size="small"
                      pagination={false}
                      rowKey={(r) => r.source.uid}
                      dataSource={replicas}
                      rowSelection={{
                        selectedRowKeys: selection,
                        onChange: (keys) => setReplicaUIDs(keys.map(String)),
                        getCheckboxProps: (r) => ({ disabled: !!r.blocked }),
                      }}
                      columns={[
                        { title: msg('资源'), render: (_, r) => r.source.kind + '/' + r.source.name },
                        { title: msg('复刻处理'), render: (_, r) => replicaDescription(r) },
                      ]}
                    />
                  </details>
                )}
                {groupsQuery.isError ? (
                  <Alert
                    className="mt-2"
                    type="warning"
                    showIcon
                    title={msg('资源组列表加载失败')}
                    description={userFacingError(groupsQuery.error)}
                  />
                ) : null}
              </div>
            ) : null}
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Typography.Text strong>{msg('有效期')}</Typography.Text>
                <Select
                  className="mt-1 w-full"
                  aria-label={msg('有效期')}
                  value={unavailable ? undefined : draft.ttl}
                  placeholder={msg('请重新选择有效期')}
                  options={ttlOptions}
                  onChange={(value) => updateDraft((current) => ({ ...current, ttl: String(value || '') }))}
                  data-test="wizard-ttl"
                />
                <div>
                  {permanent && !unavailable
                    ? msg('永久会话可随时撤销。延长已有会话后，请重新签发令牌并更新客户端。')
                    : ttlLimit
                      ? msg('资源组上限') + ' ' + ttlLimit + msg('，最长 24 小时。')
                      : msg('限时会话最长 24 小时。')}
                </div>
              </div>
              <div>
                <Typography.Text strong>{msg('AI 客户端（可选）')}</Typography.Text>
                <Input
                  className="mt-1"
                  value={draft.client}
                  placeholder={msg('例如 Claude Code；留空使用默认客户端')}
                  data-test="wizard-client"
                  onChange={(event) => updateDraft((current) => ({ ...current, client: event.target.value }))}
                />
              </div>
            </div>
          </div>
        ) : null}
        {step === 1 ? (
          <div className="grid gap-3" data-test="wizard-step-scenario">
            <Typography.Text type="secondary">
              {msg('快捷配置只负责填入资源范围、工具能力与初始审批规则；提交前仍可在下一步调整，最终生效权限以第四步的服务端预览为准。')}
            </Typography.Text>
            <div className="grid gap-2 sm:grid-cols-2" data-test="wizard-quick-configs">
              {quickConfigsForLevel(draft.level)
                .filter(
                  (config) =>
                    (migration
                      ? migration.kind === config.id
                      : ['inspect', 'troubleshoot', 'operate', 'custom', 'gateway'].includes(config.id) ||
                        (mode !== 'create' && draft.quickConfig === config.id)) &&
                    (config.id !== 'gateway' || (gatewayApi && (mode !== 'edit' || Boolean(sourceSession?.spec.agentEnvGateway)))) &&
                    (!(mode === 'edit' && sourceSession?.spec.agentEnvGateway) || config.id === 'gateway'),
                )
                .map((config) => {
                  const selected =
                    draft.quickConfig === config.id ||
                    (config.id === 'custom' &&
                      mode === 'create' &&
                      !migration &&
                      !['inspect', 'troubleshoot', 'operate', 'custom'].includes(draft.quickConfig))
                  return (
                    <button
                      key={config.id}
                      type="button"
                      className={`rounded-md border p-3 text-left transition ${
                        selected ? 'border-primary bg-primary/5' : 'border-line-soft hover:border-primary'
                      }`}
                      data-test={`wizard-quick-${config.id}`}
                      aria-pressed={selected}
                      onClick={() => {
                        if (selected) return
                        const change = () => updateDraft((c) => applyQuickConfig(c, config.id))
                        if (
                          draft.selectionMode !== 'All' ||
                          draft.resourceRules.length ||
                          draft.environmentTargets.length ||
                          draft.helmTargets.length ||
                          draft.quickConfig === 'custom' ||
                          gateway?.tools.length
                        ) {
                          Modal.confirm({
                            title: msg('切换快捷配置？'),
                            content:
                              msg('将替换工具清单、审批规则和目标选择，包括') +
                              ' ' +
                              draft.resourceRules.length +
                              (' ' + msg('项对象例外。')),
                            okText: msg('切换'),
                            cancelText: msg('保留'),
                            onOk: change,
                          })
                        } else change()
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <Typography.Text strong>{config.label}</Typography.Text>
                        {selected ? <Tag color="processing">{msg('已选择')}</Tag> : null}
                      </div>
                      <div className="mt-1 text-xs text-ink-weak">{config.description}</div>
                      {config.id !== 'gateway' && !migration && (
                        <details onClick={(event) => event.stopPropagation()}>
                          <summary>
                            {msg('工具清单（')}
                            {config.tools.length}
                            {msg('）')}
                          </summary>
                          <span className="break-all">{config.tools.join(msg('、'))}</span>
                        </details>
                      )}
                    </button>
                  )
                })}
            </div>
            {selectedQuickConfig?.target === 'environment' ? (
              <div className="rounded-md border border-line-soft p-3" data-test="wizard-environment-targets">
                <Typography.Text strong>{msg('选择环境')}</Typography.Text>
                <div className="mt-1 text-xs text-ink-weak">
                  {msg('会话资源范围将限定为所选环境；普通 Kubernetes 工具、Helm 与沙箱能力默认关闭，环境工具在下一步逐项配置。')}
                </div>
                {environmentChoices.length === 0 ? (
                  <Alert
                    className="mt-2"
                    type="info"
                    showIcon
                    title={membersQuery.isLoading ? msg('正在读取资源组成员') : msg('该资源组没有可选的智能体环境')}
                    description={
                      membersQuery.isLoading
                        ? undefined
                        : msg('请先在资源组中添加 AgentEnvironment 成员；也可以返回上一步选择其他快捷配置。')
                    }
                  />
                ) : (
                  <Select
                    className="mt-2 w-full"
                    mode="multiple"
                    allowClear
                    aria-label={msg('选择环境')}
                    disabled={Boolean(migration)}
                    placeholder={msg('选择要开放给会话的环境')}
                    value={selectedEnvironmentNames}
                    options={environmentChoices.map((choice) => ({ value: choice.value, label: choice.label }))}
                    onChange={(values) => chooseEnvironmentTargets(values as string[])}
                    data-test="wizard-environment-select"
                  />
                )}
                {selectedEnvironmentNames.length > 0 ? (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {selectedEnvironmentNames.map((name) => (
                      <Tag key={name}>{name}</Tag>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
            {selectedQuickConfig?.target === 'helm' ? (
              <div className="rounded-md border border-line-soft p-3" data-test="wizard-helm-targets">
                <Typography.Text strong>{msg('选择 Helm Release')}</Typography.Text>
                {draft.groupName && helmChoices.length === 0 ? (
                  <Button
                    type="link"
                    target="_blank"
                    rel="noopener"
                    href={
                      '/control/agent/resource-groups/' +
                      encodeURIComponent(groupNamespace) +
                      '/' +
                      encodeURIComponent(draft.groupName) +
                      '?' +
                      new URLSearchParams({ cluster: groupCluster, namespace: groupNamespace, focus: 'helm' })
                    }
                    onClick={() => setWaitingHelm(true)}
                  >
                    {msg('另开页面关联，返回后刷新并保留草稿')}
                  </Button>
                ) : null}
                <div className="mt-1 text-xs text-ink-weak">
                  {msg('查询、状态、版本、脱敏 Values 与渲染默认允许；升级、回滚与卸载按变更单审批；安装默认不可用。')}
                </div>
                {helmChoices.length === 0 ? (
                  <Alert
                    className="mt-2"
                    type="info"
                    showIcon
                    title={
                      membersQuery.isLoading || groupsQuery.isLoading
                        ? msg('正在读取资源组关联的 Helm Release')
                        : msg('该资源组没有关联的 Helm Release')
                    }
                    description={
                      membersQuery.isLoading || groupsQuery.isLoading
                        ? undefined
                        : msg('请先在资源组详情中关联 Helm Release；也可以返回上一步选择其他快捷配置。')
                    }
                  />
                ) : (
                  <Select
                    className="mt-2 w-full"
                    mode="multiple"
                    allowClear
                    aria-label={msg('选择 Helm Release')}
                    placeholder={msg('选择要开放给会话的 Helm Release')}
                    value={selectedHelmNames}
                    options={helmChoices.map((choice) => ({ value: choice.value, label: choice.label }))}
                    onChange={(values) => chooseHelmTargets(values as string[])}
                    data-test="wizard-helm-select"
                  />
                )}
              </div>
            ) : null}
            {membersQuery.isError ? (
              <Alert
                className="mt-1"
                type="warning"
                showIcon
                title={msg('资源组成员加载失败')}
                description={msg('{{0}}；环境与资源选择可能不完整。', userFacingError(membersQuery.error))}
              />
            ) : null}
          </div>
        ) : null}
        {step === 2 && gateway && (
          <SessionGateway
            gateway={gateway}
            catalogue={gatewayCatalogue.data?.items || []}
            loading={gatewayCatalogue.isFetching}
            error={gatewayCatalogue.error ? userFacingError(gatewayCatalogue.error) : undefined}
            onRetry={() => void gatewayCatalogue.refetch()}
            canManage={canManageGateway}
            locked={mode === 'edit'}
            migration={migration?.kind === 'gateway' ? migration.gateway : undefined}
            onChange={(agentEnvGateway) => updateDraft((current) => ({ ...current, agentEnvGateway }))}
          />
        )}
        {step === 2 && draft.sandboxEnabled ? (
          <div className="grid gap-3" data-test="wizard-step-config">
            <Alert
              type="info"
              title={msg('沙箱外可读资源（可选）')}
              description={msg('只允许读取勾选的外部资源，禁止外部写入。留空时仅可访问沙箱副本。')}
            />
            <Select
              mode="multiple"
              showSearch={{ optionFilterProp: 'label' }}
              allowClear
              loading={membersQuery.isFetching}
              aria-label={msg('沙箱外可读资源')}
              placeholder={msg('搜索资源名称或类型')}
              options={memberOptions}
              value={draft.selectionResources.map(resourceKey)}
              onChange={(keys) => chooseExplicitResources(keys)}
              data-test="wizard-resource-select"
            />
            <Space>
              {draft.selectionResources.length ? msg('已选 {{0}} 项', draft.selectionResources.length) : msg('未授权外部读取')}
              <Button type="link" onClick={() => chooseExplicitResources([])}>
                {msg('清空')}
              </Button>
            </Space>
            {membersQuery.isError && <Alert type="error" title={userFacingError(membersQuery.error)} />}
          </div>
        ) : step === 2 ? (
          <div className="grid gap-4" data-test="wizard-step-config">
            {ordinaryAgentEnv ? (
              <div className="rounded-md border border-line-soft p-3" data-test="wizard-agentenv">
                <Typography.Text strong>{msg('AgentEnv 工具权限')}</Typography.Text>
                <div className="mt-1 text-xs text-ink-weak">{msg('仅可操作本人在当前范围内有权访问的资源。')}</div>
                <div className="mt-3">
                  <Typography.Text strong>{msg('固定环境')}</Typography.Text>
                  <Select
                    className="mt-1 w-full"
                    allowClear
                    aria-label={msg('固定环境')}
                    loading={environmentDirectory.isFetching}
                    disabled={fixedEnvironmentLocked}
                    value={fixedEnvironmentTarget?.name || undefined}
                    placeholder={msg('不固定；调用时按 env_id 选择')}
                    options={personalEnvironments.map((environment) => ({
                      value: environment.id,
                      label: `${environment.name || environment.id} · ${environment.id}`,
                    }))}
                    onChange={(value) => void chooseFixedEnvironment(value as string | undefined)}
                    data-test="wizard-fixed-environment"
                  />
                  {environmentDirectory.isError ? (
                    <Alert
                      className="mt-2"
                      type="error"
                      showIcon
                      title={msg('环境目录加载失败')}
                      description={userFacingError(environmentDirectory.error)}
                    />
                  ) : null}
                  <div className="mt-1 text-xs text-ink-weak">
                    {fixedEnvironmentLocked
                      ? msg('固定环境在编辑时保持不变；如需更换或清除，请重建会话。')
                      : msg('选定环境后，会话只能操作该环境。留空时可在调用时指定环境。')}
                  </div>
                </div>
                <div className="mt-3">
                  <Typography.Text strong>{msg(agentEnvScope === 'env' ? '固定环境权限' : '本人资源权限')}</Typography.Text>
                  {agentEnvCatalogue.isLoading ? (
                    <div className="mt-1 text-xs text-ink-weak">{msg('正在读取工具目录')}</div>
                  ) : agentEnvCatalogue.isError ? (
                    <Alert
                      className="mt-2"
                      type="error"
                      showIcon
                      title={msg('AgentEnv 工具目录加载失败')}
                      description={userFacingError(agentEnvCatalogue.error)}
                      action={
                        <Button size="small" onClick={() => void agentEnvCatalogue.refetch()}>
                          {msg('重试')}
                        </Button>
                      }
                    />
                  ) : (
                    <div className="mt-2 grid gap-2">
                      {groupAgentEnvTools((agentEnvCatalogue.data?.items || []).filter(isAgentEnvNativeTool)).map((group) => (
                        <div key={group.key} data-test={`agentenv-resource-${group.key}`}>
                          <Typography.Text strong>{group.resource}</Typography.Text>
                          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
                            {group.tools.map((tool) => (
                              <span key={tool.name} data-test={`agentenv-tool-${tool.name}`} title={tool.name}>
                                <Checkbox
                                  checked={draft.tools.includes(tool.name as AgentTool)}
                                  disabled={Boolean(restricted)}
                                  onChange={(event) => updateAgentEnvTools(tool.name, event.target.checked)}
                                >
                                  {tool.operation}
                                </Checkbox>
                              </span>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ) : null}
            {!gateway ? (
              <div>
                {draft.selectionMode === 'Dynamic' && (
                  <Alert type="info" message={msg('沿用动态匹配条件')} description={JSON.stringify(draft.dynamicSelection)} />
                )}
                <Select
                  mode="multiple"
                  aria-label={msg('会话工具清单')}
                  className="w-full"
                  maxTagCount={2}
                  value={draft.tools.filter((t) => !ordinaryAgentEnv || !isAgentEnvNativeTool(t))}
                  options={Object.entries(AGENT_TOOL_CAPABILITY)
                    .filter(
                      ([name]) =>
                        draft.level !== 'ResourceGroup' ||
                        !/^(app_|project_|pipeline_run_|env_(create|get|list)$|middleware_(attach|catalog_list|create|detach|list)$)/.test(
                          name,
                        ),
                    )
                    .filter(([, cap]) => !ordinaryAgentEnv || cap !== 'environment')
                    .filter(([, cap]) => !cap || draft.capabilities.some((c) => c === cap))
                    .map(([value]) => ({ value }))}
                  onChange={(tools) =>
                    updateDraft((c) => ({ ...c, tools: ordinaryAgentEnv ? [...tools, ...c.tools.filter(isAgentEnvNativeTool)] : tools }))
                  }
                />
              </div>
            ) : null}
            {!draft.sandboxEnabled && (
              <SessionPolicyDetails api={api} viewer={currentUser} tenant={draft.tenant} project={draft.project} roles={gatewayRoles}>
                <div className="grid flex-1 gap-3 sm:grid-cols-2">
                  <div>
                    <Typography.Text strong>{msg('默认审批方式')}</Typography.Text>
                    <Select
                      className="mt-1 w-full"
                      allowClear
                      aria-label={msg('默认审批方式')}
                      value={draft.approvalDefault}
                      placeholder={msg('继承管理员默认')}
                      options={SESSION_APPROVAL_ACTION_OPTIONS.map((option) => ({
                        value: option.value,
                        label: `${option.label}：${option.hint}`,
                      }))}
                      onChange={(value) =>
                        updateDraft((current) => setApprovalDefault(current, value as AgentSessionApprovalAction | undefined))
                      }
                      data-test="wizard-approval-default"
                    />
                    <div className="mt-1 text-xs text-ink-weak">{msg('未单独设置的操作使用此方式，留空继承管理员策略。')}</div>
                  </div>
                  <div>
                    <Typography.Text strong>{msg('决策时限（可选）')}</Typography.Text>
                    <Input
                      className="mt-1"
                      allowClear
                      aria-label={msg('决策时限')}
                      placeholder={msg('留空继承管理员时限')}
                      value={draft.decisionTimeout || ''}
                      onChange={(event) => updateDraft((current) => ({ ...current, decisionTimeout: event.target.value }))}
                      data-test="wizard-decision-timeout"
                    />
                    <div className="mt-1 text-xs text-ink-weak">{msg('可填 1 分钟至 24 小时，例如 30m、1h。')}</div>
                  </div>
                </div>
              </SessionPolicyDetails>
            )}
            <div className="min-w-0">
              {!draft.sandboxEnabled && (
                <>
                  <div className="flex flex-wrap gap-2">
                    {draft.approvalDefault || draft.kindRules.length || draft.resourceRules.length ? (
                      <div className="flex flex-wrap gap-2" data-test="wizard-approval-clear">
                        <Button
                          size="small"
                          data-test="wizard-approval-clear-policy"
                          onClick={() =>
                            updateDraft((current) => ({
                              ...current,
                              approvalDefault: undefined,
                              kindRules: [],
                              resourceRules: [],
                            }))
                          }
                        >
                          {msg('清除会话策略，恢复继承')}
                        </Button>
                      </div>
                    ) : null}
                    {draft.decisionTimeout ? (
                      <div>
                        <Button
                          size="small"
                          data-test="wizard-approval-clear-timeout"
                          onClick={() => updateDraft((current) => ({ ...current, decisionTimeout: '' }))}
                        >
                          {msg('仅清除决策时限')}
                        </Button>
                      </div>
                    ) : null}
                  </div>
                  {visibleRows.some((row) => row.group === 'app.kubecube.io' && row.kind === 'AgentEnvironment') && activeKind && (
                    <p className="my-2 text-xs text-ink-weak">
                      {msg('浏览器操作共用浏览器审批，文件列表和读取共用文件读取审批。Shell 单独审批，启动和停止进程使用修改审批。')}
                    </p>
                  )}
                  <div className="session-permissions">
                    <SessionKindNav kinds={kinds} active={activeKind} onSelect={setSelectedKind} />
                    <div className="session-operations">
                      <div data-test="wizard-approval-batch">
                        <strong className="mr-auto break-all">{activeKind || msg('全部资源')}</strong>
                        <Typography.Text type="secondary">
                          {msg('已选')} {selectedApprovalRows.length} {msg('行')} · {msg('跨')} {selectedApprovalKindCount} {msg('种类型')}
                        </Typography.Text>
                        <Select
                          size="small"
                          allowClear
                          className="!w-40"
                          aria-label={msg('审批方式')}
                          placeholder={msg('审批方式')}
                          value={batchApprovalActionUsable ? batchApprovalAction : undefined}
                          disabled={!selectedApprovalRows.length || !batchApprovalActions.length}
                          options={batchApprovalActions.map((action) => ({
                            value: action,
                            label: SESSION_APPROVAL_ACTION_LABELS[action],
                          }))}
                          onChange={(value) => setBatchApprovalAction(value as AgentSessionApprovalAction | undefined)}
                          data-test="wizard-approval-batch-action"
                        />
                        <Button
                          size="small"
                          type="primary"
                          disabled={!batchApprovalActionUsable}
                          onClick={applyBatchApprovalAction}
                          data-test="wizard-approval-batch-apply"
                        >
                          {msg('应用')}
                        </Button>
                      </div>
                      <Table<PermissionMatrixRow>
                        className="mt-2"
                        rowKey={permissionRowKeyOf}
                        dataSource={visibleRows}
                        scroll={{ x: 600, y: 340 }}
                        pagination={false}
                        size="small"
                        rowSelection={{
                          preserveSelectedRowKeys: true,
                          selectedRowKeys: approvalSelection,
                          getCheckboxProps: (row) => ({ disabled: !permissionAllowed(row) || !row.actions.length }),
                          onChange: (keys) => setApprovalSelection(keys.map(String)),
                        }}
                        locale={{ emptyText: msg('当前能力没有可配置的资源类型') }}
                        columns={[
                          {
                            title: msg('操作'),
                            key: 'op',
                            render: (_, row) => (
                              <div className="break-all">
                                {!activeKind && <b>{kindLabel(row)} · </b>}
                                {row.label} <small className="text-ink-weak">{row.operation}</small>
                              </div>
                            ),
                          },
                          {
                            title: msg('会话权限'),
                            width: 100,
                            key: 'allowed',
                            render: (_, row) => (
                              <>
                                <Switch
                                  size="small"
                                  checked={permissionAllowed(row)}
                                  disabled={
                                    !draft.permissions?.operations &&
                                    (previewQuery.isError ||
                                      previewQuery.isFetching ||
                                      !previewQuery.data ||
                                      previewQuery.data.truncated ||
                                      (draft.level === 'ResourceGroup' &&
                                        (!permissionOptionsQuery.isSuccess ||
                                          membersQuery.isFetching ||
                                          permissionOptionsQuery.isFetching)))
                                  }
                                  aria-label={msg('允许 {{0}} {{1}}', row.kind, row.label)}
                                  onChange={(checked) => setPermissionAllowed(row, checked)}
                                  data-test={`wizard-permission-${row.kind}-${row.operation}`}
                                />
                                {allowedPermissionKeys === null && !permissionAllowed(row) && (
                                  <div className="text-xs text-ink-weak">{msg('沿用已有授权')}</div>
                                )}
                              </>
                            ),
                          },
                          {
                            title: msg('会话设置'),
                            width: 185,
                            key: 'action',
                            render: (_, row) => {
                              const operation = approvalOperationForPermission(row)
                              return (
                                <span data-test={`wizard-approval-${row.kind}-${row.operation}`}>
                                  {operation &&
                                  permissionAllowed(row) &&
                                  draft.resourceRules.some((rule) => rule.kind === row.kind && rule.operations?.includes(operation)) ? (
                                    <Button
                                      size="small"
                                      onClick={() => {
                                        setAdvancedOpen(true)
                                        requestAnimationFrame(() =>
                                          document.querySelector('[data-test="wizard-resource-rules"]')?.scrollIntoView?.(),
                                        )
                                      }}
                                    >
                                      {msg('核对 UID 例外')}
                                    </Button>
                                  ) : null}
                                  {permissionAllowed(row) && operation ? (
                                    <Select
                                      size="small"
                                      className="!min-w-40"
                                      allowClear
                                      aria-label={msg('{{0}} {{1}} 审批方式', row.kind, row.label)}
                                      placeholder={msg('继承')}
                                      value={row.action}
                                      options={row.actions.map((action) => ({
                                        value: action,
                                        label: SESSION_APPROVAL_ACTION_LABELS[action],
                                      }))}
                                      onChange={(value) =>
                                        updateDraft((current) =>
                                          setKindRuleAction(
                                            current,
                                            row.ruleKind,
                                            operation,
                                            value as AgentSessionApprovalAction | undefined,
                                          ),
                                        )
                                      }
                                    />
                                  ) : (
                                    <span className="text-ink-weak">{msg('—')}</span>
                                  )}
                                </span>
                              )
                            },
                          },
                          {
                            title: msg('生效结果'),
                            width: 165,
                            render: (_, row) => {
                              return renderPermissionResult(row)
                            },
                          },
                        ]}
                      />
                    </div>
                  </div>
                </>
              )}
              {draft.level === 'ResourceGroup' && draft.capabilities.includes('environment') ? (
                <div className="mt-3 rounded-md border border-line-soft p-3" data-test="wizard-environment-capabilities">
                  <Typography.Text strong>{msg('环境能力')}</Typography.Text>
                  <div className="mt-1 text-xs text-ink-weak">
                    {msg('全部取消时继承资源组允许的环境能力。Shell 可执行任意命令，包括修改文件和管理进程。')}
                  </div>
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    {ENVIRONMENT_CAPABILITY_OPTIONS.map((option) => (
                      <span key={option.value} data-test={`wizard-env-cap-${option.value}`}>
                        <Checkbox
                          checked={draft.environmentCapabilities.includes(option.value)}
                          disabled={Boolean(restricted || migration)}
                          onChange={(event) =>
                            updateDraft((current) => setEnvironmentCapability(current, option.value, event.target.checked))
                          }
                        >
                          <span className="text-sm">{option.label}</span>
                          <span className="ml-1 text-xs text-ink-weak">{option.hint}</span>
                        </Checkbox>
                      </span>
                    ))}
                  </div>
                </div>
              ) : null}
              <Button
                block
                className="!h-auto !justify-start !py-3"
                aria-expanded={advancedOpen}
                icon={advancedOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                onClick={() => setAdvancedOpen((value) => !value)}
                data-test="wizard-advanced-toggle"
              >
                {msg('高级选项')} <span className="text-xs text-ink-weak">{msg('额外添加资源、额外限制资源')}</span>
              </Button>
              {!gateway && (draft.selectionMode !== 'All' || selectionLocked) && (
                <details className="mt-2 rounded-md border border-line-soft p-3">
                  <summary className="cursor-pointer font-medium">{SESSION_SELECTION_MODE_LABELS[draft.selectionMode]}</summary>
                  <div className="mt-1">
                    <Checkbox
                      checked={draft.selectionMode === 'Explicit'}
                      disabled={selectionLocked || fixedEnvironmentLocked || draft.selectionMode === 'Dynamic'}
                      onChange={(event) => {
                        const selectionMode = event.target.checked ? 'Explicit' : 'All'
                        updateDraft((current) => {
                          return {
                            ...current,
                            selectionMode,
                            ...(selectionMode === 'All' ? { selectionResources: [], environmentTargets: [], helmTargets: [] } : {}),
                          }
                        })
                      }}
                      data-test="wizard-selection-mode"
                    >
                      {draft.selectionMode === 'Dynamic' ? msg('动态匹配（保留）') : SESSION_SELECTION_MODE_LABELS.Explicit}
                    </Checkbox>
                  </div>
                  <div className="mt-1 text-xs text-ink-weak">
                    {selectionLocked
                      ? msg('当前快捷配置已限定目标资源；资源范围仅包含所选目标。')
                      : msg('仅指定资源时，未选中的资源不可访问。取消勾选会清空已选资源。')}
                  </div>
                  {draft.selectionMode === 'Explicit' ? (
                    <div className="mt-2 grid gap-2" data-test="wizard-explicit-selection">
                      {targetQuickConfig === 'environment' ? (
                        <div className="flex flex-wrap gap-1">
                          {draft.environmentTargets.length ? (
                            draft.environmentTargets.map((resource) => <Tag key={resourceKey(resource)}>{resourceLabel(resource)}</Tag>)
                          ) : (
                            <Typography.Text type="warning">{msg('尚未选择环境')}</Typography.Text>
                          )}
                        </div>
                      ) : targetQuickConfig === 'helm' ? (
                        <div className="flex flex-wrap gap-1">
                          {draft.helmTargets.length ? (
                            draft.helmTargets.map((resource) => <Tag key={resourceKey(resource)}>{resourceLabel(resource)}</Tag>)
                          ) : (
                            <Typography.Text type="warning">{msg('尚未选择 Helm Release')}</Typography.Text>
                          )}
                        </div>
                      ) : (
                        <>
                          <Select
                            mode="multiple"
                            allowClear
                            aria-label={msg('选择指定资源')}
                            placeholder={draft.groupName ? msg('选择资源组成员') : msg('选择资源组后可从成员中选择，或在下方手动添加')}
                            value={draft.selectionResources
                              .filter((resource) => memberResources.some((member) => resourceKey(member) === resourceKey(resource)))
                              .map(resourceKey)}
                            options={memberOptions}
                            disabled={!draft.groupName}
                            onChange={(keys) => chooseExplicitResources(keys as string[])}
                            data-test="wizard-resource-select"
                          />
                          <div className="flex flex-wrap items-end gap-2">
                            <label className="grid gap-1 text-xs">
                              <span>{msg('资源类型')}</span>
                              <Input
                                value={manualKind}
                                className="!w-36"
                                onChange={(event) => setManualKind(event.target.value)}
                                data-test="wizard-manual-kind"
                              />
                            </label>
                            <label className="grid gap-1 text-xs">
                              <span>{msg('资源名称')}</span>
                              <Input
                                value={manualName}
                                className="!w-44"
                                placeholder={msg('输入对象名称')}
                                onChange={(event) => setManualName(event.target.value)}
                                data-test="wizard-manual-name"
                              />
                            </label>
                            <label className="grid gap-1 text-xs">
                              <span>{msg('对象 UID')}</span>
                              <Input
                                value={manualUid}
                                className="!w-52"
                                placeholder={msg('显式范围需按 UID 绑定')}
                                onChange={(event) => setManualUid(event.target.value)}
                                data-test="wizard-manual-uid"
                              />
                            </label>
                            <Button disabled={!knownUID} onClick={() => setManualUid(knownUID || '')}>
                              {msg('按名称填入 UID')}
                            </Button>
                            <Button
                              disabled={mismatchedUID}
                              icon={<Plus size={14} />}
                              onClick={addManualResource}
                              data-test="wizard-add-resource"
                            >
                              {msg('添加资源')}
                            </Button>
                          </div>
                          {mismatchedUID ? (
                            <Alert
                              type="warning"
                              title={
                                msg('填写 UID') +
                                ' ' +
                                manualUid +
                                (msg('，当前 UID') + ' ') +
                                knownUID +
                                msg('。同名对象可能已重建，请核对。')
                              }
                            />
                          ) : null}
                          <p>
                            {msg('当前组含')} {membersQuery.data?.derived?.length ?? 0}{' '}
                            {msg('项自动纳入的下级对象。请在组成员清单核对上级及关联范围。')}
                          </p>
                          {draft.selectionResources.length > 0 ? (
                            <div className="flex flex-wrap gap-1" data-test="wizard-selected-resources">
                              {draft.selectionResources.map((resource) => (
                                <Tag
                                  key={resourceKey(resource)}
                                  closable
                                  onClose={(event) => {
                                    event.preventDefault()
                                    removeExplicitResource(resourceKey(resource))
                                  }}
                                >
                                  {resourceLabel(resource)}
                                </Tag>
                              ))}
                            </div>
                          ) : null}
                        </>
                      )}
                    </div>
                  ) : null}
                </details>
              )}
              {!draft.sandboxEnabled && advancedOpen ? (
                <div className="mt-2 grid gap-3 rounded-md border border-line-soft p-3" data-test="wizard-advanced">
                  <SessionResourceAdjustments
                    permissions={draft.permissions ?? {}}
                    onChange={(permissions) => updateDraft((current) => ({ ...current, permissions }))}
                    cluster={groupCluster || scopeCluster || ''}
                    resources={adjustmentResources}
                    rows={permissionMatrixRows}
                    renderSessionApproval={renderPermissionResult}
                  />
                  <details open={draft.resourceRules.length > 0}>
                    <summary className="cursor-pointer">
                      <Typography.Text strong>{msg('具体资源审批例外')}</Typography.Text>
                    </summary>
                    <div className="mt-1 text-xs text-ink-weak">
                      {msg(
                        '同一资源类型可添加多个具体对象例外；明确禁止不可被覆盖。规则以对象 UID 绑定，对象删除后同名重建不会继承旧规则。',
                      )}
                    </div>
                    <div className="mt-2 grid gap-2">
                      <Select
                        allowClear
                        className="w-full"
                        aria-label={msg('从已选资源选择具体对象')}
                        placeholder={msg('从已选资源中选择（可留空直接填写 UID）')}
                        value={ruleResourceKey || undefined}
                        options={ruleResources.map((resource) => ({
                          value: resourceKey(resource),
                          label: resource.uid ? `${resourceLabel(resource)} · ${resource.uid}` : resourceLabel(resource),
                        }))}
                        onChange={(value) => chooseRuleResource(String(value || ''))}
                        data-test="wizard-rule-resource"
                      />
                      <div className="flex flex-wrap items-end gap-2">
                        <label className="grid gap-1 text-xs">
                          <span>{msg('对象 UID')}</span>
                          <Input
                            value={ruleUid}
                            className="!w-64"
                            placeholder={msg('填写具体对象 UID')}
                            onChange={(event) => setRuleUid(event.target.value)}
                            data-test="wizard-rule-uid"
                          />
                        </label>
                        <label className="grid gap-1 text-xs">
                          <span>{msg('操作')}</span>
                          <Select
                            className="!w-40"
                            aria-label={msg('具体资源操作')}
                            value={ruleOperation}
                            options={Object.entries(SESSION_APPROVAL_OPERATION_LABELS).map(([value, label]) => ({
                              value,
                              label,
                            }))}
                            onChange={(value) => setRuleOperation(value as AgentSessionApprovalOperation)}
                          />
                        </label>
                        <label className="grid gap-1 text-xs">
                          <span>{msg('审批方式')}</span>
                          <Select
                            className="!w-36"
                            aria-label={msg('具体资源审批方式')}
                            value={ruleAction}
                            options={SESSION_APPROVAL_ACTION_OPTIONS.map((option) => ({
                              value: option.value,
                              label: option.label,
                            }))}
                            onChange={(value) => setRuleAction(value as AgentSessionApprovalAction)}
                          />
                        </label>
                        <Button
                          icon={<Plus size={14} />}
                          disabled={!ruleUid.trim()}
                          onClick={addApprovalResourceRule}
                          data-test="wizard-add-resource-rule"
                        >
                          {msg('添加规则')}
                        </Button>
                      </div>
                    </div>
                    {draft.resourceRules.length > 0 ? (
                      <ul className="m-0 mt-2 grid gap-1 p-0" data-test="wizard-resource-rules">
                        {draft.resourceRules.map((rule) => (
                          <li
                            key={resourceRuleKey(rule)}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line-soft px-2 py-1 text-xs"
                          >
                            <span>
                              {rule.kind || msg('资源')} / {rule.name || rule.uid} · UID {rule.uid} ·{' '}
                              {(rule.operations || []).map((operation) => SESSION_APPROVAL_OPERATION_LABELS[operation]).join(msg('、'))} ·{' '}
                              {SESSION_APPROVAL_ACTION_LABELS[rule.action]}
                            </span>
                            <Button
                              size="small"
                              type="link"
                              danger
                              icon={<Trash2 size={12} />}
                              onClick={() => updateDraft((current) => removeResourceRule(current, resourceRuleKey(rule)))}
                            >
                              {msg('移除')}
                            </Button>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </details>
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
        {step === 3 ? (
          <div className="grid gap-3" data-test="wizard-step-preview">
            <div className="rounded-md border border-line-soft p-3" data-test="wizard-preview-summary">
              <div className="grid gap-1 text-sm">
                {draft.sandboxEnabled && (
                  <Alert
                    type="info"
                    title={msg('沙箱内业务资源全权操作，禁止修改外部资源。到期或吊销后自动回收。')}
                    description={
                      mode === 'edit'
                        ? msg('编辑外部读取清单不会重新复刻。')
                        : resolvedReplicas
                            ?.filter((r) => !r.blocked)
                            .map((r) => r.source.kind + '/' + r.source.name)
                            .join('、')
                    }
                  />
                )}
                <div>
                  <Typography.Text type="secondary">{msg('会话名称：')}</Typography.Text>
                  <Typography.Text strong>{draft.name.trim() || '—'}</Typography.Text>
                </div>
                <div>
                  <Typography.Text type="secondary">{msg('级别与作用域：')}</Typography.Text>
                  <Typography.Text>
                    {SESSION_SCOPE_LEVELS.find((level) => level.value === draft.level)?.label || draft.level}
                    {' · '}
                    {draft.level === 'Tenant'
                      ? draft.tenant
                      : draft.level === 'Project'
                        ? draft.project
                        : `${draft.groupNamespace}/${draft.groupName}`}
                  </Typography.Text>
                </div>
                <div>
                  <Typography.Text type="secondary">{msg('有效期：')}</Typography.Text>
                  <Typography.Text>{sessionTtlLabel(draft.ttl)}</Typography.Text>
                </div>
                <div>
                  <Typography.Text type="secondary">{draft.sandboxEnabled ? msg('沙箱外可读资源：') : msg('资源范围：')}</Typography.Text>
                  <Typography.Text>
                    {gateway
                      ? msg(
                          '集群 {{0}} · {{1}}',
                          groupCluster,
                          gateway.scope === 'env' ? msg('固定环境') + ' ' + gateway.environmentID : msg('所选作用域内获授权的资源'),
                        )
                      : draft.selectionMode === 'Explicit'
                        ? explicitResources.length
                          ? explicitResources.map(resourceLabel).join(msg('、'))
                          : draft.sandboxEnabled
                            ? msg('未授权外部读取')
                            : msg('仅指定资源（空）')
                        : draft.selectionMode === 'Dynamic'
                          ? msg('动态匹配') + ' ' + JSON.stringify(draft.dynamicSelection)
                          : draft.sandboxEnabled
                            ? msg('无外部读取权限')
                            : SESSION_SELECTION_MODE_LABELS.All}
                  </Typography.Text>
                </div>
                {!draft.sandboxEnabled && (
                  <>
                    <div>
                      <Typography.Text type="secondary">{msg('默认审批方式：')}</Typography.Text>
                      <Typography.Text>
                        {draft.approvalDefault ? SESSION_APPROVAL_ACTION_LABELS[draft.approvalDefault] : msg('继承管理员默认')}
                      </Typography.Text>
                    </div>
                    <div>
                      <Typography.Text type="secondary">{msg('决策时限：')}</Typography.Text>
                      <Typography.Text>{draft.decisionTimeout?.trim() || msg('继承管理员配置')}</Typography.Text>
                    </div>
                  </>
                )}
                {!draft.sandboxEnabled && (
                  <div>
                    <Typography.Text type="secondary">{msg('能力：')}</Typography.Text>
                    <span className="inline-flex flex-wrap gap-1 align-middle">
                      {draft.capabilities.map((capability) => (
                        <Tag key={capability}>{SESSION_CAPABILITY_LABELS[capability] || capability}</Tag>
                      ))}
                      {draft.level === 'ResourceGroup' &&
                        draft.environmentCapabilities.map((capability) => (
                          <Tag key={`env-${capability}`}>
                            {msg('环境 ·')}{' '}
                            {ENVIRONMENT_CAPABILITY_OPTIONS.find((option) => option.value === capability)?.label || capability}
                          </Tag>
                        ))}
                    </span>
                  </div>
                )}
              </div>
            </div>
            {!draft.sandboxEnabled && (
              <>
                <Typography.Text type="secondary" className="text-xs">
                  {msg('以下权限预览由后端依据当前配置、资源组与上级限制实际计算；前端不自行推断。')}
                </Typography.Text>
                <SessionEffectivePreview
                  preview={previewQuery.data}
                  loading={previewQuery.isFetching}
                  error={previewQuery.error ? userFacingError(previewQuery.error) : ''}
                  onRetry={() => void previewQuery.refetch()}
                />
              </>
            )}
            {draft.sandboxEnabled && !clearingReads && previewQuery.isError && (
              <Alert
                type="error"
                title={userFacingError(previewQuery.error)}
                action={<Button onClick={() => void previewQuery.refetch()}>{msg('重试')}</Button>}
              />
            )}
          </div>
        ) : null}
        {mode === 'edit' && <Alert type="info" message={msg('编辑时范围固定。要更换作用域，请从原会话选择克隆。')} />}
        {step === 3 && sourceSession && (
          <Alert
            type="info"
            message={sourceSession.metadata.name + ' → ' + draft.name}
            description={mode === 'rebuild' ? msg('将替换原终态会话。') : mode === 'clone' ? msg('保留原会话。') : msg('更新当前会话。')}
          />
        )}
        {stepProblem ? (
          <Alert type="warning" showIcon title={msg('当前步骤尚不能继续')} description={stepProblem} data-test="wizard-step-problem" />
        ) : null}
        {submitError ? (
          <Alert type="error" showIcon title={msg('会话配置未完成')} description={submitError} data-test="wizard-error" />
        ) : null}
      </div>
    </Modal>
  )
}

export function SessionWizardStatusTags({ session }: { session: AgentSessionUnified }) {
  const capabilities = session.spec.capabilities || []
  return (
    <span className="inline-flex flex-wrap gap-1">
      {capabilities.map((capability) => (
        <Tag key={capability}>{SESSION_CAPABILITY_LABELS[capability] || capability}</Tag>
      ))}
    </span>
  )
}
