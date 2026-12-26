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
  const source = gateway?.source_cluster || '未知'
  const cluster = deployed?.cluster || route.service_cluster || source
  const reverse = gateway?.direction === 'bidirectional'
  return {
    namespace,
    cluster,
    reverse,
    description: `源网关 ${source}/${gateway?.name || route.gateway_id} · 主部署 ${cluster}/${namespace} · ${route.protocol} ${route.endpoint}${reverse ? ' · 反向部署到中间件所在空间' : ''}`,
  }
}

export function deploymentLabel(deployment?: NetworkDeployment) {
  const { status, cluster, namespace, error, resource_refs: refs } = deployment ?? {}
  const labels: Record<string, string> = {
    applied: '已应用，连通性未验证',
    undeployed: '未部署',
    failed: '应用失败',
    pending: '待应用',
    cleanup_pending: '清理失败，请重试',
  }
  return [
    status ? (labels[status] ?? status) : '暂无部署记录',
    cluster && namespace ? cluster + '/' + namespace : '',
    error,
    ...(refs ?? []).map((ref) => ref.resource + '/' + ref.name),
  ]
    .filter(Boolean)
    .join(' · ')
}
export function legacyRoute(route: NetworkRouteItem) {
  return !route.deployments?.primary?.status && ['active', 'failed'].includes(route.status)
}
