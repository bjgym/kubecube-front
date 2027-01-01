import { msg } from '@/shell/i18n/messages'
import type { AgentEnvScope } from './context'
import type {
  E2ERun,
  EnvironmentFilter,
  EnvironmentGitConfig,
  EnvironmentGitRepo,
  EnvironmentTemplate,
  IntegrationCredential,
  LLMProvider,
  MiddlewarePreset,
  RuntimeDefaults,
  RuntimeImagePreset,
  RuntimeImagePurpose,
} from './types'

export const dnsLabel = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/
export const dnsHint = '请输入 1～63 个小写英文字母、数字或短横线，首尾不能是短横线'

export function isVerificationRun(run?: E2ERun) {
  return run?.mode === 'verify_readonly_source'
}

export interface EnvironmentListOptions {
  platformAdmin?: boolean
  /** List across namespaces; only a platform administrator can use this. */
  includeAllNamespaces?: boolean
  /** Drop tenant/project filters when listing across namespaces. */
  omitTenancyWhenAllNamespaces?: boolean
  includeDeleted?: boolean
}

export interface EnvironmentListRequest {
  filter: EnvironmentFilter
  enabled: boolean
}

/**
 * Builds the runtime-environment list request from the workspace scope.
 *
 * Non-platform administrators can only list their selected namespace: even when
 * the list's "include all namespaces" switch is on, that switch only applies to
 * platform administrators. Without a selected namespace such a request must not
 * be sent at all instead of asking the backend for cluster=... without namespace.
 */
export function environmentListRequest(scope: AgentEnvScope, options: EnvironmentListOptions = {}): EnvironmentListRequest {
  const allNamespaces = Boolean(options.platformAdmin && options.includeAllNamespaces)
  const includeTenancy = !(allNamespaces && options.omitTenancyWhenAllNamespaces)
  return {
    filter: {
      cluster: scope.cluster || undefined,
      namespace: allNamespaces ? undefined : scope.namespace || undefined,
      tenant: includeTenancy ? scope.tenant || undefined : undefined,
      project: includeTenancy ? scope.project || undefined : undefined,
      includeDeleted: options.includeDeleted,
    },
    enabled: Boolean(scope.cluster) && (Boolean(options.platformAdmin) || Boolean(scope.namespace)),
  }
}

export function cloneValue<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => cloneValue(item)) as T
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, cloneValue(item)])) as T
  }
  return value
}

export function cloneEnvironmentTemplate(template: EnvironmentTemplate): EnvironmentTemplate {
  return {
    ...template,
    ...(template.toolchain !== undefined
      ? { toolchain: { enabled: template.toolchain.enabled, tools: { ...template.toolchain.tools } } }
      : {}),
    runtime_resources: cloneValue(template.runtime_resources ?? {}),
    agent_cli_config: cloneValue(template.agent_cli_config ?? {}),
    env_schema: (template.env_schema ?? []).map((item) => ({ ...item })),
    ...(template.browser_spec !== undefined ? { browser_spec: cloneValue(template.browser_spec) } : {}),
    middleware_presets: (template.middleware_presets ?? []).map((preset) => clonePreset(preset)),
    ...(template.dynamic_middleware_policy !== undefined
      ? {
          dynamic_middleware_policy: {
            ...template.dynamic_middleware_policy,
            ...(template.dynamic_middleware_policy.allowed_templates !== undefined
              ? { allowed_templates: [...template.dynamic_middleware_policy.allowed_templates] }
              : {}),
          },
        }
      : {}),
    git_config: {
      ...template.git_config,
      ...(template.git_config?.repos !== undefined ? { repos: template.git_config.repos.map((repo) => ({ ...repo })) } : {}),
    },
    bootstrap_hooks: {
      ...template.bootstrap_hooks,
      ...(template.bootstrap_hooks?.wait_tcp_targets !== undefined
        ? { wait_tcp_targets: [...template.bootstrap_hooks.wait_tcp_targets] }
        : {}),
      ...(template.bootstrap_hooks?.sql_scripts !== undefined
        ? { sql_scripts: template.bootstrap_hooks.sql_scripts.map((item) => ({ ...item })) }
        : {}),
    },
    network_policy_spec: {
      ...template.network_policy_spec,
      ...(template.network_policy_spec?.denied_cidrs !== undefined ? { denied_cidrs: [...template.network_policy_spec.denied_cidrs] } : {}),
      ...(template.network_policy_spec?.allowed_egress_cidrs !== undefined
        ? { allowed_egress_cidrs: [...template.network_policy_spec.allowed_egress_cidrs] }
        : {}),
      ...(template.network_policy_spec?.allowed_namespaces !== undefined
        ? { allowed_namespaces: [...template.network_policy_spec.allowed_namespaces] }
        : {}),
    },
  }
}

export function clonePreset(preset: MiddlewarePreset): MiddlewarePreset {
  return {
    ...preset,
    spec_override: cloneValue(preset.spec_override ?? {}),
  }
}

export function isSafeGitSubdir(subdir: string): boolean {
  const value = subdir.trim()
  if (!value) return true
  if (value.startsWith('/') || value.startsWith('-') || value.includes('\\')) return false
  return value.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..')
}

export function gitRepos(config?: EnvironmentGitConfig): EnvironmentGitRepo[] {
  if (config?.repos?.length) return config.repos.map((repo) => ({ ...repo }))
  if (config?.repo_url?.trim()) {
    return [
      {
        repo_url: config.repo_url,
        branch: config.branch,
        commit: config.commit,
        auth_credential_id: config.auth_credential_id,
        auth_secret_name: config.auth_secret_name,
        subdir: config.subdir,
      },
    ]
  }
  return []
}

export type GitRepoProtocol = 'https' | 'ssh' | 'unknown'

export function gitRepoProtocol(url?: string): GitRepoProtocol {
  const value = (url ?? '').trim()
  if (!value) return 'unknown'
  const lower = value.toLowerCase()
  if (lower.startsWith('https://') || lower.startsWith('http://')) return 'https'
  if (lower.startsWith('ssh://') || /^[^@\s/:]+@[^:\s/]+:.+/.test(value)) return 'ssh'
  return 'unknown'
}

export function gitRepoHost(url?: string): string {
  const value = (url ?? '').trim()
  if (!value) return ''
  if (!value.includes('://')) {
    const scp = /^[^@\s/:]+@([^:\s/]+):/.exec(value)
    if (scp) return scp[1]!.toLowerCase()
  }
  let rest = value
  const scheme = /^[a-z][a-z0-9+.-]*:\/\//i.exec(rest)
  if (scheme) rest = rest.slice(scheme[0].length)
  const slash = rest.search(/[/?#]/)
  let authority = slash === -1 ? rest : rest.slice(0, slash)
  const at = authority.lastIndexOf('@')
  if (at !== -1) authority = authority.slice(at + 1)
  if (!authority) return ''
  if (authority.startsWith('[')) {
    const end = authority.indexOf(']')
    return end === -1 ? '' : authority.slice(0, end + 1).toLowerCase()
  }
  const colon = authority.indexOf(':')
  if (colon !== -1) authority = authority.slice(0, colon)
  return authority.toLowerCase()
}

export function credentialMatchesRepo(cred: IntegrationCredential, url?: string): boolean {
  const protocol = gitRepoProtocol(url)
  if (protocol === 'https') return cred.type === 'git_https'
  if (protocol === 'ssh') return cred.type === 'git_ssh'
  return false
}

function credentialHost(cred: IntegrationCredential): string {
  const host = cred.metadata?.host
  return typeof host === 'string' ? gitRepoHost(host) : ''
}

export function sortGitCredentialsForRepo(creds: IntegrationCredential[], url?: string): IntegrationCredential[] {
  const host = gitRepoHost(url)
  return creds
    .map((cred, index) => ({
      cred,
      index,
      matched: Boolean(host) && credentialHost(cred) === host,
      matches: credentialMatchesRepo(cred, url),
    }))
    .filter((item) => item.matches)
    .sort((left, right) => Number(right.matched) - Number(left.matched) || left.index - right.index)
    .map((item) => item.cred)
}

function trimGitRepo(row: EnvironmentGitRepo): EnvironmentGitRepo {
  const next: EnvironmentGitRepo = { repo_url: (row.repo_url ?? '').trim() }
  const branch = row.branch?.trim()
  const commit = row.commit?.trim()
  const credentialId =
    typeof row.auth_credential_id === 'number' && Number.isFinite(row.auth_credential_id) && row.auth_credential_id > 0
      ? row.auth_credential_id
      : undefined
  const auth = credentialId ? undefined : row.auth_secret_name?.trim()
  const subdir = row.subdir?.trim()
  if (branch) next.branch = branch
  if (commit) next.commit = commit
  if (credentialId) next.auth_credential_id = credentialId
  if (auth) next.auth_secret_name = auth
  if (subdir) next.subdir = subdir
  return next
}

export function buildGitConfig(base: EnvironmentGitConfig | undefined, rows: EnvironmentGitRepo[]): EnvironmentGitConfig {
  const cleaned: EnvironmentGitRepo[] = []
  for (const row of rows) {
    const repo = trimGitRepo(row)
    if (!repo.repo_url && !repo.branch && !repo.commit && !repo.auth_credential_id && !repo.auth_secret_name && !repo.subdir) continue
    if (!repo.repo_url) throw new Error(msg('请输入 Git 仓库地址'))
    if (repo.subdir && !isSafeGitSubdir(repo.subdir)) throw new Error(msg('Git 仓库子目录不合法：{{0}}', repo.subdir))
    cleaned.push(repo)
  }
  if (!cleaned.length) return { repo_url: '' }
  if (cleaned.length > 1) {
    const seen = new Set<string>()
    for (const repo of cleaned) {
      if (!repo.subdir) throw new Error(msg('配置多个 Git 仓库时，每个仓库必须填写唯一的子目录'))
      if (seen.has(repo.subdir)) throw new Error(msg('Git 仓库子目录重复：{{0}}', repo.subdir))
      seen.add(repo.subdir)
    }
  }
  const first = cleaned[0]!
  const config: EnvironmentGitConfig = { repo_url: first.repo_url }
  if (first.branch) config.branch = first.branch
  if (first.commit) config.commit = first.commit
  if (first.auth_credential_id) config.auth_credential_id = first.auth_credential_id
  if (first.auth_secret_name) config.auth_secret_name = first.auth_secret_name
  if (first.subdir) config.subdir = first.subdir
  if (cleaned.length > 1) {
    config.repos = cleaned.map((repo) => ({ ...repo }))
  } else if (base?.repos !== undefined) {
    config.repos = [{ ...first }]
  }
  return config
}

export function csv(value: string): string[] {
  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
}

export function lines(value: string): string[] {
  return value
    .split('\n')
    .map((item) => item.trim())
    .filter(Boolean)
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function shortImageRef(ref: string): string {
  const withoutDigest = ref.trim().split('@')[0] ?? ''
  const slash = withoutDigest.lastIndexOf('/')
  return slash >= 0 ? withoutDigest.slice(slash + 1) : withoutDigest
}

export function runtimeImagePurposeLabel(purpose: RuntimeImagePurpose): string {
  if (purpose === 'general') return msg('通用开发')
  if (purpose === 'work') return msg('办公文档')
  return msg('自定义')
}

export function resolveRuntimeImagePresetList(defaults?: RuntimeDefaults): RuntimeImagePreset[] {
  if (defaults?.presets?.length) return defaults.presets
  if (!defaults?.runtime_image) return []
  return [
    {
      key: 'ubuntu',
      label: msg('通用开发'),
      purpose: 'general',
      image_ref: defaults.runtime_image,
      source: defaults.builtin_image ? 'builtin_fallback' : 'chart',
    },
  ]
}

export function llmProviderRouteLabel(provider: LLMProvider): string {
  const protocols = [provider.protocol, ...(provider.routes ?? []).filter((route) => route.enabled).map((route) => route.client_protocol)]
  return [...new Set(protocols)].join(' / ')
}
