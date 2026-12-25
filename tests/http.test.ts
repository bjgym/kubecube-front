import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios'
import { http, request } from '@/api/http'

const originalAdapter = http.defaults.adapter

function unauthorizedAdapter(config: InternalAxiosRequestConfig): Promise<AxiosResponse> {
  const response = {
    data: { message: '登录已过期' },
    status: 401,
    statusText: 'Unauthorized',
    headers: {},
    config,
  } as AxiosResponse
  return Promise.reject(new AxiosError('登录已过期', 'ERR_BAD_REQUEST', config, undefined, response))
}

function gatewayHtmlAdapter(config: InternalAxiosRequestConfig): Promise<AxiosResponse> {
  const response = {
    data: '<!DOCTYPE html>\n<html><head><title>502 Bad Gateway</title></head><body><center><h1>502 Bad Gateway</h1></center><hr><center>nginx</center></body></html>',
    status: 502,
    statusText: 'Bad Gateway',
    headers: { 'content-type': 'text/html' },
    config,
  } as AxiosResponse
  return Promise.reject(new AxiosError('Request failed with status code 502', 'ERR_BAD_RESPONSE', config, undefined, response))
}

it('initializes the production client on HTTP without crypto.randomUUID', async () => {
  vi.resetModules()
  vi.stubEnv('VITE_USE_MOCK', 'false')
  vi.stubGlobal('crypto', {})
  try {
    const { http: client } = await import('@/api/http')
    expect(client.defaults.adapter).toEqual(originalAdapter)
  } finally {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.resetModules()
  }
})

describe('401 handling', () => {
  beforeEach(() => {
    localStorage.clear()
    window.history.replaceState(null, '', '/')
    http.defaults.adapter = unauthorizedAdapter
  })

  afterEach(() => {
    http.defaults.adapter = originalAdapter
    window.history.replaceState(null, '', '/')
    localStorage.clear()
  })

  it('stores the current History path and query separately before redirecting', async () => {
    window.history.replaceState(null, '', '/control/deployments/shop-web/info?tenant=retail&cluster=prod&namespace=shop')
    await expect(request({ url: '/api/v1/cube/user' })).rejects.toMatchObject({ status: 401 })
    expect(JSON.parse(localStorage.getItem('lastlocation') || '{}')).toEqual({
      path: '/control/deployments/shop-web/info',
      query: { tenant: 'retail', cluster: 'prod', namespace: 'shop' },
    })
  })

  it('does not overwrite the previous destination from a failed login request', async () => {
    window.history.replaceState(null, '', '/login')
    await expect(request({ url: '/api/v1/cube/login', method: 'POST' })).rejects.toMatchObject({ status: 401 })
    expect(localStorage.getItem('lastlocation')).toBeNull()
  })
})

describe('error messages', () => {
  beforeEach(() => {
    http.defaults.adapter = gatewayHtmlAdapter
  })

  afterEach(() => {
    http.defaults.adapter = originalAdapter
  })

  it('replaces an HTML gateway page with a short status message', async () => {
    await expect(request({ url: '/api/v1/cube/user', silent: true })).rejects.toMatchObject({
      status: 502,
      message: '服务暂时不可用（HTTP 502），请稍后重试',
    })
    try {
      await request({ url: '/api/v1/cube/user', silent: true })
    } catch (error) {
      expect((error as Error).message).not.toContain('<html')
      expect((error as Error).message).not.toContain('DOCTYPE')
    }
  })
})

describe('mock initialization', () => {
  it('leaves the real adapter in place when crypto.randomUUID is unavailable', async () => {
    const randomUUID = Object.getOwnPropertyDescriptor(crypto, 'randomUUID')
    Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true })
    vi.stubEnv('VITE_USE_MOCK', 'false')
    vi.resetModules()
    try {
      const real = await import('@/api/http')
      expect(typeof real.http.defaults.adapter).not.toBe('function')
    } finally {
      vi.unstubAllEnvs()
      if (randomUUID) Object.defineProperty(crypto, 'randomUUID', randomUUID)
      else delete (crypto as { randomUUID?: unknown }).randomUUID
      vi.resetModules()
    }
  })

  it('loads the mock adapter only when a mock request runs', async () => {
    vi.stubEnv('VITE_USE_MOCK', 'true')
    vi.resetModules()
    try {
      const mock = await import('@/api/http')
      expect(typeof mock.http.defaults.adapter).toBe('function')
      await expect(mock.request({ url: '/api/v1/cube/user', silent: true })).resolves.toBeTruthy()
    } finally {
      vi.unstubAllEnvs()
      vi.resetModules()
    }
  })
})
