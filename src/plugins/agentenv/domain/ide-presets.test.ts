import { afterEach, describe, expect, it, vi } from 'vitest'
import { AgentEnvApi, ApiError } from './api'
import { IDE_PRESET_MAX_BYTES, findIdePreset, idePresetFileError, idePresetKey, isValidIdePresetSha256 } from './ide-presets'

const api = new AgentEnvApi('/api/v1/agentenv/')
const sha256 = 'b'.repeat(64)
const preset = { language: 'go', arch: 'amd64', version: '1.0.0', sha256, size: 123 }

afterEach(() => {
  vi.restoreAllMocks()
})

describe('IDE preset tool-source client', () => {
  it('lists presets and streams the original tar.gz with the administrator digest header', async () => {
    const file = new File(['archive-bytes'], 'go-amd64.tar.gz', { type: 'application/gzip' })
    const reads = [
      typeof file.arrayBuffer === 'function' ? vi.spyOn(file, 'arrayBuffer') : undefined,
      typeof file.text === 'function' ? vi.spyOn(file, 'text') : undefined,
      typeof file.slice === 'function' ? vi.spyOn(file, 'slice') : undefined,
    ].filter(Boolean)
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ items: [preset] }))
      .mockResolvedValueOnce(Response.json(preset))
    const signal = new AbortController().signal

    await expect(api.listIdePresets({ signal })).resolves.toEqual([preset])
    await expect(api.uploadIdePreset({ language: 'go', arch: 'amd64', sha256, file }, { signal })).resolves.toEqual(preset)

    expect(fetchSpy.mock.calls[0]).toEqual([
      '/api/v1/agentenv/v1/tool-source/ide-presets',
      expect.objectContaining({
        method: 'GET',
        credentials: 'same-origin',
        headers: expect.objectContaining({ Accept: 'application/json' }),
        signal,
      }),
    ])
    expect(fetchSpy.mock.calls[1]).toEqual([
      '/api/v1/agentenv/v1/tool-source/ide-presets/go/amd64.tar.gz',
      expect.objectContaining({
        method: 'PUT',
        credentials: 'same-origin',
        body: file,
        signal,
        headers: expect.objectContaining({
          'Content-Type': 'application/octet-stream',
          'X-AgentEnv-SHA256': sha256,
        }),
      }),
    ])
    expect(fetchSpy.mock.calls[1][1]?.body).toBe(file)
    for (const read of reads) expect(read).not.toHaveBeenCalled()
  })

  it('rejects invalid languages, archs, digests and file sizes before any request', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const file = new Blob(['archive'])
    const cases: Array<[Parameters<typeof api.uploadIdePreset>[0], string]> = [
      [{ language: 'rust', arch: 'amd64', sha256, file }, '不支持的语言'],
      [{ language: 'go', arch: 'riscv64', sha256, file }, '不支持的架构'],
      [{ language: 'go', arch: 'amd64', sha256: sha256.toUpperCase(), file }, '64 位小写十六进制 SHA-256'],
      [{ language: 'go', arch: 'amd64', sha256: 'a'.repeat(63), file }, '64 位小写十六进制 SHA-256'],
      [{ language: 'go', arch: 'amd64', sha256, file: new Blob([]) }, '文件为空'],
      [{ language: 'go', arch: 'amd64', sha256, file: { size: IDE_PRESET_MAX_BYTES + 1 } as Blob }, '512 MiB'],
    ]
    for (const [input, expected] of cases) {
      await expect(api.uploadIdePreset(input)).rejects.toThrow(expected)
    }
    expect(fetchSpy).not.toHaveBeenCalled()

    fetchSpy.mockResolvedValueOnce(Response.json(preset))
    await expect(
      api.uploadIdePreset({
        language: 'go',
        arch: 'amd64',
        sha256,
        file: { size: IDE_PRESET_MAX_BYTES } as Blob,
      }),
    ).resolves.toEqual(preset)
  })

  it('surfaces backend errors and exposes preset matching helpers', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      async () => new Response(JSON.stringify({ code: 'PRESET_TOO_LARGE', error: 'preset exceeds limit' }), { status: 413 }),
    )
    await expect(api.uploadIdePreset({ language: 'go', arch: 'amd64', sha256, file: new Blob(['x']) })).rejects.toEqual(
      expect.objectContaining({ status: 413, code: 'PRESET_TOO_LARGE', message: 'preset exceeds limit' }),
    )
    await expect(
      api.uploadIdePreset({ language: 'go', arch: 'amd64', sha256, file: new Blob(['x']) }).catch((error: unknown) => {
        expect(error).toBeInstanceOf(ApiError)
        throw error
      }),
    ).rejects.toBeInstanceOf(ApiError)
    expect(findIdePreset([preset], 'go', 'amd64')).toEqual(preset)
    expect(findIdePreset([preset], 'go', 'arm64')).toBeUndefined()
    expect(idePresetKey('go', 'amd64')).toBe('go/amd64')
    expect(isValidIdePresetSha256(sha256)).toBe(true)
    expect(idePresetFileError(undefined)).toContain('.tar.gz')
  })
})
