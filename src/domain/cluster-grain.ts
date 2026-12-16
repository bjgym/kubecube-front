import type { ClusterInfo } from '@/types/api'

export type ClusterAccessScope = 'cluster' | 'namespace'

/**
 * The grain a cluster record carries: a whole-cluster member or a member that
 * owns exactly one namespace of a cluster the platform does not manage.
 */
export function clusterAccessScope(cluster: ClusterInfo | undefined): ClusterAccessScope {
  return cluster?.accessScope === 'namespace' ? 'namespace' : 'cluster'
}

export function clusterIsRestricted(cluster: ClusterInfo | undefined): boolean {
  return clusterAccessScope(cluster) === 'namespace'
}

export const CLUSTER_RESTRICTED_LABEL = '受限'
export const CLUSTER_RESTRICTED_HINT = '命名空间粒度成员：仅管理被管辖命名空间，节点和集群级空间总数不可读，控制台操作仅限平台管理员'
