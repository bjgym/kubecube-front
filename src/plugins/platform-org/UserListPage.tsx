import type { Context } from '@deepseek-ai/cordis'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Dropdown, Form, Input, Modal, Space, Table, Typography, Upload, message } from 'antd'
import type { MenuProps, TableColumnsType, UploadFile } from 'antd'
import { Download, MoreHorizontal, Plus, RefreshCw, Search, Upload as UploadIcon, UserRound } from 'lucide-react'
import { useState } from 'react'
import { userApi } from '@/api/auth'
import { PageHeader } from '@/shell/components/PageHeader'
import { StatusBadge } from '@/shell/components/StatusBadge'
import type { KubeResource } from '@/types/api'
import { formatDate } from '@/utils/format'
import { record, userFacingError } from '../shared'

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

function userName(user: KubeResource): string {
  return user.metadata?.name || String(record(user).name || '')
}

function userField(user: KubeResource, key: string): string {
  const value = record(user.spec)[key]
  return value === undefined || value === null ? '' : String(value)
}

function enabled(user: KubeResource): boolean {
  const state = userField(user, 'state').toLowerCase()
  return state === '' || state === 'normal' || state === 'active' || state === 'enabled'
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

export function UserListPage({ ctx: _ctx }: { ctx: Context }) {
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
      void message.success(editing ? '用户信息已更新' : '用户创建成功')
      setFormOpen(false)
      setEditing(undefined)
      form.resetFields()
      await queryClient.invalidateQueries({ queryKey: ['platform-users'] })
    },
  })

  const statusMutation = useMutation({
    mutationFn: (user: KubeResource) => userApi.update(userName(user), { spec: { state: enabled(user) ? 'forbidden' : 'normal' } }),
    onSuccess: async (_result, user) => {
      void message.success(`用户 ${userName(user)} 已${enabled(user) ? '禁用' : '启用'}`)
      await queryClient.invalidateQueries({ queryKey: ['platform-users'] })
    },
  })

  const importMutation = useMutation({
    mutationFn: async () => {
      if (!importFile?.originFileObj) throw new Error('请选择 CSV 文件')
      const body = new globalThis.FormData()
      body.append('userInfoFile', importFile.originFileObj)
      return userApi.importUsers(body)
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
    { key: 'password', label: '重置密码', onClick: () => openEdit(user) },
    {
      key: 'status',
      label: enabled(user) ? '禁用账号' : '启用账号',
      onClick: () => statusMutation.mutate(user),
    },
  ]

  const rows = usersQuery.data?.items || []
  const total = usersQuery.data?.total ?? rows.length
  const columns: TableColumnsType<KubeResource> = [
    {
      title: '登录账号',
      key: 'name',
      minWidth: 180,
      fixed: 'left',
      render: (_value, user) => (
        <Space>
          <span className="grid h-8 w-8 place-items-center rounded-md bg-[var(--color-accent-soft)] text-[var(--color-accent-deep)]">
            {userField(user, 'displayName').slice(0, 1) || <UserRound size={14} />}
          </span>
          <span>
            <strong className="block">{userName(user)}</strong>
            <Typography.Text type="secondary">{userField(user, 'email') || '—'}</Typography.Text>
          </span>
        </Space>
      ),
    },
    { title: '用户名称', key: 'displayName', render: (_value, user) => userField(user, 'displayName') || '—' },
    { title: '联系电话', key: 'phone', render: (_value, user) => userField(user, 'phone') || '—' },
    {
      title: '状态',
      key: 'state',
      width: 100,
      render: (_value, user) => (
        <StatusBadge status={enabled(user) ? 'enabled' : 'forbidden'}>{enabled(user) ? '启用' : '禁用'}</StatusBadge>
      ),
    },
    { title: '上次登录', key: 'lastLogin', width: 172, render: (_value, user) => formatDate(userField(user, 'lastLogin')) },
    {
      title: '操作',
      key: 'actions',
      width: 150,
      fixed: 'right',
      render: (_value, user) => (
        <Space size={0}>
          <Button type="link" size="small" onClick={() => openEdit(user)}>
            编辑
          </Button>
          <Dropdown menu={{ items: rowMenu(user) }} trigger={['click']}>
            <Button type="text" size="small" aria-label={`${userName(user)} 更多操作`}>
              <MoreHorizontal size={15} />
            </Button>
          </Dropdown>
        </Space>
      ),
    },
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
        breadcrumbs={['平台治理', '组织管理']}
        title="用户管理"
        description="维护平台登录账号、联系方式与账号状态。"
        actions={
          <>
            <Button icon={<UploadIcon size={14} />} onClick={() => setImportOpen(true)}>
              批量导入
            </Button>
            <Button icon={<Download size={14} />} onClick={() => void downloadFile(userApi.downloadKubeconfigs, 'kubeconfigs.zip')}>
              下载 KubeConfig
            </Button>
            <Button type="primary" icon={<Plus size={14} />} onClick={openCreate}>
              新增用户
            </Button>
          </>
        }
      />
      {usersQuery.isError ? (
        <Alert
          className="mb-3"
          type="error"
          showIcon
          message="用户列表刷新失败，当前仍显示上次成功加载的数据。"
          description={userFacingError(usersQuery.error)}
        />
      ) : null}
      <section className="console-panel">
        <div className="console-toolbar">
          <Space wrap>
            <Input
              allowClear
              className="console-search"
              prefix={<Search size={14} />}
              placeholder="搜索登录账号"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              onPressEnter={() => {
                setSearch(searchInput.trim())
                setPagination((current) => ({ ...current, pageNum: 1 }))
              }}
            />
            <Button
              onClick={() => {
                setSearch(searchInput.trim())
                setPagination((current) => ({ ...current, pageNum: 1 }))
              }}
            >
              搜索
            </Button>
          </Space>
          <Space>
            <Typography.Text type="secondary">共 {total} 个账号</Typography.Text>
            <Button icon={<RefreshCw size={14} />} loading={usersQuery.isFetching} onClick={() => void usersQuery.refetch()}>
              刷新
            </Button>
          </Space>
        </div>
        <Table
          rowKey={(user) => userName(user)}
          loading={usersQuery.isLoading}
          columns={columns}
          dataSource={rows}
          scroll={{ x: 850 }}
          pagination={{
            current: pagination.pageNum,
            pageSize: pagination.pageSize,
            total,
            showSizeChanger: true,
            onChange: (pageNum, pageSize) => setPagination({ pageNum, pageSize }),
          }}
          locale={{ emptyText: search ? '没有匹配的用户' : '暂无用户' }}
        />
      </section>

      <Modal
        open={formOpen}
        title={editing ? '编辑用户信息' : '新增用户'}
        confirmLoading={saveMutation.isPending}
        okText={editing ? '保存修改' : '创建用户'}
        cancelText="取消"
        destroyOnHidden
        onCancel={() => setFormOpen(false)}
        onOk={() => form.submit()}
      >
        <Form form={form} layout="vertical" requiredMark={false} onFinish={(values) => saveMutation.mutate(values)}>
          <Form.Item name="name" label="登录账号" rules={[{ required: true, message: '请输入登录账号' }]}>
            <Input disabled={Boolean(editing)} maxLength={64} placeholder="用于登录的唯一账号" />
          </Form.Item>
          <Form.Item name="displayName" label="用户名称" rules={[{ required: true, message: '请输入用户名称' }]}>
            <Input maxLength={63} placeholder="用于页面展示的名称" />
          </Form.Item>
          {!editing ? (
            <Form.Item
              name="password"
              label="初始密码"
              rules={[
                { required: true, message: '请输入初始密码' },
                {
                  validator: async (_rule, value: string) => {
                    if (!value || value.length < 8 || value.length > 20) throw new Error('密码需为 8-20 位')
                  },
                },
              ]}
            >
              <Input.Password autoComplete="new-password" />
            </Form.Item>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <Form.Item name="email" label="邮箱" rules={[{ type: 'email', message: '请输入有效的邮箱地址' }]}>
              <Input placeholder="name@example.com" />
            </Form.Item>
            <Form.Item name="phone" label="联系电话">
              <Input maxLength={20} placeholder="选填" />
            </Form.Item>
          </div>
        </Form>
      </Modal>

      <Modal
        open={importOpen}
        title="批量导入用户"
        confirmLoading={importMutation.isPending}
        okText="开始导入"
        cancelText="关闭"
        okButtonProps={{ disabled: !importFile }}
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
            setImportFile(file)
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
                <ul className="console-list">
                  {importResult.failedMessageList.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              ) : undefined
            }
          />
        ) : null}
      </Modal>
    </div>
  )
}
