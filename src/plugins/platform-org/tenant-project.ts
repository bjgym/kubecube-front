import type { KubeResource } from '@/types/api'
import { projectTenant } from './member-row'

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

/**
 * Projects shown under the project tab. An empty tenant is the explicit
 * “全部租户” choice, not “fall back to the first tenant”: an operator who clears
 * the filter expects to see every project again.
 */
export function projectsForTenant(projects: readonly KubeResource[], tenant: string): KubeResource[] {
  if (!tenant) return [...projects]
  return projects.filter((project) => projectTenant(project) === tenant)
}

/** Report the full cluster/namespace identity, even for identically named spaces. */
export function linkedSpaceNames(
  rows: readonly { tenant: string; project: string; cluster: string; namespace: string; unmanaged: boolean; level: string }[],
  tenant: string,
  project?: string,
) {
  if (!tenant) return []
  return [
    ...new Set(
      rows
        .filter(
          (row) =>
            !row.unmanaged &&
            (!row.level || row.level === 'space') &&
            row.tenant === tenant &&
            (!project || row.project === project) &&
            row.namespace &&
            row.cluster,
        )
        .map((row) => row.cluster + '/' + row.namespace),
    ),
  ].sort()
}
