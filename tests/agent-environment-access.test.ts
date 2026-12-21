import { describe, expect, it } from 'vitest'
import type { AgentEnvironmentAccess } from '@/api/agent-environment'
import {
  environmentAccessDraftFrom,
  environmentAccessDraftProblem,
  environmentAccessDraftToInput,
  environmentBindingSourceLabel,
  environmentOptionLabel,
  environmentRuntimeStatusLabel,
  environmentTemplateModeLabel,
} from '@/domain/agent-environment-access'

const access: AgentEnvironmentAccess = {
  group_uid: 'group-uid',
  group_cluster: 'member-1',
  group_namespace: 'space-dev',
  group_name: 'shop-web',
  policy: {
    template_mode: 'selected',
    allowed_template_ids: [2],
    allowed_templates: [{ id: 2, name: 'sandbox-template' }],
  },
  binding_mode: 'environment',
  binding_environment_id: 'env-two',
  binding: {
    environment_id: 'env-two',
    name: 'env-two',
    template_id: 2,
    template_name: 'sandbox-template',
    status: 'running',
    source: 'manual',
  },
  accessible: true,
  templates: [
    { id: 1, name: 'analyze-template' },
    { id: 2, name: 'sandbox-template' },
  ],
  environments: [
    { id: 'env-one', name: 'env-one', template_id: 1, template_name: 'analyze-template', status: 'running' },
    { id: 'env-two', name: 'env-two', template_id: 2, template_name: 'sandbox-template', status: 'running' },
  ],
}

describe('agent environment access', () => {
  it('round-trips the editable policy and binding', () => {
    const draft = environmentAccessDraftFrom(access)
    expect(draft).toEqual({
      templateMode: 'selected',
      allowedTemplateIds: [2],
      bindingMode: 'environment',
      bindingEnvironmentId: 'env-two',
    })
    expect(environmentAccessDraftToInput(draft)).toEqual({
      template_mode: 'selected',
      allowed_template_ids: [2],
      binding_mode: 'environment',
      binding_environment_id: 'env-two',
    })
    expect(environmentAccessDraftToInput({ ...draft, templateMode: 'all', bindingMode: 'none' })).toEqual({
      template_mode: 'all',
      allowed_template_ids: [],
      binding_mode: 'none',
      binding_environment_id: '',
    })
  })

  it('rejects an empty selected list, a missing environment, and a disallowed template', () => {
    expect(environmentAccessDraftProblem({ ...environmentAccessDraftFrom(access), allowedTemplateIds: [] }, access)).toBe(
      '请至少选择一个允许的环境模板',
    )
    expect(environmentAccessDraftProblem({ ...environmentAccessDraftFrom(access), bindingEnvironmentId: 'env-missing' }, access)).toBe(
      '选择的环境不存在或已被删除',
    )
    expect(
      environmentAccessDraftProblem(
        { ...environmentAccessDraftFrom(access), allowedTemplateIds: [1], bindingEnvironmentId: 'env-two' },
        access,
      ),
    ).toBe('选择的环境使用的模板不在允许列表内')
    expect(
      environmentAccessDraftProblem({ ...environmentAccessDraftFrom(access), templateMode: 'none', bindingMode: 'environment' }, access),
    ).toBe('不允许使用环境时不能接入环境')
  })

  it('summarizes template policy, source and runtime status for the page', () => {
    expect(environmentTemplateModeLabel(access)).toBe('仅允许：sandbox-template')
    expect(environmentTemplateModeLabel({ policy: { template_mode: 'all', allowed_template_ids: [], allowed_templates: [] } })).toBe(
      '全部模板可用',
    )
    expect(environmentTemplateModeLabel({ policy: { template_mode: 'none', allowed_template_ids: [], allowed_templates: [] } })).toBe(
      '不允许使用环境',
    )
    expect(environmentBindingSourceLabel('ai-working-environment')).toBe('AI 工作环境')
    expect(environmentBindingSourceLabel('manual')).toBe('手动设置')
    expect(environmentRuntimeStatusLabel('seeding')).toBe('初始化中')
    expect(environmentOptionLabel(access.environments[1]!)).toBe('env-two · sandbox-template · 运行中')
  })
})
