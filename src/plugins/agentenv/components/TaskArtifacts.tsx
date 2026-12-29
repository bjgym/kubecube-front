import { msg, useMessage } from '@/shell/i18n/messages'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Select, Tag, message } from 'antd'
import { Download, FilePlus2, RefreshCw, Upload } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { ApiError } from '../domain/api'
import type { AgentEnvContext } from '../domain/context'
import { errorMessage, isVerificationRun } from '../domain/helpers'
import type { E2ERun, RunArtifact, TaskArtifact, TaskArtifactKind } from '../domain/types'
import { toneTagColor } from '@/shell/components/feedback.tsx'
import { Panel, PanelBody, Section } from '@/shell/components/primitives.tsx'
import { formatBytes, formatDate } from '@/utils/format'

const kinds: Record<TaskArtifactKind, string> = {
  get deliverable() {
    return msg('交付成果')
  },
  get input_attachment() {
    return msg('输入附件')
  },
  get e2e_evidence() {
    return msg('测试证据')
  },
}

function archiveError(error: unknown) {
  if (error instanceof ApiError) {
    switch (error.status) {
      case 403:
        return msg('当前账号无权访问这项归档')
      case 404:
        return msg('任务或归档不存在')
      case 409:
        return msg('该任务已有同名文件或文件正在上传，请刷新核对。内容不同时请更名后上传')
      case 410:
        return msg('归档已过期，无法继续使用')
      case 413:
        return msg('文件超过上传限制')
      case 422:
        return error.code === 'SIZE_MISMATCH' ? msg('文件长度不符，请检查原文件后重试') : msg('文件 SHA-256 校验失败，请检查原文件后重试')
      case 503:
        return msg('归档服务尚未启用或暂不可用')
    }
  }
  return errorMessage(error)
}

function ArtifactUpload({ context, run, refresh }: { context: AgentEnvContext; run: E2ERun; refresh: () => void }) {
  const [feedback, holder] = message.useMessage()
  const msg = useMessage()
  const [kind, setKind] = useState<TaskArtifactKind>('deliverable')
  const [file, setFile] = useState<File>()
  const picker = useRef<HTMLInputElement>(null)
  const controller = useRef<AbortController | null>(null)
  useEffect(() => () => controller.current?.abort(), [])

  const upload = useMutation({
    retry: false,
    gcTime: 0,
    mutationFn: async (source: File) => {
      const abort = new AbortController()
      controller.current = abort
      return context.api.uploadTaskArtifact(run.env_id, run.id, kind, source, { signal: abort.signal })
    },
    onSuccess: (result) => {
      setFile(undefined)
      refresh()
      void feedback.success(msg('已交付 {{0}}', result.filename))
    },
  })

  return (
    <div className="grid min-w-0 gap-2">
      {holder}
      <div className="flex flex-wrap items-center gap-2">
        <Select
          aria-label={msg('归档类型')}
          value={kind}
          options={Object.entries(kinds).map(([value, label]) => ({ value, label }))}
          disabled={upload.isPending}
          onChange={(value) => {
            setKind(value)
            upload.reset()
          }}
        />
        <input
          type="file"
          aria-label={msg('选择归档文件')}
          className="hidden"
          ref={picker}
          disabled={upload.isPending}
          onChange={(event) => {
            const next = event.target.files?.[0]
            event.target.value = ''
            if (next) {
              setFile(next)
              upload.reset()
            }
          }}
        />
        <Button icon={<FilePlus2 size={14} />} disabled={upload.isPending} onClick={() => picker.current?.click()}>
          {msg('选择文件')}
        </Button>
        {file ? (
          <span className="min-w-0 break-all text-sm">
            {file.name} · {formatBytes(file.size, 'B')}
          </span>
        ) : null}
        <Button
          className="ml-auto"
          type="primary"
          icon={<Upload size={14} />}
          loading={upload.isPending}
          disabled={!file?.size}
          onClick={() => file && upload.mutate(file)}
        >
          {upload.isPending ? msg('归档中') : upload.isError ? msg('重试上传') : msg('上传归档')}
        </Button>
      </div>
      {file?.size === 0 ? <Alert type="warning" showIcon title={msg('文件为空，请重新选择')} /> : null}
      {upload.isError ? <Alert type="error" showIcon title={msg('归档失败')} description={archiveError(upload.error)} /> : null}
    </div>
  )
}

function DownloadArchive({ context, artifact }: { context: AgentEnvContext; artifact: TaskArtifact }) {
  const msg = useMessage()
  return (
    <Button
      className="ml-auto"
      type="link"
      size="small"
      icon={<Download size={13} />}
      href={context.api.taskArtifactUrl(artifact.artifact_id)}
    >
      {msg('下载归档')}
    </Button>
  )
}

function ArchiveRow({ context, artifact }: { context: AgentEnvContext; artifact: TaskArtifact }) {
  const msg = useMessage()
  const delivered = artifact.state === 'delivered'
  return (
    <div className="grid min-w-0 gap-1 border-t border-line-soft pt-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Tag color={toneTagColor(delivered ? 'success' : 'neutral')}>{delivered ? msg('已交付') : msg('已过期')}</Tag>
        <strong className="break-all">{artifact.filename}</strong>
        <span className="text-ink-sub">
          {kinds[artifact.kind]} · {formatBytes(artifact.size_bytes, 'B')}
        </span>
        {delivered ? <DownloadArchive context={context} artifact={artifact} /> : null}
      </div>
      <span className="break-all text-xs text-ink-sub">
        {artifact.run_id} · {artifact.artifact_id} · {msg('{{0}} 到期', formatDate(artifact.expires_at, true))}
      </span>
      <span className="break-all font-mono text-xs text-ink-sub">SHA-256 {artifact.sha256}</span>
    </div>
  )
}

// A verification's evidence comes from the Run. A same-name upload or local
// file cannot replace a missing, expired or mismatched archive receipt.
function VerificationEvidence({ context, file, receipt }: { context: AgentEnvContext; file: RunArtifact; receipt?: TaskArtifact }) {
  const msg = useMessage()
  const origin = (
    <div className="grid min-w-0 gap-1 break-all text-xs text-ink-sub">
      <span>{msg('Pod {{0}} · 验证会话 {{1}}', file.pod || '—', file.session_id || '—')}</span>
      {file.pod_uid ? <span>Pod UID {file.pod_uid}</span> : null}
    </div>
  )
  if (!file.name || file.size === undefined) return origin
  const matched =
    receipt?.kind === 'e2e_evidence' &&
    receipt.filename === file.name &&
    receipt.size_bytes === file.size &&
    file.sha256 &&
    receipt.sha256 === file.sha256
      ? receipt
      : undefined
  const available = matched?.state === 'delivered'
  let status = msg('归档不可用')
  if (!file.artifact_id) status = msg('未归档')
  else if (receipt && !matched) status = msg('回执不一致')
  else if (matched) status = available ? msg('证据已归档') : msg('已过期')
  return (
    <div className="grid min-w-0 gap-1 border-t border-line-soft pt-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Tag color={toneTagColor(available ? 'success' : 'warning')}>{status}</Tag>
        <strong className="break-all">{file.name}</strong>
        <span className="text-ink-sub">{formatBytes(file.size, 'B')}</span>
        {available ? <DownloadArchive context={context} artifact={matched} /> : null}
      </div>
      <div className="grid min-w-0 gap-1 break-all text-xs text-ink-sub">
        <span>
          {msg('归档 ID {{0}}', file.artifact_id || '—')}
          {matched ? ` · ${msg('{{0}} 到期', formatDate(matched.expires_at, true))}` : ''}
        </span>
        {origin}
        <span className="font-mono">{msg('文件 SHA-256 {{0}}', file.sha256 || '—')}</span>
        <span className="font-mono">{msg('源码 SHA-256 {{0}}', file.source_sha256 || '—')}</span>
        <span className="font-mono">{msg('套件 SHA-256 {{0}}', file.suite_sha256 || '—')}</span>
      </div>
    </div>
  )
}

// Deleted environments retain an authorized archive list without depending on a live Run or Pod.
export function TaskArtifacts({ context, envId, run }: { context: AgentEnvContext; envId: string; run?: E2ERun }) {
  const client = useQueryClient()
  const msg = useMessage()
  const { tenant, project, cluster, namespace } = context.scope
  const verification = isVerificationRun(run)
  const prefix = ['agentenv', 'task-artifacts', context.currentUser, tenant, project, cluster, namespace, envId]
  const archives = useQuery({
    queryKey: [...prefix, run?.id, verification ? run?.status : undefined],
    queryFn: ({ signal }) => context.api.listTaskArtifacts(envId, run?.id, { signal }),
    retry: false,
    refetchInterval: 15000,
    gcTime: 0,
  })
  const items = (archives.data?.items ?? []).filter((item) => item.env_id === envId && (!run || item.run_id === run.id))
  const archived = new Set(items.map((item) => item.filename))
  const local = (run?.artifacts ?? []).filter(
    (file): file is RunArtifact & { name: string; size: number } =>
      !!file.name && typeof file.size === 'number' && !archived.has(file.name),
  )
  // The legacy Run URL enforces archive authorization before attempting any local read.
  const unavailable = archives.error instanceof ApiError && archives.error.status === 503
  const showRows = !archives.isLoading && (!archives.isError || unavailable)

  return (
    <Panel>
      <PanelBody>
        <Section
          title={verification ? msg('验证证据') : run ? msg('测试产物') : msg('环境归档')}
          extra={
            <Button size="small" icon={<RefreshCw size={13} />} loading={archives.isFetching} onClick={() => void archives.refetch()}>
              {msg('刷新归档')}
            </Button>
          }
          description={
            verification
              ? msg('证据由验证任务自动生成。仅可下载已核对且未过期的归档。')
              : run
                ? msg('上传文件将绑定当前任务。仅本地保存的产物可能随实例回收而丢失。')
                : msg('该实例已删除，仍可下载有权访问且未过期的归档。')
          }
        >
          <div className="grid min-w-0 gap-3">
            {run && !verification && (!context.currentUser || run.trigger_user === context.currentUser) ? (
              <ArtifactUpload context={context} run={run} refresh={() => void client.invalidateQueries({ queryKey: prefix })} />
            ) : null}
            {archives.isError ? (
              <Alert type="error" showIcon title={msg('归档列表加载失败')} description={archiveError(archives.error)} />
            ) : null}
            {archives.isLoading ? <span className="text-sm text-ink-sub">{msg('正在核对归档记录…')}</span> : null}
            {showRows && verification ? (
              run?.artifacts?.length ? (
                run.artifacts.map((file) => (
                  <VerificationEvidence
                    key={file.artifact_id || file.name || file.pod_uid || file.session_id}
                    context={context}
                    file={file}
                    receipt={!unavailable && file.artifact_id ? items.find((item) => item.artifact_id === file.artifact_id) : undefined}
                  />
                ))
              ) : (
                <span className="text-sm text-ink-sub">{msg('暂无验证证据')}</span>
              )
            ) : null}
            {showRows && !verification ? (
              <>
                {!unavailable && !items.length && !local.length ? <span className="text-sm text-ink-sub">{msg('暂无产物')}</span> : null}
                {!unavailable && items.map((artifact) => <ArchiveRow key={artifact.artifact_id} context={context} artifact={artifact} />)}
                {run &&
                  local.map((artifact) => {
                    const url = context.api.artifactUrl(envId, run.id, artifact.name)
                    return (
                      <div key={artifact.name} className="grid min-w-0 gap-2 border-t border-line-soft pt-3">
                        <div className="flex flex-wrap items-center gap-2 text-sm">
                          <Tag>{unavailable ? msg('归档未核实') : msg('仅本地')}</Tag>
                          <span className="break-all">
                            {artifact.name} · {formatBytes(artifact.size, 'B')}
                          </span>
                          <Button
                            className="ml-auto"
                            type="link"
                            size="small"
                            icon={<Download size={13} />}
                            href={url}
                            download={artifact.name}
                          >
                            {msg('下载产物')}
                          </Button>
                        </div>
                        {!unavailable && /\.(png|jpg|jpeg|webp)$/i.test(artifact.name) ? (
                          <img
                            src={url}
                            alt={artifact.name}
                            className="max-h-96 max-w-full rounded-md border border-line-soft object-contain"
                          />
                        ) : null}
                      </div>
                    )
                  })}
              </>
            ) : null}
          </div>
        </Section>
      </PanelBody>
    </Panel>
  )
}
