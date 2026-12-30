import { useMessage } from '@/shell/i18n/messages'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Form, Input, Modal, Select, Space, Tag, Typography } from 'antd'
import { RefreshCw, Upload } from 'lucide-react'
import { useRef, useState } from 'react'
import { errorMessage } from '../domain/helpers'
import type { AgentEnvContext } from '../domain/context'
import {
  IDE_PRESET_ARCHS,
  IDE_PRESET_LANGUAGES,
  findIdePreset,
  idePresetFileError,
  idePresetUploadValidationError,
  type IdePreset,
  type IdePresetArch,
  type IdePresetLanguage,
  type IdePresetUploadInput,
} from '../domain/ide-presets'
import { AgentEnvTable } from './AgentEnvTable'
import { Panel, PanelBody, PanelToolbar, SectionTitle } from '@/shell/components/primitives.tsx'
import { formatBytes } from '@/utils/format'

interface ImportFormValues {
  language: IdePresetLanguage
  arch: IdePresetArch
  sha256: string
}

interface PendingReplacement {
  input: IdePresetUploadInput
  existing: IdePreset
}

const IDE_PRESETS_QUERY_KEY = ['agentenv', 'tool-source', 'ide-presets'] as const

export function IdePresetsPanel({ context }: { context: AgentEnvContext }) {
  const msg = useMessage()
  const queryClient = useQueryClient()
  const [form] = Form.useForm<ImportFormValues>()
  const picker = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File>()
  const [fileError, setFileError] = useState<string>()
  const [submitError, setSubmitError] = useState<string>()
  const [replacement, setReplacement] = useState<PendingReplacement>()
  const [lastImported, setLastImported] = useState<IdePreset>()

  const presets = useQuery({
    queryKey: IDE_PRESETS_QUERY_KEY,
    queryFn: ({ signal }) => context.api.listIdePresets({ signal }),
  })
  const items = presets.data ?? []

  const upload = useMutation({
    mutationFn: (input: IdePresetUploadInput) => context.api.uploadIdePreset(input),
    onSuccess: async (preset) => {
      setReplacement(undefined)
      setFile(undefined)
      setFileError(undefined)
      setSubmitError(undefined)
      setLastImported(preset)
      form.setFieldValue('sha256', '')
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: IDE_PRESETS_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: ['agentenv', 'tool-source', 'status'] }),
      ])
    },
    onError: (error) => {
      setReplacement(undefined)
      setSubmitError(errorMessage(error))
    },
  })

  const clearValidation = () => {
    setSubmitError(undefined)
    setFileError(undefined)
  }

  const startUpload = (input: IdePresetUploadInput) => {
    const invalid = idePresetUploadValidationError(input)
    if (invalid) {
      setSubmitError(invalid)
      return
    }
    const existing = findIdePreset(items, input.language, input.arch)
    if (existing) {
      setReplacement({ input, existing })
      return
    }
    upload.mutate(input)
  }

  const submitImport = async () => {
    clearValidation()
    setLastImported(undefined)
    const selected = file
    const selectedError = idePresetFileError(selected)
    if (selectedError) {
      setFileError(selectedError)
      return
    }
    let values: ImportFormValues
    try {
      values = await form.validateFields()
    } catch {
      return
    }
    if (!selected) return
    if (presets.isLoading) {
      setSubmitError(msg('正在读取现有预设包，请稍后重试'))
      return
    }
    if (presets.error) {
      setSubmitError(msg('现有预设包读取失败，请刷新后重试'))
      return
    }
    startUpload({ ...values, file: selected })
  }

  const languageOptions = IDE_PRESET_LANGUAGES.map((value) => ({ value, label: value }))
  const archOptions = IDE_PRESET_ARCHS.map((value) => ({ value, label: value }))

  return (
    <div className="grid min-w-0 grid-cols-1 gap-3" data-testid="agentenv-ide-presets-panel">
      <Panel>
        <PanelToolbar
          start={
            <div className="grid gap-1">
              <SectionTitle>{msg('导入离线 IDE 预设包')}</SectionTitle>
              <Typography.Text type="secondary">
                {msg('支持 Go、Java、Python、Node，单包最大 512 MiB；原始 tar.gz 流式上传，摘要由管理员填写。')}
              </Typography.Text>
            </div>
          }
        />
        <PanelBody>
          <Form
            form={form}
            layout="vertical"
            initialValues={{ language: 'go', arch: 'amd64', sha256: '' }}
            onFinish={() => void submitImport()}
          >
            <div className="grid gap-3 md:grid-cols-4">
              <Form.Item name="language" label={msg('语言')} rules={[{ required: true, message: msg('请选择语言') }]}>
                <Select options={languageOptions} />
              </Form.Item>
              <Form.Item name="arch" label={msg('架构')} rules={[{ required: true, message: msg('请选择架构') }]}>
                <Select options={archOptions} />
              </Form.Item>
              <Form.Item
                className="md:col-span-2"
                name="sha256"
                label={msg('SHA-256 摘要')}
                rules={[
                  { required: true, message: msg('请输入 SHA-256 摘要') },
                  { pattern: /^[a-f0-9]{64}$/, message: msg('请输入 64 位小写十六进制 SHA-256 摘要') },
                ]}
              >
                <Input className="font-mono" maxLength={64} placeholder={msg('管理员核对的 64 位小写 SHA-256')} autoComplete="off" />
              </Form.Item>
            </div>
          </Form>
          <Space size={[8, 8]} wrap>
            <input
              ref={picker}
              className="hidden"
              type="file"
              accept=".tar.gz,.tgz"
              aria-label={msg('选择离线预设包文件')}
              disabled={upload.isPending}
              onChange={(event) => {
                const next = event.target.files?.[0]
                event.target.value = ''
                clearValidation()
                setLastImported(undefined)
                setFile(next)
                if (next) setFileError(idePresetFileError(next))
              }}
            />
            <Button icon={<Upload size={14} />} disabled={upload.isPending} onClick={() => picker.current?.click()}>
              {msg('选择离线预设包')}
            </Button>
            {file ? (
              <Typography.Text className="min-w-0 break-all" type="secondary">
                {file.name} · {formatBytes(file.size, 'B')}
              </Typography.Text>
            ) : null}
            <Button type="primary" loading={upload.isPending} onClick={() => void submitImport()}>
              {msg('导入预设包')}
            </Button>
          </Space>
          {fileError ? <Alert className="mt-3" type="error" showIcon title={msg('文件校验失败')} description={fileError} /> : null}
          {submitError ? (
            <Alert className="mt-3" type="error" showIcon title={msg('离线预设包导入失败')} description={submitError} />
          ) : null}
          {lastImported ? (
            <Alert
              className="mt-3"
              type="success"
              showIcon
              title={msg('已导入 {{0}} / {{1}} 预设包 {{2}}', lastImported.language, lastImported.arch, lastImported.version)}
            />
          ) : null}
        </PanelBody>
      </Panel>

      <Panel>
        <PanelToolbar
          start={
            <div className="grid gap-1">
              <SectionTitle>{msg('离线 IDE 预设包')}</SectionTitle>
              <Typography.Text type="secondary">
                {msg('每个语言与架构仅保留一个版本；再次导入同语言架构会要求确认后替换。')}
              </Typography.Text>
            </div>
          }
          end={
            <Button size="small" icon={<RefreshCw size={13} />} loading={presets.isFetching} onClick={() => void presets.refetch()}>
              {msg('刷新')}
            </Button>
          }
        />
        <PanelBody>
          {presets.error ? (
            <Alert
              className="mb-3"
              type="error"
              showIcon
              title={msg('离线预设包读取失败')}
              description={errorMessage(presets.error)}
              action={
                <Button size="small" onClick={() => void presets.refetch()}>
                  {msg('重试')}
                </Button>
              }
            />
          ) : null}
          <AgentEnvTable<IdePreset>
            size="small"
            rowKey={(row) => `${row.language}-${row.arch}`}
            loading={presets.isLoading}
            dataSource={items}
            pagination={false}
            locale={{ emptyText: msg('暂无离线 IDE 预设包') }}
            scroll={{ x: 760 }}
            columns={[
              { title: msg('语言'), dataIndex: 'language', width: 90 },
              { title: msg('架构'), dataIndex: 'arch', width: 90 },
              { title: msg('版本'), dataIndex: 'version', width: 140, render: (value: string) => value || '—' },
              {
                title: msg('大小'),
                dataIndex: 'size',
                width: 110,
                render: (value: number) => formatBytes(value, 'B'),
              },
              {
                title: msg('SHA-256 摘要'),
                dataIndex: 'sha256',
                width: 360,
                render: (value: string) =>
                  value ? (
                    <span className="break-all font-mono" title={value}>
                      {value}
                    </span>
                  ) : (
                    '—'
                  ),
              },
            ]}
          />
        </PanelBody>
      </Panel>

      <Modal
        open={Boolean(replacement)}
        title={msg('确认替换离线预设包')}
        okText={msg('确认替换并导入')}
        cancelText={msg('取消')}
        confirmLoading={upload.isPending}
        onOk={() => replacement && upload.mutate(replacement.input)}
        onCancel={() => {
          if (!upload.isPending) setReplacement(undefined)
        }}
      >
        {replacement ? (
          <div className="grid gap-2">
            <Typography.Text>
              {msg(
                '{{0}} / {{1}} 已有版本 {{2}}，导入将替换该语言与架构的现有预设包。',
                replacement.input.language,
                replacement.input.arch,
                replacement.existing.version,
              )}
            </Typography.Text>
            <Typography.Text className="break-all font-mono" type="secondary">
              {msg('现有摘要：{{0}}', replacement.existing.sha256)}
            </Typography.Text>
            <Typography.Text className="break-all font-mono" type="secondary">
              {msg('待导入摘要：{{0}}', replacement.input.sha256)}
            </Typography.Text>
            <Tag color="warning">{msg('替换后将立即生效')}</Tag>
          </div>
        ) : null}
      </Modal>
    </div>
  )
}
