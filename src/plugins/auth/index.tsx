import type { Context, Plugin } from '@deepseek-ai/cordis'
import { Alert, Button, Divider, Form, Input, Modal, Space, Typography, message } from 'antd'
import { KeyRound, LockKeyhole, LogIn, ShieldCheck, UserRound } from 'lucide-react'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { strongPassword, passwordRule } from '@/domain/login-password'
import { useTranslation } from 'react-i18next'
import { authApi, userApi } from '@/api/auth'
import { brandName } from '@/utils/brand'
import { isSafeInternalPath } from '@/utils/last-location'
import { resolveLoginDestination, storedLocationPath } from '@/utils/login-destination'
import { storage } from '@/utils/storage'
import './login.css'

interface SsoProvider {
  key: string
  name: string
  config: Record<string, string>
}

interface LoginFormValues {
  name: string
  password: string
}

interface ResetPasswordValues {
  userName: string
  originPassword: string
  newPassword: string
  confirmPassword: string
}

function parseSsoBlock(block: string): Record<string, string> {
  const result: Record<string, string> = {}
  for (const rawLine of block.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const separator = line.indexOf(':')
    if (separator < 1) continue
    const key = line.slice(0, separator).trim()
    const value = line.slice(separator + 1).trim()
    if (key) result[key] = value.replace(/^(["'])(.*)\1$/, '$2')
  }
  return result
}

async function loadSsoProviders(): Promise<SsoProvider[]> {
  const response = await authApi.ssoConfig()
  const global = response.global ? parseSsoBlock(response.global) : {}
  return Object.entries(response).flatMap(([key, block]) => {
    if (key === 'global') return []
    const config = { ...global, ...parseSsoBlock(block) }
    if (config.enabled !== 'true') return []
    return [
      {
        key,
        name: config.describeName || global.describeName || key,
        config: {
          ...config,
          host: config.host || global.host || '',
        },
      },
    ]
  })
}

function sessionSsoKey(): string {
  try {
    return sessionStorage.getItem('sso') || ''
  } catch {
    return ''
  }
}

function startSso(provider: SsoProvider): void {
  const loginUrl = provider.config.loginUrl
  if (!loginUrl) {
    void message.warning(`${provider.name} 未配置登录地址，请联系平台管理员`)
    return
  }
  try {
    sessionStorage.setItem('sso', provider.key)
  } catch {
    // Storage is optional; the provider still leaves the page.
  }
  window.location.assign(
    loginUrl
      .replaceAll('CLIENT_ID_VALUE', provider.config.clientId || '')
      .replaceAll('SCOPE_VALUE', '')
      .replaceAll('HOST_VALUE', provider.config.host || ''),
  )
}

function nextLocation(query: string): string | null {
  const next = new URLSearchParams(query).get('next') || ''
  if (!next || !isSafeInternalPath(next) || next.split('?', 1)[0]!.startsWith('/login')) return null
  return next
}

async function authenticatedDestination(ctx: Context): Promise<string> {
  try {
    await ctx.scope.initialize()
  } catch {
    // The default path is still useful when scope discovery is temporarily unavailable.
  }
  const scope = ctx.scope.list()
  const fallback = ctx.auth.identities.platformAdmin && scope.namespaces.length === 0 ? '/platform/user/list' : '/namespace'
  // A 401 stores the page the session was interrupted on; the explicit ?next=
  // still wins. Both are checked as internal paths, and the stored value is
  // consumed once so a later login lands on the default page.
  const stored = storedLocationPath(storage)
  const destination = resolveLoginDestination({ next: nextLocation(ctx.router.search), stored, fallback })
  if (stored) storage.remove('lastlocation')
  // The destination replaces the whole login location, query included: without
  // this, `router.replace` keeps the current search (default `preserveQuery`
  // behaviour) and re-attaches the login page's own `?next=`, which would carry
  // the very value the resolver just refused to follow.
  return destination
}

export function LoginPage({ ctx }: { ctx: Context }) {
  const auth = useSyncExternalStore(
    (listener) => ctx.auth.subscribe(listener),
    () => ctx.auth.list(),
  )
  const { i18n } = useTranslation()
  const en = i18n.language?.startsWith('en')
  const [ssoFailed, setSsoFailed] = useState(false)
  const [attempt, retry] = useState(0)
  const [ssoProviders, setSsoProviders] = useState<SsoProvider[]>([])
  const [ssoLoading, setSsoLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [resetOpen, setResetOpen] = useState(false)
  const [resetBusy, setResetBusy] = useState(false)
  const [resetError, setResetError] = useState('')
  const [loginForm] = Form.useForm<LoginFormValues>()
  const [resetForm] = Form.useForm<ResetPasswordValues>()
  const redirecting = useRef(false)

  useEffect(() => {
    let active = true
    void loadSsoProviders()
      .then((providers) => {
        if (!active) return
        setSsoProviders(providers)
        setSsoLoading(false)
      })
      .catch(() => {
        if (active) {
          setSsoFailed(true)
          setSsoLoading(false)
        }
      })
    return () => {
      active = false
    }
  }, [attempt])

  useEffect(() => {
    if (auth.sessionStatus !== 'authenticated' || redirecting.current) return
    redirecting.current = true
    void authenticatedDestination(ctx)
      .then((destination) => ctx.router.replace(destination, { force: true, preserveQuery: false }))
      .finally(() => {
        redirecting.current = false
      })
  }, [auth.sessionStatus, ctx])

  const submit = async ({ name, password }: LoginFormValues) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await ctx.auth.login({ loginType: 'normal', name: name.trim(), password })
    } catch (reason) {
      loginForm.setFieldValue('password', '')
      setError(
        reason instanceof Error
          ? reason.message
          : en
            ? 'Sign-in failed. Check your account and password.'
            : '登录失败，请检查账号和密码后重试',
      )
    } finally {
      setBusy(false)
    }
  }

  const openReset = () => {
    resetForm.setFieldsValue({
      userName: loginForm.getFieldValue('name') || '',
      originPassword: loginForm.getFieldValue('password') || '',
      newPassword: '',
      confirmPassword: '',
    })
    setResetError('')
    setResetOpen(true)
  }

  const submitReset = async () => {
    if (resetBusy) return
    setResetError('')
    let values: ResetPasswordValues
    try {
      values = await resetForm.validateFields()
    } catch {
      return
    }
    setResetBusy(true)
    try {
      await userApi.changePassword({
        userName: values.userName.trim(),
        originPassword: values.originPassword,
        newPassword: values.newPassword,
      })
      loginForm.setFieldsValue({ name: values.userName.trim(), password: '' })
      setResetOpen(false)
      void message.success('密码重置成功，请使用新密码登录')
    } catch (reason) {
      setResetError(reason instanceof Error ? reason.message : '密码重置失败，请核对账号和当前密码')
    } finally {
      setResetBusy(false)
    }
  }

  const search = new URLSearchParams(ctx.router.search)
  const ssoToken = search.get('code') || search.get('ticket') || ''
  useEffect(() => {
    const key = sessionSsoKey()
    if (!ssoToken || !key || ctx.auth.sessionStatus === 'authenticated') return
    void authApi
      .oauth({ token: ssoToken, key, type: key })
      .then((response) => ctx.auth.loginWithResponse(response))
      .catch((reason) => setError(reason instanceof Error ? reason.message : '单点登录验证失败，请重新尝试'))
  }, [ctx, ssoToken])

  return (
    <div className="login-page">
      <main className="login-card" aria-labelledby="login-title">
        <Space align="center" className="mb-7">
          <span className="login-brand-mark" aria-hidden="true">
            K
          </span>
          <span>
            <Typography.Title level={3} className="!my-0 !text-base">
              {brandName()}
            </Typography.Title>
            <Typography.Text type="secondary">{en ? 'Cloud native management platform' : '企业级云原生管理平台'}</Typography.Text>
          </span>
        </Space>

        <div className="mb-6">
          <Typography.Title id="login-title" level={2} className="!mt-0 !mb-1 !text-xl">
            {en ? 'Welcome back' : '欢迎回来'}
          </Typography.Title>
          <Typography.Text type="secondary">
            {en ? 'Sign in to manage your clusters and workspaces.' : '登录后继续管理集群、租户与工作空间。'}
          </Typography.Text>
        </div>

        {auth.signOutReason && (
          <Alert
            type={auth.signOutReason === 'expired' ? 'warning' : 'info'}
            title={
              auth.signOutReason === 'expired'
                ? en
                  ? 'Session expired. Sign in and verify previous changes before retrying.'
                  : '登录已过期，请重新登录并核对原对象状态后再提交。'
                : en
                  ? 'Signed out'
                  : '已主动退出登录'
            }
          />
        )}
        {ssoToken && !sessionSsoKey() && <Alert type="warning" title="单点登录回调缺少提供方，请重新选择登录方式" />}
        {error ? <Alert className="mb-4" type="error" showIcon closable message={error} onClose={() => setError('')} /> : null}

        <Form form={loginForm} layout="vertical" requiredMark={false} className="login-form" onFinish={submit}>
          <Form.Item
            name="name"
            label={en ? 'Account' : '账号'}
            rules={[{ required: true, message: en ? 'Enter your account' : '请输入账号' }]}
          >
            <Input
              autoComplete="username"
              autoFocus
              size="large"
              prefix={<UserRound size={15} />}
              placeholder={en ? 'Enter your account' : '请输入账号'}
              disabled={busy}
            />
          </Form.Item>
          <Form.Item
            name="password"
            label={en ? 'Password' : '密码'}
            rules={[{ required: true, message: en ? 'Enter your password' : '请输入密码' }]}
          >
            <Input.Password
              autoComplete="current-password"
              size="large"
              prefix={<LockKeyhole size={15} />}
              placeholder={en ? 'Enter your password' : '请输入密码'}
              disabled={busy}
            />
          </Form.Item>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
            <Typography.Text type="secondary">{en ? 'Local sign-in' : '普通登录'}</Typography.Text>
            <Button type="link" size="small" disabled={busy} onClick={openReset}>
              {en ? 'Change known password' : '修改已知密码'}
            </Button>
          </div>
          <Button type="primary" htmlType="submit" size="large" block loading={busy} icon={<LogIn size={15} />}>
            {busy ? (en ? 'Signing in…' : '正在登录…') : en ? 'Sign in' : '登录'}
          </Button>
        </Form>

        {ssoFailed && (
          <Alert
            className="mt-3"
            type="warning"
            title={en ? 'SSO settings unavailable' : '单点登录配置暂不可用'}
            action={
              <Button
                onClick={() => {
                  setSsoFailed(false)
                  setSsoLoading(true)
                  retry((a) => a + 1)
                }}
              >
                {en ? 'Retry' : '重试'}
              </Button>
            }
          />
        )}
        {ssoLoading || ssoProviders.length ? (
          <div className="mt-6">
            <Divider plain>{en ? 'Or sign in with' : '或使用以下方式登录'}</Divider>
            {ssoLoading ? (
              <Typography.Text type="secondary">{en ? 'Checking SSO settings…' : '正在检查单点登录配置…'}</Typography.Text>
            ) : (
              <Space orientation="vertical" className="w-full">
                {ssoProviders.map((provider) => (
                  <Button
                    key={provider.key}
                    size="large"
                    block
                    disabled={busy}
                    icon={<ShieldCheck size={15} />}
                    onClick={() => startSso(provider)}
                  >
                    {en ? 'Sign in with ' + provider.name : '使用 ' + provider.name + ' 账号登录'}
                  </Button>
                ))}
              </Space>
            )}
          </div>
        ) : null}

        <p className="mt-6 mb-0 text-center text-xs text-balance text-ink-sub">
          {en ? (
            'Forgot your password? Contact your administrator. Some console features are available in Chinese only.'
          ) : (
            <>
              忘记密码？请联系平台管理员核对账号并重置。
              <span className="block">外部账号请联系身份提供方。</span>
            </>
          )}
        </p>
      </main>

      <Modal
        title="修改已知密码"
        open={resetOpen}
        confirmLoading={resetBusy}
        okText="确认重置"
        cancelText="取消"
        onOk={() => void submitReset()}
        onCancel={() => {
          if (!resetBusy) setResetOpen(false)
        }}
      >
        <Typography.Paragraph type="secondary">请输入当前密码。新密码要求 · {passwordRule}。</Typography.Paragraph>
        {resetError ? <Alert className="mb-4" type="error" showIcon message={resetError} /> : null}
        <Form form={resetForm} layout="vertical" requiredMark={false}>
          <Form.Item name="userName" label="账号" rules={[{ required: true, message: '请输入账号' }]}>
            <Input autoComplete="username" prefix={<UserRound size={14} />} />
          </Form.Item>
          <Form.Item name="originPassword" label="当前密码" rules={[{ required: true, message: '请输入当前密码' }]}>
            <Input.Password autoComplete="current-password" prefix={<KeyRound size={14} />} />
          </Form.Item>
          <Form.Item
            name="newPassword"
            label="新密码"
            dependencies={['originPassword']}
            rules={[
              { required: true, message: '请输入新密码' },
              ({ getFieldValue }) => ({
                validator: (_rule, value: string) => {
                  const invalid = strongPassword(value || '')
                  if (invalid) return Promise.reject(new Error(invalid))
                  if (value === getFieldValue('originPassword')) return Promise.reject(new Error('新密码不能与当前密码相同'))
                  return Promise.resolve()
                },
              }),
            ]}
          >
            <Input.Password autoComplete="new-password" prefix={<LockKeyhole size={14} />} maxLength={20} />
          </Form.Item>
          <Form.Item
            name="confirmPassword"
            label="确认新密码"
            dependencies={['newPassword']}
            rules={[
              { required: true, message: '请再次输入新密码' },
              ({ getFieldValue }) => ({
                validator: (_rule, value: string) =>
                  value === getFieldValue('newPassword') ? Promise.resolve() : Promise.reject(new Error('两次输入的新密码不一致')),
              }),
            ]}
          >
            <Input.Password autoComplete="new-password" prefix={<LockKeyhole size={14} />} maxLength={20} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  )
}

export const authPlugin: Plugin.Object<void> = {
  name: 'kubecube-auth',
  inject: ['ui', 'auth', 'router', 'scope'],
  apply(ctx: Context) {
    ctx.ui.place('page', {
      id: 'auth-login',
      order: -100,
      path: '/login',
      label: '登录',
      layout: 'bare',
      component: () => <LoginPage ctx={ctx} />,
    })
  },
}
