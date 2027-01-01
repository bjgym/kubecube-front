import { Button, Form } from 'antd'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RuntimeImageItem, RuntimeImagePreset } from '../domain/types'
import { RuntimeImageSelect } from './RuntimeImageSelect'

afterEach(cleanup)

const presets: RuntimeImagePreset[] = [
  {
    key: 'ubuntu',
    label: '通用开发',
    purpose: 'general',
    image_ref: 'docker-hub.gitee.work/gitee-test/agentenv-runtime-ubuntu:v0.1.10@sha256:abcdef',
    source: 'chart',
  },
  {
    key: 'work',
    label: '办公文档',
    purpose: 'work',
    image_ref: 'docker-hub.gitee.work/gitee-test/agentenv-runtime-work:v0.1.10',
    source: 'chart',
  },
]

const catalog: RuntimeImageItem[] = [
  {
    id: 1,
    name: '团队镜像',
    scope: 'platform',
    image_ref: 'registry.example/platform/runtime:1',
    purpose: 'general',
    enabled: true,
    template_count: 2,
    templates: ['tpl-a', 'tpl-b'],
  },
  {
    id: 2,
    name: '停用镜像',
    scope: 'tenant',
    tenant: 'tenant-a',
    image_ref: 'registry.example/tenant/legacy:1',
    purpose: 'custom',
    enabled: false,
  },
]

function Harness({
  initialValue,
  onSubmit = vi.fn(),
  onRefresh = vi.fn(),
  onManageImages = vi.fn(),
}: {
  initialValue: string
  onSubmit?: (values: { runtime_image: string }) => void
  onRefresh?: () => void
  onManageImages?: () => void
}) {
  const [form] = Form.useForm()
  const value = Form.useWatch('runtime_image', form)
  return (
    <Form form={form} layout="vertical" initialValues={{ runtime_image: initialValue }} onFinish={onSubmit}>
      <Form.Item
        name="runtime_image"
        label="Runtime 基础镜像"
        rules={[{ required: true, whitespace: true, message: '请输入 Runtime 镜像' }]}
      >
        <RuntimeImageSelect presets={presets} catalog={catalog} onRefresh={onRefresh} onManageImages={onManageImages} />
      </Form.Item>
      <output data-testid="form-value">{value ?? ''}</output>
      <Button htmlType="submit">保存模板</Button>
    </Form>
  )
}

function selectedText(container: HTMLElement) {
  return (
    container.querySelector('.ant-select-content-has-value')?.textContent ??
    container.querySelector('.ant-select-selection-item')?.textContent ??
    ''
  )
}

describe('RuntimeImageSelect', () => {
  it('renders grouped presets and catalog entries with short image names', () => {
    const onRefresh = vi.fn()
    const onManageImages = vi.fn()
    const { container } = render(<Harness initialValue={presets[0]!.image_ref} onRefresh={onRefresh} onManageImages={onManageImages} />)

    expect(selectedText(container)).toBe('通用开发 · agentenv-runtime-ubuntu:v0.1.10')
    expect(screen.getByTestId('runtime-image-source').textContent).toBe('来源 · Helm Chart 预置')
    expect(screen.getByTestId('runtime-image-full-ref').textContent).toBe(presets[0]!.image_ref)

    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Runtime 基础镜像' }))
    expect(screen.getByText('预置镜像（Helm Chart 维护）')).toBeTruthy()
    expect(screen.getByText('自定义镜像目录')).toBeTruthy()
    expect(screen.getByText('其他')).toBeTruthy()
    expect(screen.getAllByText('通用开发 · agentenv-runtime-ubuntu:v0.1.10').length).toBeGreaterThan(0)
    expect(screen.getByText('办公文档 · agentenv-runtime-work:v0.1.10')).toBeTruthy()
    expect(screen.getByText('团队镜像 · runtime:1')).toBeTruthy()
    expect(screen.getByText('其他镜像（手动输入）')).toBeTruthy()
    expect(screen.queryByText(/停用镜像/)).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '刷新' }))
    expect(onRefresh).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: '管理镜像' }))
    expect(onManageImages).toHaveBeenCalledTimes(1)
  })

  it('echoes preset, catalog and unregistered legacy image references without data loss', () => {
    const presetView = render(<Harness initialValue={presets[1]!.image_ref} />)
    expect(selectedText(presetView.container)).toBe('办公文档 · agentenv-runtime-work:v0.1.10')
    expect(screen.queryByLabelText('自定义镜像引用')).toBeNull()
    cleanup()

    const catalogView = render(<Harness initialValue={catalog[0]!.image_ref} />)
    expect(selectedText(catalogView.container)).toBe('团队镜像 · runtime:1')
    expect(screen.getByTestId('runtime-image-source').textContent).toBe('来源 · 平台镜像目录')
    expect(screen.queryByLabelText('自定义镜像引用')).toBeNull()
    cleanup()

    const legacy = 'registry.example/legacy/image:v3'
    const submit = vi.fn()
    render(<Harness initialValue={legacy} onSubmit={submit} />)
    expect(selectedText(document.body)).toBe('其他镜像（手动输入）')
    expect(screen.getByTestId('runtime-image-source').textContent).toBe('来源 · 手动输入')
    const input = screen.getByLabelText('自定义镜像引用') as HTMLInputElement
    expect(input.value).toBe(legacy)
    expect(screen.getByTestId('form-value').textContent).toBe(legacy)
    fireEvent.click(screen.getByRole('button', { name: '保存模板' }))
    return waitFor(() => expect(submit).toHaveBeenCalledWith({ runtime_image: legacy }))
  })

  it('switches to custom input, validates empty input and submits a custom reference', async () => {
    const submit = vi.fn()
    render(<Harness initialValue={presets[0]!.image_ref} onSubmit={submit} />)

    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Runtime 基础镜像' }))
    fireEvent.click(screen.getByText('其他镜像（手动输入）'))
    expect(selectedText(document.body)).toBe('其他镜像（手动输入）')
    const input = (await screen.findByLabelText('自定义镜像引用')) as HTMLInputElement
    expect(input.value).toBe('')

    fireEvent.click(screen.getByRole('button', { name: '保存模板' }))
    expect(await screen.findByText('请输入 Runtime 镜像')).toBeTruthy()
    expect(submit).not.toHaveBeenCalled()

    const custom = 'registry.example/team/custom-runtime:v2'
    fireEvent.change(input, { target: { value: custom } })
    fireEvent.click(screen.getByRole('button', { name: '保存模板' }))
    await waitFor(() => expect(submit).toHaveBeenCalledWith({ runtime_image: custom }))
  })

  it('hides disabled catalog entries for new templates and echoes them with a disabled marker when editing', () => {
    const view = render(<Harness initialValue={presets[0]!.image_ref} />)
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Runtime 基础镜像' }))
    expect(screen.queryByText(/停用镜像/)).toBeNull()
    view.unmount()

    render(<Harness initialValue={catalog[1]!.image_ref} />)
    expect(selectedText(document.body)).toBe('停用镜像 · legacy:1（已停用）')
    expect(screen.getByTestId('runtime-image-source').textContent).toBe('来源 · 租户镜像目录')
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Runtime 基础镜像' }))
    expect(screen.getAllByText('停用镜像 · legacy:1（已停用）').length).toBeGreaterThan(0)
  })
})
