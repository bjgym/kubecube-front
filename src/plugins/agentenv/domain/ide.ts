import { queryOptions } from '@tanstack/react-query'
import { msg } from '@/shell/i18n/messages'
import { ApiError, type AgentEnvApi } from './api'
import { errorMessage } from './helpers'
import type { EnvironmentIDE, IDEProfile, IDEProfileOption } from './types'

export const DEFAULT_IDE_PROFILES: IDEProfileOption[] = [
  { name: 'light', label: '轻量 (1C / 1.5Gi)', requests: { cpu: '100m', memory: '256Mi' }, limits: { cpu: '1', memory: '1536Mi' } },
  { name: 'standard', label: '标准 (2C / 3Gi)', requests: { cpu: '250m', memory: '512Mi' }, limits: { cpu: '2', memory: '3Gi' } },
  { name: 'enhanced', label: '增强 (3C / 4Gi)', requests: { cpu: '500m', memory: '1Gi' }, limits: { cpu: '3', memory: '4Gi' } },
]

export function availableIDEProfiles(ide?: EnvironmentIDE): IDEProfileOption[] {
  if (ide?.available_profiles?.length) return ide.available_profiles
  return DEFAULT_IDE_PROFILES.map((profile) => ({ ...profile, label: msg(profile.label) }))
}

export function ideProfileLabel(ide: EnvironmentIDE | undefined, profile: IDEProfile): string {
  return availableIDEProfiles(ide).find((option) => option.name === profile)?.label ?? profile
}

export function workspaceUsagePercent(usage: { total_bytes: number; available_bytes: number }): number {
  if (!Number.isFinite(usage.total_bytes) || usage.total_bytes <= 0) return 0
  return Math.min(100, Math.max(0, Math.round((usage.available_bytes / usage.total_bytes) * 100)))
}

export function ideQueryOptions(api: AgentEnvApi, envId: string) {
  return queryOptions({
    queryKey: ['agentenv', 'ide', envId],
    queryFn: ({ signal }) => api.getEnvironmentIDE(envId, { signal }),
    staleTime: 3000,
    retry: false,
  })
}

export function workspaceLayoutDisabledReason(layout?: string) {
  if (layout === 'external_root') return msg('外部静态 PVC 不支持云端 IDE；请新建托管工作环境。')
  if (layout === 'ephemeral') return msg('当前环境使用临时卷，不支持云端 IDE；请新建托管工作环境。')
  return ''
}

export function ideDisabledReason(ide?: EnvironmentIDE) {
  if (!ide) return ''
  if (!ide.workspace_layout) return msg('当前环境使用临时卷，不支持云端 IDE；请新建托管工作环境。')
  if (ide.workspace_layout === 'external_root' || ide.workspace_layout === 'ephemeral')
    return workspaceLayoutDisabledReason(ide.workspace_layout)
  if (ide.workspace_layout !== 'managed_v1' || !ide.workspace_persisted) return msg('云端 IDE 需要托管工作区。')
  if (ide.provider !== 'vscode' || !ide.supported_providers?.includes('vscode')) return msg('此环境不支持 VS Code。')
  return ide.disabled_reason || ''
}

export function ideError(error: unknown) {
  if (error instanceof ApiError) {
    if (error.status === 423) return msg('QA 验证锁定中，验证结束后可启动 IDE。')
    if (error.status === 403) return msg('没有执行此云端 IDE 操作的权限。')
    if (error.status === 409 && (error.code === 'WORKSPACE_BUSY' || /WORKSPACE_BUSY/.test(error.message))) {
      return msg('工作区有运行中的任务，请等待完成后再清理缓存。')
    }
    if (error.code === 'CLOUD_IDE_DISABLED') return msg('平台未启用云端 IDE。')
    if (error.code === 'IDE_WORKSPACE_NOT_MANAGED') return msg('云端 IDE 需要托管工作区。')
    if (error.code === 'IDE_IMAGE_NOT_CONFIGURED') return msg('平台未配置云端 IDE 镜像。')
  }
  return errorMessage(error)
}

export async function openIDE(api: AgentEnvApi, envId: string, ide: EnvironmentIDE) {
  const invalid = msg('云端 IDE 访问地址无效，请联系管理员。')
  if (!ide.subdomain_url) {
    const path = `/api/v1/agentenv/v1/environments/${encodeURIComponent(envId)}/ide/vscode/proxy/`
    if (!ide.same_origin_allowed || ide.proxy_path !== path) throw new Error(invalid)
    window.open(path + '?folder=/workspace', '_blank', 'noopener,noreferrer')
    return
  }

  const origin = ide.subdomain_url
  if (!URL.canParse(origin)) throw new Error(invalid)
  const url = new URL(origin)
  if (url.protocol !== 'https:' || url.origin !== origin || !url.hostname.startsWith(envId.toLowerCase() + '.')) throw new Error(invalid)

  // Open during the click, before waiting for the single-use ticket. Keep it out of the query cache.
  const tab = window.open('about:blank', '_blank')
  if (!tab) throw new Error(msg('浏览器拦截了新标签页，请允许弹出窗口后重试。'))
  tab.opener = null
  try {
    const { auth_url } = await api.issueIDETicket(envId)
    if (!URL.canParse(auth_url)) throw new Error(invalid)
    const auth = new URL(auth_url)
    if (auth.origin !== origin || auth.username || auth.password || auth.pathname !== '/_auth' || !auth.searchParams.get('ticket'))
      throw new Error(invalid)
    tab.location.replace(auth.href)
  } catch (error) {
    tab.close()
    throw error
  }
}
