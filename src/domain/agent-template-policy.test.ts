import { describe, expect, it } from 'vitest'
import { cleanTemplatePolicy, templatePolicyIsEmpty, templatePolicyProblem, templatePolicySummary } from './agent-template-policy'

describe('agent template policy', () => {
  it('trims names, removes duplicates and maps missing lists to empty ones', () => {
    const policy = cleanTemplatePolicy({
      allowedEnvironmentTemplates: [' builtin-agent-runtime ', 'builtin-agent-runtime', ''],
      deniedMiddlewareTemplates: ['redis', ' redis '],
    })
    expect(policy).toEqual({
      allowedEnvironmentTemplates: ['builtin-agent-runtime'],
      deniedEnvironmentTemplates: [],
      allowedMiddlewareTemplates: [],
      deniedMiddlewareTemplates: ['redis'],
    })
    expect(templatePolicyIsEmpty(policy)).toBe(false)
    expect(templatePolicyIsEmpty(cleanTemplatePolicy(undefined))).toBe(true)
  })

  it('refuses a template that is both allowed and denied', () => {
    const envClash = cleanTemplatePolicy({
      allowedEnvironmentTemplates: ['runtime-a'],
      deniedEnvironmentTemplates: ['runtime-a'],
    })
    expect(templatePolicyProblem(envClash)).toContain('环境模板「runtime-a」')
    const middlewareClash = cleanTemplatePolicy({
      allowedMiddlewareTemplates: ['mysql'],
      deniedMiddlewareTemplates: ['mysql'],
    })
    expect(templatePolicyProblem(middlewareClash)).toContain('中间件模板「mysql」')
    expect(
      templatePolicyProblem(cleanTemplatePolicy({ allowedEnvironmentTemplates: ['runtime-a'], deniedMiddlewareTemplates: ['redis'] })),
    ).toBeNull()
  })

  it('summarizes an open policy and the narrowed lists', () => {
    expect(templatePolicySummary(undefined)).toBe('不限')
    expect(
      templatePolicySummary({
        allowedEnvironmentTemplates: ['builtin-agent-runtime'],
        deniedMiddlewareTemplates: ['redis'],
      }),
    ).toBe('环境模板：允许 builtin-agent-runtime；中间件模板：禁止 redis')
  })
})
