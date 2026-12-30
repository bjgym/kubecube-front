import { queryOptions } from '@tanstack/react-query'
import { msg } from '@/shell/i18n/messages'
import { ApiError, type AgentEnvApi } from './api'
import { errorMessage } from './helpers'
import type { EnvironmentIDE } from './types'

export function ideQueryOptions(api: AgentEnvApi, envId: string) {
  return queryOptions({
    queryKey: ['agentenv', 'ide', envId],
    queryFn: ({ signal }) => api.getEnvironmentIDE(envId, { signal }),
    staleTime: 3000,
    retry: false,
  })
}

export function ideDisabledReason(ide?: EnvironmentIDE) {
  if (!ide) return ''
  if (ide.workspace_layout === 'external_root') return msg('外部静态 PVC 不支持云端 IDE。')
  if (ide.workspace_layout === 'ephemeral' || !ide.workspace_layout) return msg('当前环境使用临时卷，请新建使用托管工作区的环境。')
  if (ide.workspace_layout !== 'managed_v1' || !ide.workspace_persisted) return msg('云端 IDE 需要托管工作区。')
  if (ide.provider !== 'vscode' || !ide.supported_providers?.includes('vscode')) return msg('此环境不支持 VS Code。')
  return ide.disabled_reason || ''
}

export function ideError(error: unknown) {
  if (error instanceof ApiError) {
    if (error.status === 423) return msg('QA 验证锁定中，验证结束后可启动 IDE。')
    if (error.status === 403) return msg('没有执行此云端 IDE 操作的权限。')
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
