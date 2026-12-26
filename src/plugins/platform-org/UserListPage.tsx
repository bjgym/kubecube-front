import { useConsoleDraft, dismissDraft } from '@/domain/console-draft'
import type { Context } from '@deepseek-ai/cordis'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Dropdown, Form, Input, Modal, Space, Table, Typography, Upload, message } from 'antd'
import type { MenuProps, TableColumnsType, UploadFile } from 'antd'
import { Download, MoreHorizontal, Plus, RefreshCw, Search, Upload as UploadIcon, UserRound } from 'lucide-react'
import { useState } from 'react'
import { validImportHeader, importReport } from '@/domain/user-import'
import { passwordRule } from '@/domain/login-password'
import { userApi } from '@/api/auth'
import { PageHeader } from '@/shell/components/PageHeader'
import { EmptyState, ErrorState, StatusBadge } from '@/shell/components/feedback.tsx'
import { Panel, PanelToolbar } from '@/shell/components/primitives.tsx'
import { useCompactLayout } from '@/shell/use-media-query'
import type { KubeResource } from '@/types/api'
import { formatDate } from '@/utils/format'
import { record, userFacingError } from '../shared'
import { accountIssue, loginTypeLabel, passwordIssue, userEnabled, userField, userName } from './user-row'

interface UserFormValues {
  name: string
  displayName: string
  password?: string
  email?: string
  phone?: string
}

interface ImportResult {
  successCount: number
  failedCount: number
  failedMessageList: string[]
}

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 0)
}

export function UserListPage({ ctx }: { ctx: Context }) {
  const en = ctx.i18n.locale === 'en'
  const prepared = useConsoleDraft('platform_user', { area: 'user' })
  const compact = useCompactLayout(560)
  const hideLoginTime = useCompactLayout(660)
  const hideContact = useCompactLayout(880)
  const hideLoginDetails = useCompactLayout(1060)
  const queryClient = useQueryClient()
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [pagination, setPagination] = useState({ pageNum: 1, pageSize: 10 })
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<KubeResource>()
  const [importOpen, setImportOpen] = useState(false)
  const [importFile, setImportFile] = useState<UploadFile>()
  const [importResult, setImportResult] = useState<ImportResult>()
  const [form] = Form.useForm<UserFormValues>()
  const [resetTarget, setResetTarget] = useState<KubeResource>()
  const [resetForm] = Form.useForm<{ password: string; confirm: string }>()
  const usersQuery = useQuery({
    queryKey: ['platform-users', search, pagination.pageNum, pagination.pageSize],
    queryFn: () =>
      userApi.list({
        query: search || undefined,
        selector: search ? `metadata.name~${search}` : undefined,
        pageNum: pagination.pageNum,
        pageSize: pagination.pageSize,
      }),
    placeholderData: keepPreviousData,
  })

  const saveMutation = useMutation({
    mutationFn: async (values: UserFormValues) => {
      const spec = {
        displayName: values.displayName.trim(),
        email: values.email?.trim() || '',
        phone: values.phone?.trim() || '',
      }
      if (editing) return userApi.update(userName(editing), { spec })
      return userApi.create({
        metadata: { name: values.name.trim() },
        spec: { ...spec, password: values.password, state: 'normal', loginType: 'normal' },
      })
    },
    onSuccess: async () => {
      void message.success(editing ? (en ? 'Account updated' : '用户信息已更新') : en ? 'Account created' : '用户创建成功')
      setFormOpen(false)
      setEditing(undefined)
      form.resetFields()
      await queryClient.invalidateQueries({ queryKey: ['platform-users'] })
    },
  })

  const statusMutation = useMutation({
    mutationFn: (user: KubeResource) => userApi.update(userName(user), { spec: { state: userEnabled(user) ? 'forbidden' : 'normal' } }),
    onSuccess: async (_result, user) => {
      void message.success(`用户 ${userName(user)} 已${userEnabled(user) ? '禁用' : '启用'}`)
      await queryClient.invalidateQueries({ queryKey: ['platform-users'] })
    },
  })

  const resetMutation = useMutation({
    mutationFn: ({ user, password }: { user: KubeResource; password: string }) => userApi.update(userName(user), { spec: { password } }),
    onSuccess: async (_result, { user }) => {
      void message.success(`用户 ${userName(user)} 的密码已重置`)
      setResetTarget(undefined)
      resetForm.resetFields()
    },
  })

  const importMutation = useMutation({
    mutationFn: async () => {
      if (!importFile?.originFileObj) throw new Error('请选择 CSV 文件')
      const header = (await importFile.originFileObj.slice(0, 1024).text()).split(/[\r\n]/)[0] || ''
      if (!validImportHeader(header)) throw new Error('CSV 表头或列顺序不符，请按模板调整后重试')
      const body = new globalThis.FormData()
      body.append('userInfoFile', importFile.originFileObj)
      return userApi.importUsers(body)
    },
    onError: (err) => {
      void message.error(userFacingError(err))
    },
    onSuccess: async (response) => {
      const data = record(response)
      const result = {
        successCount: Number(data.successCount || 0),
        failedCount: Number(data.failedCount || 0),
        failedMessageList: Array.isArray(data.failedMessageList) ? data.failedMessageList.map(String) : [],
      }
      setImportResult(result)
      void (result.failedCount ? message.warning('导入完成，但存在失败记录') : message.success('用户导入完成'))
      await queryClient.invalidateQueries({ queryKey: ['platform-users'] })
    },
  })

  const openCreate = () => {
    setEditing(undefined)
    form.resetFields()
    setFormOpen(true)
  }

  const openEdit = (user: KubeResource) => {
    setEditing(user)
    form.setFieldsValue({
      name: userName(user),
      displayName: userField(user, 'displayName'),
      email: userField(user, 'email'),
      phone: userField(user, 'phone'),
    })
    setFormOpen(true)
  }

  const rowMenu = (user: KubeResource): MenuProps['items'] => [
    {
      key: 'password',
      label:
        loginTypeLabel(userField(user, 'loginType')) === '本地'
          ? '重置密码'
          : '在 ' + loginTypeLabel(userField(user, 'loginType')) + ' 身份提供方管理密码',
      disabled: loginTypeLabel(userField(user, 'loginType')) !== '本地',
      onClick: () => {
        resetForm.resetFields()
        setResetTarget(user)
      },
    },
    {
      key: 'status',
      label: userEnabled(user) ? '禁用账号' : '启用账号',
      onClick: () => {
        const disabling = userEnabled(user)
        Modal.confirm({
          title: disabling ? '禁用用户' : '启用用户',
          content:
            '账号 ' +
            userName(user) +
            (disabling ? ' 将无法登录，并失去全部租户、项目与平台权限。' : ' 将恢复登录，重新获得当前绑定的全部租户、项目和平台权限。') +
            '确认继续吗？',
          okText: disabling ? '确认禁用' : '确认启用',
          okButtonProps: { danger: disabling },
          cancelText: en ? 'Cancel' : '取消',
          onOk: () => statusMutation.mutateAsync(user),
        })
      },
    },
  ]

  const rows = usersQuery.data?.items || []
  const total = usersQuery.data?.total ?? rows.length
  const failedWithoutData = usersQuery.isError && !usersQuery.data
  const clearSearch = () => {
    setSearchInput('')
    setSearch('')
    setPagination((current) => ({ ...current, pageNum: 1 }))
  }
  const status = (user: KubeResource) => (
    <StatusBadge status={userEnabled(user) ? 'enabled' : 'forbidden'}>
      {userEnabled(user) ? (en ? 'Enabled' : '启用') : en ? 'Disabled' : '禁用'}
    </StatusBadge>
  )
  const actions = (user: KubeResource) => (
    <Space size={0}>
      <Button type="link" size={compact ? 'middle' : 'small'} onClick={() => openEdit(user)}>
        {en ? 'Edit' : '编辑'}
      </Button>
      <Dropdown menu={{ items: rowMenu(user) }} trigger={['click']}>
        <Button
          type="text"
          size={compact ? 'large' : 'small'}
          aria-label={`${userName(user)} 更多操作`}
          icon={<MoreHorizontal size={compact ? 18 : 15} />}
        />
      </Dropdown>
    </Space>
  )
  const columns: TableColumnsType<KubeResource> = [
    {
      title: en ? 'Account' : '登录账号',
      key: 'name',
      width: compact ? undefined : 260,
      render: (_value, user) => {
        const displayName = userField(user, 'displayName')
        const email = userField(user, 'email')
        return (
          <div className="grid min-w-0 gap-1">
            <div className="flex min-w-0 items-center gap-2.5">
              {!compact && (
                <span className="grid size-8 shrink-0 place-items-center rounded-md bg-brand-soft text-brand-deep">
                  {displayName.slice(0, 1) || <UserRound size={14} />}
                </span>
              )}
              <div className="min-w-0">
                <div className="flex flex-wrap items-baseline gap-x-2 [overflow-wrap:anywhere]">
                  <strong>{userName(user)}</strong>
                  {displayName && displayName !== userName(user) && <span>{displayName}</span>}
                </div>
                {email && (
                  <Typography.Text
                    ellipsis={{ tooltip: { title: email, trigger: ['hover', 'click'] } }}
                    className="!block !text-xs !text-ink-weak"
                  >
                    {email}
                  </Typography.Text>
                )}
              </div>
            </div>
            {compact && (
              <div className="flex flex-wrap items-center justify-between gap-1">
                {status(user)}
                {actions(user)}
              </div>
            )}
          </div>
        )
      },
    },
    {
      title: en ? 'Phone' : '联系电话',
      key: 'phone',
      width: 136,
      hidden: hideContact,
      render: (_value, user) => userField(user, 'phone') || '—',
    },
    { title: en ? 'Status' : '状态', key: 'state', width: 88, hidden: compact, render: (_value, user) => status(user) },
    {
      title: en ? 'Sign-in method' : '登录类型',
      key: 'loginType',
      width: 100,
      hidden: hideContact,
      render: (_value, user) =>
        en && loginTypeLabel(userField(user, 'loginType')) === '本地' ? 'Local' : loginTypeLabel(userField(user, 'loginType')),
    },
    {
      title: en ? 'Last IP' : '上次登录 IP',
      key: 'lastLoginIP',
      width: 146,
      hidden: hideLoginDetails || !usersQuery.data?.items.some((user) => userField(user, 'lastLoginIP')),
      render: (_value, user) => userField(user, 'lastLoginIP') || '—',
    },
    {
      title: en ? 'Last sign-in' : '上次登录',
      key: 'lastLoginTime',
      width: 164,
      hidden: hideLoginTime,
      render: (_value, user) => formatDate(userField(user, 'lastLoginTime')),
    },
    { title: en ? 'Actions' : '操作', key: 'actions', width: 124, hidden: compact, render: (_value, user) => actions(user) },
  ]

  const downloadFile = async (loader: () => Promise<{ data: Blob }>, filename: string) => {
    try {
      const response = await loader()
      download(response.data, filename)
      void message.success('下载已开始')
    } catch {
      // The request layer reports the failure.
    }
  }

  return (
    <div>
      <PageHeader
        breadcrumbs={[en ? 'Platform' : '平台治理', en ? 'Organization' : '组织管理']}
        title={en ? 'Users' : '用户管理'}
        description={en ? 'Manage platform accounts, contact details and status.' : '维护平台登录账号、联系方式与账号状态。'}
        actions={
          <>
            {compact ? (
              <Dropdown
                trigger={['click']}
                menu={{
                  items: [
                    {
                      key: 'import',
                      label: en ? 'Import users' : '批量导入',
                      icon: <UploadIcon size={14} />,
                      onClick: () => setImportOpen(true),
                    },
                    {
                      key: 'download',
                      label: en ? 'Download KubeConfig' : '下载 KubeConfig',
                      icon: <Download size={14} />,
                      onClick: () => void downloadFile(userApi.downloadKubeconfigs, 'kubeconfigs.zip'),
                    },
                  ],
                }}
              >
                <Button aria-label="导入和下载" icon={<MoreHorizontal size={18} />} />
              </Dropdown>
            ) : (
              <>
                <Button icon={<UploadIcon size={14} />} onClick={() => setImportOpen(true)}>
                  {en ? 'Import users' : '批量导入'}
                </Button>
                <Button icon={<Download size={14} />} onClick={() => void downloadFile(userApi.downloadKubeconfigs, 'kubeconfigs.zip')}>
                  {en ? 'Download KubeConfig' : '下载 KubeConfig'}
                </Button>
              </>
            )}
            <Button type="primary" icon={<Plus size={14} />} onClick={openCreate}>
              {en ? 'Add user' : '新增用户'}
            </Button>
          </>
        }
      />
      <Alert
        closable
        type="info"
        className={compact ? '!mb-3 !grid grid-cols-[1fr_auto] items-start gap-y-2' : '!mb-3'}
        classNames={compact ? { actions: 'row-start-2 !ms-0', close: 'col-start-2 row-start-1' } : undefined}
        title={en ? 'First deployment? Set up tenants, quotas and members.' : '首次部署可用快速向导开通租户、配额、项目与成员。'}
        action={
          <Button size="small" onClick={() => void ctx.router.navigate('/platform/bootstrap')}>
            {en ? 'Setup wizard' : '打开快速向导'}
          </Button>
        }
      />
      {prepared ? (
        <Alert
          type="info"
          title={'助手草稿 · ' + (prepared.fields.username || '待填写账号')}
          description="请核对账号，补全显示名与本地密码，再手动提交。"
          className={compact ? '!mb-3 !flex-col gap-2 [overflow-wrap:anywhere]' : '!mb-3'}
          classNames={{ actions: compact ? '!ms-0' : undefined }}
          action={
            <Space wrap>
              <Button
                onClick={() => {
                  openCreate()
                  form.setFieldsValue({ name: prepared.fields.username })
                  dismissDraft(prepared)
                }}
              >
                填入新增用户表单
              </Button>
              <Button onClick={() => dismissDraft(prepared)}>放弃草稿</Button>
            </Space>
          }
        />
      ) : null}
      {usersQuery.isError && usersQuery.data ? (
        <div className="mb-3">
          <ErrorState
            title="用户列表刷新失败，当前仍显示上次成功加载的数据。"
            description={userFacingError(usersQuery.error)}
            onRetry={() => void usersQuery.refetch()}
          />
        </div>
      ) : null}
      <Panel>
        <PanelToolbar
          start={
            <>
              <div className="w-80 max-w-[calc(100%_-_72px)]">
                <Input
                  allowClear
                  prefix={compact ? undefined : <Search size={14} />}
                  aria-label={en ? 'Search accounts' : '搜索登录账号'}
                  placeholder={en ? 'Search accounts' : '搜索登录账号'}
                  value={searchInput}
                  onChange={(event) => setSearchInput(event.target.value)}
                  onClear={clearSearch}
                  onPressEnter={() => {
                    setSearch(searchInput.trim())
                    setPagination((current) => ({ ...current, pageNum: 1 }))
                  }}
                />
              </div>
              <Button
                onClick={() => {
                  setSearch(searchInput.trim())
                  setPagination((current) => ({ ...current, pageNum: 1 }))
                }}
              >
                {en ? 'Search' : '搜索'}
              </Button>
            </>
          }
          end={
            <>
              <Typography.Text type="secondary">{en ? total + ' accounts' : '共 ' + total + ' 个账号'}</Typography.Text>
              <Button icon={<RefreshCw size={14} />} loading={usersQuery.isFetching} onClick={() => void usersQuery.refetch()}>
                {en ? 'Refresh' : '刷新'}
              </Button>
            </>
          }
        />
        <Table
          rowKey={(user) => userName(user)}
          loading={usersQuery.isLoading}
          columns={columns}
          dataSource={rows}
          tableLayout="fixed"
          pagination={{
            current: pagination.pageNum,
            pageSize: pagination.pageSize,
            total,
            simple: compact,
            hideOnSinglePage: compact,
            showSizeChanger: !compact,
            onChange: (pageNum, pageSize) => setPagination({ pageNum, pageSize }),
          }}
          locale={{
            emptyText: failedWithoutData ? (
              <ErrorState
                title="用户列表加载失败"
                description={userFacingError(usersQuery.error)}
                onRetry={() => void usersQuery.refetch()}
              />
            ) : search ? (
              <EmptyState
                text="没有匹配的用户"
                hint={`未找到与“${search}”匹配的登录账号。`}
                action={<Button onClick={clearSearch}>清空筛选</Button>}
              />
            ) : (
              <EmptyState
                text={en ? 'No accounts' : '暂无用户'}
                hint={en ? 'Add an account to manage it here.' : '新增用户后，可在此维护账号信息与状态。'}
              />
            ),
          }}
        />
      </Panel>

      <Modal
        open={formOpen}
        title={editing ? (en ? 'Edit account' : '编辑用户信息') : en ? 'Add user' : '新增用户'}
        confirmLoading={saveMutation.isPending}
        okText={editing ? (en ? 'Save changes' : '保存修改') : en ? 'Create user' : '创建用户'}
        cancelText={en ? 'Cancel' : '取消'}
        destroyOnHidden
        onCancel={() => setFormOpen(false)}
        onOk={() => form.submit()}
      >
        <Form form={form} layout="vertical" requiredMark={false} onFinish={(values) => saveMutation.mutate(values)}>
          <Form.Item
            name="name"
            label={en ? 'Account' : '登录账号'}
            rules={[
              { required: true, message: en ? 'Enter an account' : '请输入登录账号' },
              {
                validator: async (_rule, value: string) => {
                  const issue = accountIssue(value || '')
                  if (issue)
                    throw new Error(
                      en ? 'Use 2–64 letters, numbers, dots, hyphens or underscores. Start and end with a letter or number.' : issue,
                    )
                },
              },
            ]}
          >
            <Input disabled={Boolean(editing)} maxLength={64} placeholder={en ? 'Unique login name' : '用于登录的唯一账号'} />
          </Form.Item>
          <Form.Item
            name="displayName"
            label={en ? 'Display name' : '用户名称'}
            rules={[{ required: true, message: en ? 'Enter a display name' : '请输入用户名称' }]}
          >
            <Input maxLength={63} placeholder={en ? 'Public display name' : '用于页面展示的名称'} />
          </Form.Item>
          {!editing ? (
            <Form.Item
              name="password"
              label={en ? 'Initial password' : '初始密码'}
              extra={
                en
                  ? 'Local accounts only. Use 8–20 characters, no spaces or Chinese characters, and two of lowercase, uppercase, numbers or symbols.'
                  : '此处创建本地账号。外部账号由身份提供方管理。' + passwordRule
              }
              rules={[
                { required: true, message: en ? 'Enter an initial password' : '请输入初始密码' },
                {
                  validator: async (_rule, value: string) => {
                    const issue = passwordIssue(value || '')
                    if (issue)
                      throw new Error(en ? 'Use 8–20 characters from at least two groups, with no spaces or Chinese characters.' : issue)
                  },
                },
              ]}
            >
              <Input.Password autoComplete="new-password" />
            </Form.Item>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <Form.Item
              name="email"
              label={en ? 'Email' : '邮箱'}
              rules={[{ type: 'email', message: en ? 'Enter a valid email' : '请输入有效的邮箱地址' }]}
            >
              <Input placeholder="name@example.com" />
            </Form.Item>
            <Form.Item name="phone" label={en ? 'Phone' : '联系电话'}>
              <Input maxLength={20} placeholder={en ? 'Optional' : '选填'} />
            </Form.Item>
          </div>
        </Form>
      </Modal>

      <Modal
        open={Boolean(resetTarget)}
        title={`重置账号 ${resetTarget ? userName(resetTarget) : ''} 的密码`}
        confirmLoading={resetMutation.isPending}
        okText="确认重置"
        cancelText={en ? 'Cancel' : '取消'}
        destroyOnHidden
        onCancel={() => {
          setResetTarget(undefined)
          resetForm.resetFields()
        }}
        onOk={() => resetForm.submit()}
      >
        <Form
          form={resetForm}
          layout="vertical"
          requiredMark={false}
          onFinish={(values) => {
            if (resetTarget) resetMutation.mutate({ user: resetTarget, password: values.password })
          }}
        >
          <Form.Item
            name="password"
            label="新密码"
            extra={'保存后旧的本地密码失效。' + passwordRule}
            rules={[
              { required: true, message: '请输入新密码' },
              {
                validator: async (_rule, value: string) => {
                  const issue = passwordIssue(value || '')
                  if (issue)
                    throw new Error(en ? 'Use 8–20 characters from at least two groups, with no spaces or Chinese characters.' : issue)
                },
              },
            ]}
          >
            <Input.Password autoComplete="new-password" placeholder="8–20 位，至少两类字符" />
          </Form.Item>
          <Form.Item
            name="confirm"
            label="确认新密码"
            dependencies={['password']}
            rules={[
              { required: true, message: '请再次输入新密码' },
              ({ getFieldValue }) => ({
                validator: async (_rule, value: string) => {
                  if (value && value !== getFieldValue('password')) throw new Error('两次输入的新密码不一致')
                },
              }),
            ]}
          >
            <Input.Password autoComplete="new-password" />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        open={importOpen}
        title="批量导入用户"
        confirmLoading={importMutation.isPending}
        okText="开始导入"
        cancelText="关闭"
        okButtonProps={{ disabled: !importFile || Boolean(importResult) }}
        destroyOnHidden
        onCancel={() => {
          setImportOpen(false)
          setImportFile(undefined)
          setImportResult(undefined)
        }}
        onOk={() => importMutation.mutate()}
      >
        <Alert
          className="mb-4"
          type="info"
          showIcon
          message="请使用 CSV 模板，并保留 name、password、displayName、email、phone 表头。"
          action={
            <Button
              size="small"
              icon={<Download size={13} />}
              onClick={() => void downloadFile(userApi.downloadTemplate, 'UserTemplate.csv')}
            >
              下载模板
            </Button>
          }
        />
        <Upload
          accept=".csv,text/csv"
          maxCount={1}
          beforeUpload={(file) => {
            // `accept` is a picker hint, not a check: a file dragged in, or a
            // picker that offers "all files", reaches this callback either way.
            if (!/\.csv$/i.test(file.name)) {
              void message.error('请选择 CSV 文件（.csv）')
              return Upload.LIST_IGNORE
            }
            // beforeUpload receives the raw RcFile, which has no originFileObj.
            // The mutation reads originFileObj, so store the file with that
            // field set; otherwise selecting a CSV enables the button and the
            // click throws before any request is sent.
            setImportFile({ ...file, originFileObj: file })
            setImportResult(undefined)
            return false
          }}
          onRemove={() => {
            setImportFile(undefined)
            return true
          }}
          fileList={importFile ? [importFile] : []}
        >
          <Button icon={<UploadIcon size={14} />}>选择 CSV 文件</Button>
        </Upload>
        {importResult ? (
          <Alert
            className="mt-4"
            type={importResult.failedCount ? 'warning' : 'success'}
            showIcon
            message={`导入完成：成功 ${importResult.successCount} 条，失败 ${importResult.failedCount} 条`}
            description={
              importResult.failedMessageList.length ? (
                <>
                  <Button
                    size="small"
                    onClick={() =>
                      download(
                        new Blob([importReport(importResult.failedMessageList)], { type: 'text/plain;charset=utf-8' }),
                        'import-errors.txt',
                      )
                    }
                  >
                    仅下载失败行号与原因
                  </Button>
                  <ul className="m-0 list-disc pl-5 text-xs leading-relaxed text-ink-weak">
                    {importResult.failedMessageList.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </>
              ) : undefined
            }
          />
        ) : null}
      </Modal>
    </div>
  )
}
