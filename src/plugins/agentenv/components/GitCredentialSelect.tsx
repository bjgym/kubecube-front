import { Alert, Button, Form, Select, message as antdMessage } from 'antd'
import type { FormInstance } from 'antd'
import { RefreshCw } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useMessage } from '@/shell/i18n/messages'
import { errorMessage, gitRepoHost, gitRepoProtocol, sortGitCredentialsForRepo, type GitRepoProtocol } from '../domain/helpers'
import type { CredentialTestResult, IntegrationCredential } from '../domain/types'
import { CredentialTestAlert, sanitizeCredentialTestText } from './CredentialTestAlert'

export interface GitCredentialSelectProps {
  form: FormInstance
  credentialName: (string | number)[]
  repoUrlName: (string | number)[]
  pathPrefix?: (string | number)[]
  credentials: IntegrationCredential[]
  tenant?: string
  loading?: boolean
  refreshing?: boolean
  credentialsError?: unknown
  onRefresh: () => void
  onOpenCredentials?: () => void
  onTest: (id: number, repoUrl: string) => Promise<CredentialTestResult>
  legacySecret?: string
}

function normalizeHost(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

export function GitCredentialSelect({
  form,
  credentialName,
  repoUrlName,
  pathPrefix,
  credentials,
  tenant,
  loading,
  refreshing,
  credentialsError,
  onRefresh,
  onOpenCredentials,
  onTest,
  legacySecret,
}: GitCredentialSelectProps) {
  const msg = useMessage()
  const [messageApi, contextHolder] = antdMessage.useMessage()
  const credentialPath = useMemo(() => [...(pathPrefix ?? []), ...credentialName], [pathPrefix, credentialName])
  const repoUrlPath = useMemo(() => [...(pathPrefix ?? []), ...repoUrlName], [pathPrefix, repoUrlName])
  const repoUrl = Form.useWatch(repoUrlPath, form) as string | undefined
  const selectedId = Form.useWatch(credentialPath, form) as number | undefined
  const protocol = gitRepoProtocol(repoUrl)
  const knownProtocol = useRef<GitRepoProtocol | undefined>(protocol === 'unknown' ? undefined : protocol)
  const [testing, setTesting] = useState(false)
  const [testOutcome, setTestOutcome] = useState<{ key: string; result?: CredentialTestResult; error?: string }>()

  useEffect(() => {
    if (protocol === 'unknown') return
    const previous = knownProtocol.current
    knownProtocol.current = protocol
    if (!previous || previous === protocol || !selectedId) return
    form.setFieldValue(credentialPath, undefined)
    void messageApi.info(msg('仓库协议已变更，已清空不匹配的凭据'))
  }, [protocol, selectedId, credentialPath, form, messageApi, msg])

  const testKey = `${selectedId ?? ''}\u0000${repoUrl ?? ''}`
  const visibleOutcome = testOutcome?.key === testKey ? testOutcome : undefined
  const testResult = visibleOutcome?.result
  const testError = visibleOutcome?.error ?? ''

  const scopedCredentials = useMemo(
    () => credentials.filter((cred) => cred.scope === 'platform' || cred.tenant === tenant),
    [credentials, tenant],
  )
  const matched = useMemo(() => sortGitCredentialsForRepo(scopedCredentials, repoUrl), [scopedCredentials, repoUrl])
  const repoHost = gitRepoHost(repoUrl)
  const optionLabel = (cred: IntegrationCredential): string => {
    const host = normalizeHost(cred.metadata?.host)
    const base = host ? `${cred.name} · ${host}` : cred.name
    const matchedHost = Boolean(repoHost && host && gitRepoHost(host) === repoHost)
    return matchedHost ? msg('{{0}}（匹配）', base) : base
  }
  const options = matched.map((cred) => ({ value: cred.id, label: optionLabel(cred) }))
  if (selectedId && !options.some((option) => option.value === selectedId)) {
    const selectedCredential = credentials.find((cred) => cred.id === selectedId)
    options.unshift({
      value: selectedId,
      label: selectedCredential ? optionLabel(selectedCredential) : msg('凭据 #{{0}}', selectedId),
    })
  }

  const label =
    protocol === 'https' ? msg('Git HTTPS 凭据（可选）') : protocol === 'ssh' ? msg('Git SSH 凭据（可选）') : msg('Git 凭据（可选）')
  const placeholder =
    protocol === 'unknown' ? msg('请先填写仓库地址以自动匹配协议（公开仓库可留空）') : msg('选择协议匹配的集成凭据（公开仓库可留空）')
  const canTest = Boolean(repoUrl?.trim() && selectedId)

  const runTest = async () => {
    const url = repoUrl?.trim()
    if (!url || !selectedId || testing) return
    const key = testKey
    setTesting(true)
    setTestOutcome(undefined)
    try {
      setTestOutcome({ key, result: await onTest(selectedId, url) })
    } catch (error) {
      setTestOutcome({ key, error: errorMessage(error) })
    } finally {
      setTesting(false)
    }
  }

  const openCredentials =
    onOpenCredentials ??
    (() => {
      if (typeof window !== 'undefined') window.location.assign(`/control/agentenv/credentials${window.location.search}`)
    })

  return (
    <div className="grid min-w-0 gap-1" data-testid="git-credential-select">
      {contextHolder}
      <Form.Item label={label} name={credentialName}>
        <Select
          allowClear
          showSearch
          optionFilterProp="label"
          disabled={protocol === 'unknown'}
          loading={Boolean(loading || refreshing)}
          placeholder={placeholder}
          options={options}
          notFoundContent={protocol === 'unknown' ? undefined : msg('没有与仓库协议匹配的凭据，可前往凭据中心新建')}
        />
      </Form.Item>
      {protocol === 'ssh' ? (
        <div className="text-xs text-ink-weak">{msg('SSH 拉取需在凭据中心配置私钥；未填 known_hosts 将默认使用 accept-new。')}</div>
      ) : null}
      {legacySecret && !selectedId ? (
        <Alert type="info" showIcon title={msg('旧版模板曾引用 K8s Secret「{{0}}」，保存后建议改用集成凭据。', legacySecret)} />
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="small" loading={testing} disabled={!canTest} onClick={() => void runTest()}>
          {msg('测试连接')}
        </Button>
        <Button size="small" icon={<RefreshCw size={13} />} loading={refreshing} onClick={onRefresh}>
          {msg('刷新')}
        </Button>
        <Button size="small" type="link" onClick={openCredentials}>
          {msg('去新建凭据')}
        </Button>
      </div>
      {credentialsError ? (
        <Alert type="warning" showIcon title={msg('集成凭据加载失败')} description={errorMessage(credentialsError)} />
      ) : null}
      {testError ? <Alert type="error" showIcon title={msg('测试连接失败')} description={sanitizeCredentialTestText(testError)} /> : null}
      {testResult ? <CredentialTestAlert result={testResult} /> : null}
    </div>
  )
}
