import { msg } from '@/shell/i18n/messages'
// Write/deletion outcome states (implementation plan §8.4). The HTTP status never decides
// what happened: the response body says it, and the UI renders that machine state verbatim.
// `unknown` must never be presented as success or as "not written".
import { asRecord } from './normalize'
import { writeBlockReasons } from './coverage'
import { formatPortRange } from './format'
import { classifyFailure } from './reasons'
import { nodeId } from './paths'
import type {
  ConnectivityPorts,
  DiagnosisSeed,
  ExternalCIDRChange,
  ImpactDiff,
  ImpactRequest,
  ImpactResponse,
  Operation,
  PortRange,
  WriteResponse,
  WriteState,
} from './types'

/** A missing side of an external IP change is an empty set. All ports has its own sentinel. */
export function externalPortLabel(ports: PortRange[]) {
  if (!ports.length) return msg('无')
  if (ports.some((port) => port.from === 0 && port.to === 65535)) return msg('全部端口')
  return ports.map(formatPortRange).join(msg('、'))
}

function permits(before: PortRange[], after: PortRange[]) {
  const sorted = [...after].sort((a, b) => a.from - b.from)
  return before.every(({ from, to }) => {
    let next = Math.max(1, from)
    for (const range of sorted) {
      if (range.from > next) break
      next = Math.max(next, (range.to ?? range.from) + 1)
      if (next > (to ?? from)) return true
    }
    return false
  })
}

function ranges(entry: ConnectivityPorts) {
  return entry.allPorts ? [{ from: 1, to: 65535 }] : (entry.ports ?? [])
}

function narrowed({ before, after }: { before?: ConnectivityPorts[]; after?: ConnectivityPorts[] }) {
  return before?.some((entry) => {
    const allowed = after?.filter((item) => item.protocol === '*' || item.protocol === entry.protocol).flatMap(ranges) ?? []
    return !permits(ranges(entry), allowed)
  })
}

// The analyzer splits one peer across protocols. Compare both sides together
// so replacing a TCP grant with all protocols is recognized as an expansion.
export function externalChanges(rows: ExternalCIDRChange[]) {
  type Group = Pick<ExternalCIDRChange, 'workload' | 'direction' | 'hostNetwork' | 'cidrs'> & {
    key: string
    before: ConnectivityPorts[]
    after: ConnectivityPorts[]
  }
  const groups = new Map<string, Group>()
  for (const { workload, direction, hostNetwork, cidrs, protocol, beforePorts, afterPorts } of rows) {
    const key = JSON.stringify([nodeId(workload), direction, hostNetwork, [...cidrs].sort()])
    let group = groups.get(key)
    if (!group) {
      group = { key, workload, direction, hostNetwork, cidrs, before: [], after: [] }
      groups.set(key, group)
    }
    const grant = (ports: PortRange[]) => ({
      protocol,
      ports,
      allPorts: ports.some(({ from, to }) => from === 0 && to === 65535),
    })
    if (beforePorts.length) group.before.push(grant(beforePorts))
    if (afterPorts.length) group.after.push(grant(afterPorts))
  }
  return [...groups.values()]
}

export function interruptionCount(diff: ImpactDiff) {
  return (
    diff.removed.length +
    diff.changed.filter((change) => !change.before?.length || narrowed(change)).length +
    diff.intraWorkload.filter(narrowed).length +
    externalChanges(diff.externalCidrs.removed).length +
    externalChanges(diff.externalCidrs.changed).filter(narrowed).length
  )
}

// The diff contains changed pairs only. A missing pair cannot establish a verdict.
export function reviewedPath(diff: ImpactDiff, seed: DiagnosisSeed) {
  const { from, to, port, protocol } = seed
  if (!from || !to || !protocol || !port || !/^\d+$/.test(port)) return
  const src = nodeId(from)
  const dst = nodeId(to)
  const row =
    src === dst
      ? diff.intraWorkload.find((pair) => nodeId(pair.workload) === src)
      : [...diff.added, ...diff.removed, ...diff.changed].find((pair) => nodeId(pair.src) === src && nodeId(pair.dst) === dst)
  if (!row) return
  const permitted = (entries?: ConnectivityPorts[]) =>
    !!entries?.some(
      (entry) =>
        (entry.protocol === '*' || entry.protocol === protocol) &&
        ranges(entry).some((range) => Number(port) >= range.from && Number(port) <= (range.to ?? range.from)),
    )
  return { before: permitted(row.before), after: permitted(row.after) }
}

/** Check the identity echoed by a successful preview. The server rechecks it on submission. */
export function previewBlockReasons(preview: ImpactResponse, request: ImpactRequest): string[] {
  const reasons = writeBlockReasons(preview.coverage, preview.admission)
  const matches = (obj: Record<string, unknown> | null) => {
    const meta = asRecord(obj?.metadata)
    return meta.name === request.target.name && meta.namespace === request.target.namespace
  }
  const { operation } = request
  if (!preview.candidateDigest || !preview.effectiveCandidateDigest || !preview.semanticInputDigest || !preview.impactDigest)
    reasons.push(msg('预览缺少必要摘要，请重新预览。'))
  if (operation !== 'delete' && (!preview.commitObjectDigest || !matches(preview.commitObject)))
    reasons.push(msg('预览缺少完整提交对象或对象与目标不一致。'))
  if (
    operation !== 'create' &&
    (!preview.targetObjectDigest ||
      !matches(preview.targetObject) ||
      !preview.targetUID ||
      !preview.targetResourceVersion ||
      preview.targetUID !== request.editorTargetUID ||
      preview.targetResourceVersion !== request.editorTargetResourceVersion)
  ) {
    reasons.push(msg('预览没有匹配的变更前对象和版本，请重新读取策略。'))
  }
  return reasons
}

export type WriteTone = 'success' | 'warning' | 'danger' | 'info'

export interface WriteOutcome {
  /** The state the response reports. */
  writeState: WriteState
  deletionState: WriteResponse['deletionState']
  tone: WriteTone
  title: string
  message: string
  /** The object may exist even though the outcome is not confirmed: verify before acting. */
  mustVerify: boolean
  /** A plain retry is unsafe; only a fresh preview and confirmation may follow. */
  retryUnsafe: boolean
}

export function describeWriteOutcome(response: WriteResponse, operation: Operation): WriteOutcome {
  const base = {
    writeState: response.writeState,
    deletionState: response.deletionState,
    mustVerify: false,
    retryUnsafe: false,
  }
  if (response.writeState === 'not-written') {
    const reason = typeof response.details.reason === 'string' ? classifyFailure(response.details) : undefined
    return { ...base, tone: 'danger', title: msg('未写入'), message: reason?.message || msg('服务端明确拒绝本次变更。') }
  }
  if (operation === 'delete') {
    if (response.writeState !== 'written' || !['deleted', 'deletion-accepted'].includes(response.deletionState))
      return {
        ...base,
        tone: 'danger',
        title: msg('删除结果未知'),
        message: msg('无法确认删除是否完成，请刷新列表并读取目标对象确认。'),
        mustVerify: true,
        retryUnsafe: true,
      }
    switch (response.deletionState) {
      case 'deleted':
        return {
          ...base,
          tone: 'success',
          title: msg('目标已删除'),
          message: msg('已通过读取确认目标对象不存在。'),
        }
      case 'deletion-accepted':
        return {
          ...base,
          tone: 'info',
          title: msg('删除已受理'),
          message: msg('删除请求已受理，但对象仍有 finalizer 或删除标记，当前仍然存在，请稍后确认。'),
          mustVerify: true,
        }
    }
  }
  switch (response.writeState) {
    case 'written':
      return {
        ...base,
        tone: 'success',
        title: msg('已写入'),
        message: msg('对象已按预览的有效对象写入，可重新读取列表确认。'),
      }
    case 'written-with-difference':
      return {
        ...base,
        tone: 'warning',
        title: msg('已写入，但与预览存在差异'),
        message: msg('请求已经持久化，但服务端返回的对象与预览的有效对象不一致，请立即检查目标对象并人工确认。'),
        mustVerify: true,
        retryUnsafe: true,
      }
    case 'unknown':
      return {
        ...base,
        tone: 'danger',
        title: msg('写入结果未知'),
        message: msg('请求可能已经到达服务端，但无法确认结果。不要重复提交，请先读取目标对象确认当前状态。'),
        mustVerify: true,
        retryUnsafe: true,
      }
  }
}

/** The object may exist; every "unknown"/"difference" state needs a manual read first. */
export function needsVerification(outcome: WriteOutcome): boolean {
  return outcome.mustVerify
}

/** Whether the operator can immediately preview again from the editor. */
export function canPreviewAgain(outcome: WriteOutcome): boolean {
  return !outcome.mustVerify && !outcome.retryUnsafe && outcome.writeState === 'not-written' && outcome.deletionState !== 'deleted'
}

/** The write result ids only exist for confirmed persistent writes (§8.4). */
export function hasWriteResultIds(response: WriteResponse): boolean {
  return Boolean(response.writeResultUID && response.writeResultResourceVersion)
}
