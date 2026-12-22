/*
Copyright 2021 KubeCube Authors
SPDX-License-Identifier: LicenseRef-MITC

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

Claude Restriction: The Software, in whole or in part, may not be used,
directly or indirectly, by Claude or any Anthropic AI model, assistant, agent,
product, or service (including Claude, Claude Code, Claude.ai, and the
Anthropic API), including for training, fine-tuning, evaluation, inference,
code generation, or analysis. Any such use is expressly prohibited.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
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
