import { describe, expect, it } from 'vitest'
import {
  credentialScopeLabel,
  gatewayTypeLabel,
  integrationCredentialTypeLabel,
  isolationModeLabel,
  middlewareKindLabel,
  middlewareModeLabel,
  networkModeLabel,
  pipelineScopeLabel,
  registryModeLabel,
  shareScopeLabel,
  stageKindLabel,
} from '@/plugins/agentenv/domain/labels'

describe('AgentEnv label vocabulary', () => {
  it('turns isolation and middleware modes into operator-facing labels', () => {
    expect(isolationModeLabel('dedicated_ns')).toBe('独占命名空间')
    expect(isolationModeLabel('space_shared')).toBe('共享空间')
    expect(middlewareModeLabel('dedicated')).toBe('独占实例')
    expect(middlewareModeLabel('shared_attached')).toBe('共享挂载')
  })

  it('names credential and sharing scopes without raw API values', () => {
    expect(credentialScopeLabel('platform')).toBe('平台')
    expect(credentialScopeLabel('tenant')).toBe('租户')
    expect(shareScopeLabel('tenant')).toBe('租户内')
    expect(shareScopeLabel('project')).toBe('项目内')
    expect(shareScopeLabel('cluster')).toBe('集群内')
  })

  it('keeps service, pipeline and registry enums readable', () => {
    expect(integrationCredentialTypeLabel('git_ssh')).toBe('Git SSH')
    expect(integrationCredentialTypeLabel('container_registry')).toBe('镜像仓库')
    expect(pipelineScopeLabel('app_full')).toBe('全部服务')
    expect(pipelineScopeLabel('service_single')).toBe('单个服务')
    expect(stageKindLabel('image_build')).toBe('构建镜像')
    expect(networkModeLabel('strict_no_egress')).toBe('禁止出站')
    expect(registryModeLabel('builtin')).toBe('内置镜像仓')
    expect(gatewayTypeLabel('nodeport')).toBe('NodePort')
    expect(middlewareKindLabel('database')).toBe('数据库')
  })

  it('passes through an unknown future value', () => {
    expect(shareScopeLabel('organization')).toBe('organization')
  })
})
