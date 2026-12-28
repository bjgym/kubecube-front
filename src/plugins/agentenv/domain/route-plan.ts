import { msg } from '@/shell/i18n/messages'
import type { GatewayItem, NetworkDeployment, NetworkRouteItem } from './types'

export function listedPorts(item?: Record<string, unknown>): number[] {
  if (!Array.isArray(item?.ports)) return []
  return item.ports
    .filter((p) => p && (!p.protocol || p.protocol === 'TCP') && Number.isInteger(p.port) && p.port > 0 && p.port <= 65535)
    .map((p) => p.port)
}

export function routePlan(route: NetworkRouteItem, gateway?: GatewayItem) {
  const deployed = route.deployments?.primary
  const namespace = deployed?.namespace || String(gateway?.spec?.namespace || 'default')
  const source = gateway?.source_cluster || msg('未知')
  const cluster = deployed?.cluster || route.service_cluster || source
  const reverse = gateway?.direction === 'bidirectional'
  return {
    namespace,
    cluster,
    reverse,
    description: msg(
      '源网关 {{0}}/{{1}} · 主部署 {{2}}/{{3}} · {{4}} {{5}}{{6}}',
      source,
      gateway?.name || route.gateway_id,
      cluster,
      namespace,
      route.protocol,
      route.endpoint,
      reverse ? ' ' + msg('· 反向部署到中间件所在空间') : '',
    ),
  }
}

export function deploymentLabel(deployment?: NetworkDeployment) {
  const { status, cluster, namespace, error, resource_refs: refs } = deployment ?? {}
  const labels: Record<string, string> = {
    applied: deployment?.checked_at ? msg('已应用') : msg('已应用，连通性未验证'),
    undeployed: msg('未部署'),
    failed: msg('应用失败'),
    pending: msg('待应用'),
    cleanup_pending: msg('清理失败，请重试'),
  }
  const health: Record<string, string> = {
    endpoints_ready: msg('服务端点就绪（未验证业务协议）'),
    not_ready: msg('服务端点未就绪'),
    unverified: msg('未能验证'),
  }
  const reasons: Record<string, string> = {
    no_service: msg('部署清单无服务'),
    missing: msg('未找到服务端点'),
    no_ready_address: msg('没有就绪的 TCP 地址'),
    read_failed: msg('读取端点失败'),
    invalid_response: msg('端点信息不匹配'),
  }
  return [
    status ? (labels[status] ?? status) : msg('暂无部署记录'),
    cluster && namespace ? cluster + '/' + namespace : '',
    error,
    status === 'applied' && deployment?.checked_at
      ? `${health[deployment.connectivity ?? ''] ?? msg('未知状态')} ${reasons[deployment.health_reason ?? ''] ?? ''} · ${new Date(deployment.checked_at).toLocaleString()}`
      : '',
    ...(refs ?? []).map((ref) => ref.resource + '/' + ref.name),
  ]
    .filter(Boolean)
    .join(' · ')
}
export function legacyRoute(route: NetworkRouteItem) {
  return !route.deployments?.primary?.status && ['active', 'failed'].includes(route.status)
}
