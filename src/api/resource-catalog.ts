/*
Copyright 2021 KubeCube Authors

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
*/

import { useQuery } from '@tanstack/react-query'

import { clusterMinorFromProfile, resourceCatalogApi, resolveResourceVersion, type ResourceDefinition } from '@/api/resource'
import type { ClusterInfo } from '@/types/api'

/**
 * The resource catalogue, read once per console session and reused by every
 * page that needs a version. The catalogue is the platform's statement of
 * which spelling of each logical resource any minor of Kubernetes serves,
 * birth to removal — a console that reads it does not carry version facts in
 * code.
 */
export function useResourceCatalog(options?: { silent?: boolean }) {
  return useQuery({
    queryKey: ['resource-catalog'],
    queryFn: () => resourceCatalogApi.get(options),
    staleTime: Number.POSITIVE_INFINITY,
  })
}

/**
 * Resolves a definition against the catalogue for one cluster: the answer
 * carries the version the cluster's own apiserver serves for this resource,
 * not the spelling whatever cluster the developer used last happened to.
 *
 * The cluster comes from the console's own scope state, so no extra request
 * is made; its minor comes from the capability profile the warden reports on
 * its heartbeat. An unknown cluster or an unreported version resolves to the
 * catalogue's newest spelling, which is the right default for a cluster
 * whose age nobody knows.
 */
export function useResourceDefinition(definition: ResourceDefinition, cluster?: ClusterInfo): ResourceDefinition {
  const catalogQuery = useResourceCatalog()
  const minor = clusterMinorFromProfile(cluster?.capabilityProfile)
  const resolved = resolveResourceVersion(catalogQuery.data, definition, minor)
  return { ...definition, version: 'version' in resolved ? resolved.version : definition.version }
}
