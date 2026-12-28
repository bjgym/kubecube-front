import type { AgentEnvContext } from './context'
import type { ApplicationBlueprint, BuildInput, BuildRequest, PipelineRun, SealRequest, VersionInputs } from './types'

export function canBuildVersion(context: AgentEnvContext, app: Pick<ApplicationBlueprint, 'created_by'>) {
  return !context.restricted && (context.platformAdmin || Boolean(context.currentUser && context.currentUser === app.created_by))
}

export function buildRequest(inputs: VersionInputs, eventKey: string, entries: BuildInput[], partial: boolean): BuildRequest {
  const components: BuildInput[] = []
  for (const [idx, name] of inputs.components.entries()) {
    const row = entries[idx]
    const commit = row?.commit_sha?.trim().toLowerCase()
    if (!commit && partial) continue
    if (!commit || !/^([a-f0-9]{40}|[a-f0-9]{64})$/.test(commit)) throw new Error(`${name} 需要完整 Git 提交 SHA`)
    const current: BuildInput = { component_name: name, commit_sha: commit }
    const ids = row.evidence_ids ?? []
    const digests = [row.source_sha256, row.suite_sha256, row.patch_sha256].map((v) => v?.trim().toLowerCase())
    if (ids.length || digests.some(Boolean)) {
      if (ids.length < 1 || ids.length > 4 || new Set(ids).size !== ids.length || digests.some((v) => !v || !/^[a-f0-9]{64}$/.test(v))) {
        throw new Error(`${name} 需要 1 至 4 个归档 ID 及源码、套件、补丁三项 SHA-256`)
      }
      current.evidence_ids = ids
      current.source_sha256 = digests[0]
      current.suite_sha256 = digests[1]
      current.patch_sha256 = digests[2]
    }
    components.push(current)
  }
  if (!components.length) throw new Error('至少选择一个组件填写提交 SHA')
  return { blueprint_sha256: inputs.blueprint_sha256, event_key: eventKey, components }
}

export function sealRequest(inputs: VersionInputs, run: PipelineRun, base?: string): SealRequest | undefined {
  if (run.scope !== 'build_only' || run.app_id !== inputs.app_id || run.status !== 'succeeded' || !run.finished_at) return
  const components: SealRequest['components'] = []
  for (const row of run.stages_status ?? []) {
    const name = row.component_name
    if (
      row.kind !== 'component_receipt' ||
      row.status !== 'succeeded' ||
      typeof name !== 'string' ||
      !inputs.components.includes(name) ||
      row.blueprint_sha256 !== inputs.blueprint_sha256 ||
      components.some((v) => v.component_name === name)
    )
      return
    components.push({ component_name: name })
  }
  if (!components.length || (!base && components.length !== inputs.components.length)) return
  return {
    idempotency_key: `console-${run.id}-${base || 'full'}`,
    blueprint_sha256: inputs.blueprint_sha256,
    pipeline_run_id: run.id,
    base_version_id: base,
    components,
  }
}
