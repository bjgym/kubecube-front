import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FetchLLMModelsResponse } from '../domain/types'
import { FetchModelsModal } from './FetchModelsModal'

afterEach(cleanup)

const response: FetchLLMModelsResponse = {
  items: [
    { id: 'gpt-4o', display_name: 'GPT-4o', context_window: 128000 },
    { id: 'claude-sonnet', display_name: 'Claude Sonnet' },
    { id: 'existing-model', display_name: 'Existing model' },
  ],
  total: 3,
  endpoint: 'https://api.example/v1/models',
}

describe('FetchModelsModal', () => {
  it('filters fetched models, marks existing models disabled, selects visible new models and confirms them', async () => {
    const onFetch = vi.fn().mockResolvedValue(response)
    const onConfirm = vi.fn()
    const onClose = vi.fn()
    render(<FetchModelsModal open onClose={onClose} onConfirm={onConfirm} existingIds={['existing-model']} onFetch={onFetch} />)

    expect(await screen.findByText('接口：https://api.example/v1/models')).toBeTruthy()
    expect(onFetch).toHaveBeenCalledWith(expect.any(AbortSignal))
    expect(screen.getByText('gpt-4o')).toBeTruthy()
    expect(screen.getByText('Claude Sonnet')).toBeTruthy()
    const existing = screen.getByRole('checkbox', { name: 'existing-model' }) as HTMLInputElement
    expect(existing.disabled).toBe(true)
    expect(screen.getByText('已存在')).toBeTruthy()

    fireEvent.change(screen.getByPlaceholderText('搜索模型 ID 或显示名'), { target: { value: 'claude' } })
    expect(screen.queryByText('gpt-4o')).toBeNull()
    expect(screen.queryByText('existing-model')).toBeNull()
    expect(screen.getByText('claude-sonnet')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '全选当前' }))
    expect((screen.getByRole('checkbox', { name: 'claude-sonnet' }) as HTMLInputElement).checked).toBe(true)
    expect(existing.checked).toBe(false)

    fireEvent.change(screen.getByPlaceholderText('搜索模型 ID 或显示名'), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: '全选当前' }))
    expect((screen.getByRole('checkbox', { name: 'gpt-4o' }) as HTMLInputElement).checked).toBe(true)
    expect((screen.getByRole('checkbox', { name: 'claude-sonnet' }) as HTMLInputElement).checked).toBe(true)
    expect(existing.checked).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: '添加所选模型' }))
    expect(onConfirm).toHaveBeenCalledWith([response.items[0], response.items[1]])
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onConfirm.mock.calls[0]![0]).toHaveLength(2)
  })

  it('shows a sanitized error alert and retries the fetch', async () => {
    const onFetch = vi
      .fn()
      .mockRejectedValueOnce(new Error('failed https://user:secret@api.example/v1\u0007 Bearer abc.def'))
      .mockResolvedValueOnce(response)
    render(<FetchModelsModal open onClose={vi.fn()} onConfirm={vi.fn()} existingIds={[]} onFetch={onFetch} />)

    const description = await screen.findByText(/failed https:\/\/\*\*\*@api\.example\/v1/)
    const alert = description.closest('.ant-alert')
    expect(alert?.textContent).toContain('拉取模型失败')
    expect(alert?.textContent).toContain('https://***@api.example/v1')
    expect(alert?.textContent).toContain('Bearer ***')
    expect(alert?.textContent).not.toContain('secret')
    expect(alert?.textContent).not.toContain('abc.def')
    expect(alert?.textContent).not.toContain('\u0007')

    fireEvent.click(screen.getByRole('button', { name: /重\s*试/ }))
    expect(await screen.findByText('接口：https://api.example/v1/models')).toBeTruthy()
    expect(onFetch).toHaveBeenCalledTimes(2)
  })
})
