import { Context, Service } from '@deepseek-ai/cordis'
import { request, requestResponse, type ApiRequestConfig } from '@/api/http'
import type { AxiosResponse } from 'axios'

export class HttpService extends Service {
  static readonly provide = 'http'

  constructor(ctx: Context) {
    super(ctx, 'http')
  }

  request<T>(config: ApiRequestConfig): Promise<T> {
    return request<T>(config)
  }

  requestResponse<T>(config: ApiRequestConfig): Promise<AxiosResponse<T>> {
    return requestResponse<T>(config)
  }

  get<T>(url: string, config: Omit<ApiRequestConfig, 'url' | 'method'> = {}): Promise<T> {
    return request<T>({ ...config, url, method: 'GET' })
  }

  post<T>(url: string, data?: unknown, config: Omit<ApiRequestConfig, 'url' | 'method' | 'data'> = {}): Promise<T> {
    return request<T>({ ...config, url, method: 'POST', data })
  }

  put<T>(url: string, data?: unknown, config: Omit<ApiRequestConfig, 'url' | 'method' | 'data'> = {}): Promise<T> {
    return request<T>({ ...config, url, method: 'PUT', data })
  }

  patch<T>(url: string, data?: unknown, config: Omit<ApiRequestConfig, 'url' | 'method' | 'data'> = {}): Promise<T> {
    return request<T>({ ...config, url, method: 'PATCH', data })
  }

  delete<T>(url: string, config: Omit<ApiRequestConfig, 'url' | 'method'> = {}): Promise<T> {
    return request<T>({ ...config, url, method: 'DELETE' })
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    http: HttpService
  }
}
