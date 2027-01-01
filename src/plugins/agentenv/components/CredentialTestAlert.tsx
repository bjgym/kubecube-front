import { Alert } from 'antd'
import { msg } from '@/shell/i18n/messages'
import type { CredentialTestResult } from '../domain/types'

export function sanitizeCredentialTestText(text?: string): string {
  const value = Array.from(text ?? '')
    .map((char) => {
      const code = char.charCodeAt(0)
      return code < 32 || code === 127 ? ' ' : char
    })
    .join('')
    .trim()
  if (!value) return ''
  return value.replace(/(\b[a-z][a-z0-9+.-]*:\/\/)([^/\s@]+)@/gi, '$1***@').replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1***')
}

export function CredentialTestAlert({ result }: { result: CredentialTestResult }) {
  const message = sanitizeCredentialTestText(result.message)
  const warning = sanitizeCredentialTestText(result.warning)
  const status = sanitizeCredentialTestText(result.status)
  const code = sanitizeCredentialTestText(result.code)
  const type = !result.ok ? 'error' : warning ? 'warning' : 'success'
  const title = message || (result.ok ? msg('连通性测试通过') : msg('连通性测试失败'))
  const meta = [
    status ? `${msg('状态')}：${status}` : '',
    code ? `${msg('错误码')}：${code}` : '',
    typeof result.duration_ms === 'number' ? `${msg('耗时')}：${result.duration_ms} ms` : '',
  ]
    .filter(Boolean)
    .join(' · ')
  const description =
    warning || meta ? (
      <div className="grid gap-1">
        {warning ? <div>{warning}</div> : null}
        {meta ? <div>{meta}</div> : null}
      </div>
    ) : undefined
  return <Alert type={type} showIcon title={title} description={description} data-test="credential-test-result" />
}
