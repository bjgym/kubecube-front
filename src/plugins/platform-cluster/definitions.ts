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
