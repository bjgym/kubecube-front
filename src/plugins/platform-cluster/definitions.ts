import type { ResourceDefinition } from '@/api/resource'

export const nodeDefinition: ResourceDefinition = {
  plural: 'nodes',
  kind: 'Node',
  group: '',
  version: 'v1',
  namespaced: false,
}

export const storageClassDefinition: ResourceDefinition = {
  plural: 'storageclasses',
  kind: 'StorageClass',
  group: 'storage.k8s.io',
  version: 'v1',
  namespaced: false,
}

export const persistentVolumeDefinition: ResourceDefinition = {
  plural: 'persistentvolumes',
  kind: 'PersistentVolume',
  group: '',
  version: 'v1',
  namespaced: false,
}

export const clusterNetworkPolicyDefinition: ResourceDefinition = {
  plural: 'networkpolicies',
  kind: 'NetworkPolicy',
  group: 'networking.k8s.io',
  version: 'v1',
  namespaced: false,
}

export const clusterPodDefinition: ResourceDefinition = {
  plural: 'pods',
  kind: 'Pod',
  group: '',
  version: 'v1',
  namespaced: false,
}

/**
 * The Cluster object itself, for the edits the dedicated endpoints do not cover:
 * the display name and description are annotations and spec fields, and the
 * platform writes both through the cluster's own record rather than through a new
 * endpoint. Editing goes through the pivot that owns the object, so `context.cluster`
 * is the control cluster, not the cluster being edited.
 */
export const clusterDefinition: ResourceDefinition = {
  plural: 'clusters',
  kind: 'Cluster',
  group: 'cluster.kubecube.io',
  version: 'v1',
  namespaced: false,
}
