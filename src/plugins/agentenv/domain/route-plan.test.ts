import { expect, it } from 'vitest'
import { listedPorts, routePlan, legacyRoute, deploymentLabel } from './route-plan'
import type { GatewayItem, NetworkRouteItem } from './types'
const gateway: GatewayItem = {
  id: 1,
  type: 'nodeport',
  created_at: '2026-01-01',
  name: 'redis',
  source_cluster: 'first',
  direction: 'bidirectional',
  spec: { namespace: 'configured' },
}
const route = {
  id: 7,
  gateway_id: 1,
  service_cluster: 'second',
  status: 'active',
  endpoint: 'cache:6379',
  protocol: 'tcp',
} as NetworkRouteItem
it('uses the deployed namespace before gateway scope and never treats an endpoint as a namespace', () => {
  expect(routePlan(route, gateway)).toMatchObject({ namespace: 'configured', cluster: 'second', reverse: true })
  expect(routePlan({ ...route, deployments: { primary: { namespace: 'original' } } }, gateway).namespace).toEqual('original')
  expect(routePlan(route).namespace).toBe('default')
})
it('distinguishes untracked deployments, connectivity and partial cleanup', () => {
  expect(legacyRoute(route)).toBe(true)
  expect(legacyRoute({ ...route, deployments: { primary: { status: 'applied' } } })).toBe(false)
  expect(deploymentLabel({ status: 'applied' })).toContain('连通性未验证')
  expect(deploymentLabel({ status: 'cleanup_pending', cluster: 'c', namespace: 'ns', error: 'in use' })).toContain(
    '清理失败，请重试 · c/ns · in use',
  )
})
it('only lists valid TCP service ports', () => {
  expect(
    listedPorts({ ports: [{ port: 1234, protocol: 'UDP' }, { port: 3306 }, { port: 88888 }, { port: 443, protocol: 'TCP' }] }),
  ).toEqual([3306, 443])
})
