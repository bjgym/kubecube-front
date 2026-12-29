import { msg } from '@/shell/i18n/messages'
import axios, { AxiosError, type AxiosRequestConfig, type AxiosResponse } from 'axios'
import { message } from 'antd'
import { storage } from '@/utils/storage'
import { isAuthLocation, locationFromUrl } from '@/utils/last-location'
import { notifyUnauthorizedHandler } from '@/utils/unauthorized'

export interface ApiRequestConfig<D = unknown> extends AxiosRequestConfig<D> {
  silent?: boolean
  noAlert?: boolean
}

export class ApiError<T = unknown> extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly data?: T,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

export const http = axios.create({
  timeout: 30_000,
  // The mock fixtures generate identifiers while their module evaluates. Load
  // them only when mock mode actually runs a request: the real bundle can be
  // served over plain HTTP on a private address, where crypto.randomUUID does
  // not exist outside a secure context and would blank the console at startup.
  adapter: import.meta.env.VITE_USE_MOCK === 'true' ? async (config) => (await import('./mock/adapter')).mockAdapter(config) : undefined,
})

/**
 * Whether a server error body is an HTML page rather than an API message.
 *
 * nginx answers a dead upstream with its own HTML error page; forwarding that
 * string into a toast prints the whole document as one red line. The status
 * already tells the operator what happened, so an HTML body is replaced by a
 * short sentence.
 */
function isHtmlDocument(value: string): boolean {
  const trimmed = value.trim()
  return /^<!doctype\s+html/i.test(trimmed) || /^<html[\s>]/i.test(trimmed) || /<html[\s>]/i.test(trimmed) || /<body[\s>]/i.test(trimmed)
}

function gatewayMessage(error: AxiosError): string {
  const status = error.response?.status
  if (status === 502 || status === 503 || status === 504) return msg('服务暂时不可用（HTTP {{0}}），请稍后重试', status)
  return status ? msg('服务返回了异常页面（HTTP {{0}}），请稍后重试', status) : msg('服务返回了异常响应，请稍后重试')
}

function errorMessage(error: AxiosError): string {
  const data = error.response?.data as { message?: string } | string | undefined
  if (typeof data === 'string' && data) return isHtmlDocument(data) ? gatewayMessage(error) : data
  if (data && typeof data === 'object' && data.message) return isHtmlDocument(data.message) ? gatewayMessage(error) : data.message
  if (error.code === 'ECONNABORTED') return msg('请求超时，请检查网络后重试')
  if (!error.response) return msg('无法连接服务，请检查网络或后端服务状态')
  return error.message || msg('请求失败，请稍后重试')
}

http.interceptors.response.use(undefined, (error: AxiosError) => {
  const config = error.config as ApiRequestConfig | undefined
  const status = error.response?.status ?? 0
  const data = error.response?.data

  if (status === 401) {
    const current = locationFromUrl(window.location.pathname, window.location.search)
    if (!isAuthLocation(current)) {
      storage.remove('user')
      storage.setJSON('lastlocation', current)
      notifyUnauthorizedHandler(current)
      window.dispatchEvent(new CustomEvent('kubecube:unauthorized', { detail: current }))
    }
  } else if (!config?.noAlert && !config?.silent) {
    const text = status === 403 ? msg('您没有执行此操作的权限，请联系管理员') : errorMessage(error)
    void message.error(text)
  }

  throw new ApiError(errorMessage(error), status, data)
})

export async function request<T>(config: ApiRequestConfig): Promise<T> {
  const { silent: _silent, noAlert: _noAlert, ...axiosConfig } = config
  const response = await http.request<T>({ ...axiosConfig, silent: config.silent, noAlert: config.noAlert } as AxiosRequestConfig)
  return response.data
}

export async function requestResponse<T>(config: ApiRequestConfig): Promise<AxiosResponse<T>> {
  const { silent: _silent, noAlert: _noAlert, ...axiosConfig } = config
  return http.request<T>({ ...axiosConfig, silent: config.silent, noAlert: config.noAlert } as AxiosRequestConfig)
}

// Only the form opened by the assistant carries this correlation ID.
export function draftAudit(draftId?: string) {
  return draftId ? { headers: { 'X-KubeCube-Draft-ID': draftId } } : {}
}
