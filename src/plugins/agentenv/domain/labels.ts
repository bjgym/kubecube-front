import type { EnvironmentInstance } from './types'

export function bootstrapFailure(env: EnvironmentInstance): string | undefined {
  if (env.status !== 'failed' || !env.status_message?.startsWith('bootstrap_script:')) return
  // Bootstrap output can include secrets. Only show known diagnostics.
  if (env.status_message.includes('Could not reach the Mesh server')) {
    return '无法连接 Mesh 服务，请检查 Pod 内的域名解析、服务地址和网络连通性。'
  }
  return '运行时初始化脚本执行失败，请检查模板配置和初始化日志。'
}

/**
 * Chinese labels for the enumerated values the AgentEnv API carries. The raw
 * value stays in the request; only the human-readable surfaces use these.
 */
export function isolationModeLabel(value: string | undefined): string {
  if (value === 'dedicated_ns') return '独占命名空间'
  if (value === 'space_shared') return '共享空间'
  return value || '—'
}

export function middlewareModeLabel(value: string | undefined): string {
  if (value === 'dedicated') return '独占实例'
  if (value === 'shared_attached') return '共享挂载'
  return value || '—'
}

export function shareScopeLabel(value: string | undefined): string {
  if (value === 'tenant') return '租户内'
  if (value === 'project') return '项目内'
  if (value === 'cluster') return '集群内'
  return value || '—'
}

export function credentialScopeLabel(value: string | undefined): string {
  if (value === 'platform') return '平台'
  if (value === 'tenant') return '租户'
  return value || '—'
}

export function integrationCredentialTypeLabel(value: string | undefined): string {
  if (value === 'mesh_token') return 'Mesh Token'
  if (value === 'multica_token') return 'Multica Token'
  if (value === 'git_https') return 'Git HTTPS'
  if (value === 'git_ssh') return 'Git SSH'
  if (value === 'container_registry') return '镜像仓库'
  return value || '—'
}

export function pipelineScopeLabel(value: string | undefined): string {
  if (value === 'app_full') return '全部服务'
  if (value === 'service_single') return '单个服务'
  return value || '—'
}

export function stageKindLabel(value: string | undefined): string {
  if (value === 'git') return '拉取代码'
  if (value === 'build') return '构建'
  if (value === 'test') return '测试'
  if (value === 'image_build') return '构建镜像'
  if (value === 'hook') return '钩子'
  if (value === 'deploy') return '部署'
  if (value === 'custom_script') return '自定义脚本'
  return value || '—'
}

export function networkModeLabel(value: string | undefined): string {
  if (value === 'standard') return '标准'
  if (value === 'strict_no_egress') return '禁止出站'
  return value || '—'
}

export function registryModeLabel(value: string | undefined): string {
  if (value === 'credential') return '凭据'
  if (value === 'builtin') return '内置镜像仓'
  return value || '—'
}

export function gatewayTypeLabel(value: string | undefined): string {
  if (value === 'nodeport') return 'NodePort'
  if (value === 'ingress') return 'Ingress'
  if (value === 'proxy') return 'Proxy'
  return value || '—'
}

export function middlewareKindLabel(value: string | undefined): string {
  if (value === 'database') return '数据库'
  if (value === 'cache') return '缓存'
  if (value === 'artifact_repository') return '制品库'
  if (value === 'image_registry') return '镜像仓库'
  if (value === 'message_queue') return '消息队列'
  if (value === 'object_storage') return '对象存储'
  return value || '—'
}
