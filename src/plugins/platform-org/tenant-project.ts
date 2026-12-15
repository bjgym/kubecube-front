import type { KubeResource } from '@/types/api'

export interface ProjectCreateInput {
  name: string
  tenant: string
  displayName: string
  description?: string
}

/**
 * Builds the Project the create form sends.
 *
 * ProjectSpec.description is optional but has MinLength=1 when present, so a
 * form left empty must omit it rather than send "". Keep that rule here so the
 * behaviour can be tested without mounting the page.
 */
export function projectCreateResource(input: ProjectCreateInput): KubeResource {
  const description = (input.description || '').trim()
  return {
    apiVersion: 'tenant.kubecube.io/v1',
    kind: 'Project',
    metadata: {
      name: input.name.trim(),
      labels: { 'kubecube.io/tenant': input.tenant.trim() },
    },
    spec: {
      displayName: input.displayName.trim(),
      ...(description ? { description } : {}),
    },
  }
}
