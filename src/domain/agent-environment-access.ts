import type {
  AgentEnvironmentAccess,
  AgentEnvironmentAccessInput,
  EnvironmentAccessEnvironment,
  EnvironmentBindingMode,
  EnvironmentTemplateMode,
} from '@/api/agent-environment'

export interface EnvironmentAccessDraft {
  templateMode: EnvironmentTemplateMode
  allowedTemplateIds: number[]
  bindingMode: EnvironmentBindingMode
  bindingEnvironmentId: string
}

export function environmentAccessDraftFrom(access: AgentEnvironmentAccess): EnvironmentAccessDraft {
  return {
    templateMode: access.policy.template_mode,
    allowedTemplateIds: [...access.policy.allowed_template_ids],
    bindingMode: access.binding_mode,
    bindingEnvironmentId: access.binding_mode === 'environment' ? access.binding_environment_id : '',
  }
}

export function environmentAccessDraftToInput(draft: EnvironmentAccessDraft): AgentEnvironmentAccessInput {
  return {
    template_mode: draft.templateMode,
    allowed_template_ids: draft.templateMode === 'selected' ? draft.allowedTemplateIds : [],
    binding_mode: draft.bindingMode,
    binding_environment_id: draft.bindingMode === 'environment' ? draft.bindingEnvironmentId : '',
  }
}

/** These checks only catch choices the page can know before saving; the server repeats them. */
export function environmentAccessDraftProblem(
  draft: EnvironmentAccessDraft,
  access: Pick<AgentEnvironmentAccess, 'environments'>,
): string | undefined {
  if (draft.templateMode === 'selected' && draft.allowedTemplateIds.length === 0) {
    return '请至少选择一个允许的环境模板'
  }
  if (draft.bindingMode !== 'environment') return undefined
  if (!draft.bindingEnvironmentId) return '请选择要接入的环境'
  const environment = access.environments.find((item) => item.id === draft.bindingEnvironmentId)
  if (!environment) return '选择的环境不存在或已被删除'
  if (draft.templateMode === 'none') return '不允许使用环境时不能接入环境'
  if (draft.templateMode === 'selected' && !draft.allowedTemplateIds.includes(environment.template_id)) {
    return '选择的环境使用的模板不在允许列表内'
  }
  return undefined
}

export function environmentTemplateModeLabel(access: Pick<AgentEnvironmentAccess, 'policy'>): string {
  const { policy } = access
  if (policy.template_mode === 'all') return '全部模板可用'
  if (policy.template_mode === 'none') return '不允许使用环境'
  if (policy.allowed_templates.length === 0) return '仅允许指定的模板'
  return `仅允许：${policy.allowed_templates.map((template) => template.name).join('、')}`
}

export function environmentBindingSourceLabel(source?: string): string {
  if (source === 'ai-working-environment') return 'AI 工作环境'
  if (source === 'manual') return '手动设置'
  return source || '未知来源'
}

export function environmentRuntimeStatusLabel(status?: string): string {
  switch (status) {
    case 'running':
      return '运行中'
    case 'pending':
      return '等待中'
    case 'provisioning':
      return '创建中'
    case 'seeding':
      return '初始化中'
    case 'resetting':
      return '重置中'
    case 'warm':
      return '预热中'
    case 'failed':
      return '失败'
    case 'deleting':
      return '删除中'
    case 'deleted':
      return '已删除'
    default:
      return status || '未知'
  }
}

export function environmentRuntimeStatusTone(status?: string): 'success' | 'warning' | 'danger' | 'neutral' {
  if (status === 'running') return 'success'
  if (status === 'failed') return 'danger'
  if (status === 'deleted' || status === 'deleting') return 'neutral'
  return 'warning'
}

export function environmentOptionLabel(environment: EnvironmentAccessEnvironment): string {
  return `${environment.name} · ${environment.template_name || `模板 #${environment.template_id}`} · ${environmentRuntimeStatusLabel(environment.status)}`
}
