import { msg } from '@/shell/i18n/messages'
import type { AgentModificationTarget, AgentPermissionOptionObject, AgentTargetObject, AgentTool } from '@/types/agent'
import { permissionKindValue, type PermissionDraft } from './agent-permission-draft'

function matches(ref: AgentTargetObject, object: AgentPermissionOptionObject) {
  return (
    ref.name === object.name &&
    ref.kind === object.kind &&
    ref.apiVersion === object.apiVersion &&
    ref.namespace === object.namespace &&
    (!ref.uid || ref.uid === object.uid)
  )
}

/** This sample uses the picker inventory, never a permission decision. */
export function permissionSample(draft: PermissionDraft, objects: readonly AgentPermissionOptionObject[]) {
  return objects
    .filter((object) => {
      const kind = permissionKindValue(object.apiVersion, object.kind)
      return (
        object.namespace &&
        draft.namespaces.includes(object.namespace) &&
        (!draft.kinds?.length || draft.kinds.includes(kind)) &&
        (!draft.objects?.length || draft.objects.some((ref) => matches(ref, object))) &&
        !draft.excludeKinds?.includes(kind) &&
        !draft.excludeObjects?.some((ref) => matches(ref, object))
      )
    })
    .slice(0, 3)
    .map((object) => [object.namespace, object.kind, object.name].join('/'))
}

const directTools: Partial<Record<PermissionDraft['operations'][number], AgentTool>> = {
  apply: 'resource_apply',
  delete: 'resource_delete',
  exec: 'pod_exec',
}
export function directRequirements(draft: PermissionDraft, tools?: readonly AgentTool[]) {
  if (draft.execution !== 'direct' || draft.effect === 'Deny') return []
  return draft.operations.flatMap((operation) => {
    const tool = directTools[operation]
    if (!tool) return []
    return [
      tool +
        msg('：') +
        (!tools ? msg('逐个核对会话工具清单') : tools.includes(tool) ? msg('会话已选') : msg('会话未选，单独追加授权不能启用')),
    ]
  })
}

export function modificationReviewLinks(target: AgentModificationTarget, requestId: string) {
  const type = ['Deployment', 'StatefulSet', 'DaemonSet'].find((kind) => kind === target.kind)
  const scope = new URLSearchParams({ cluster: target.cluster, namespace: target.namespace })
  return {
    workload:
      type && target.apiVersion === 'apps/v1' && target.name && !['.', '..'].includes(target.name)
        ? '/control/' + type.toLowerCase() + 's/' + encodeURIComponent(target.name) + '/info?' + scope.toString()
        : undefined,
    audit: '/platform/audit?' + new URLSearchParams({ requestId }).toString(),
  }
}
