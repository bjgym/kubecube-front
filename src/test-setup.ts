import { act, createElement } from 'react'
import { ConfigProvider, message, Modal, notification } from 'antd'
import { globalConfig } from 'antd/es/config-provider'
import { actWrapper as messageActWrapper } from 'antd/es/message'
import { actWrapper as notificationActWrapper } from 'antd/es/notification'
import { afterAll, afterEach, vi } from 'vitest'

class ResizeObserverMock implements ResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

const mediaListeners = new Set<(event: MediaQueryListEvent) => void>()
const mediaQuery = {
  matches: false,
  media: '(prefers-color-scheme: dark)',
  onchange: null,
  addEventListener: (_type: string, listener: EventListenerOrEventListenerObject) => {
    if (typeof listener === 'function') mediaListeners.add(listener as (event: MediaQueryListEvent) => void)
  },
  removeEventListener: (_type: string, listener: EventListenerOrEventListenerObject) => {
    if (typeof listener === 'function') mediaListeners.delete(listener as (event: MediaQueryListEvent) => void)
  },
  addListener: (listener: (event: MediaQueryListEvent) => void) => mediaListeners.add(listener),
  removeListener: (listener: (event: MediaQueryListEvent) => void) => mediaListeners.delete(listener),
  dispatchEvent: () => true,
}

Object.defineProperty(window, 'matchMedia', {
  configurable: true,
  writable: true,
  value: vi.fn(() => mediaQuery),
})

Object.defineProperty(globalThis, 'ResizeObserver', {
  configurable: true,
  writable: true,
  value: ResizeObserverMock,
})

const getComputedStyle = window.getComputedStyle.bind(window)
Object.defineProperty(window, 'getComputedStyle', {
  configurable: true,
  writable: true,
  value: (element: Element) => getComputedStyle(element),
})

const previousHolderRender = globalConfig().holderRender
ConfigProvider.config({
  holderRender: (children) => createElement(ConfigProvider, { theme: { token: { motion: false } } }, children),
})
messageActWrapper((callback) => {
  act(callback)
})
notificationActWrapper((callback) => {
  act(callback)
})

afterEach(async () => {
  if (typeof document === 'undefined') return
  const environment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  const hadFlag = Object.hasOwn(environment, 'IS_REACT_ACT_ENVIRONMENT')
  const previousFlag = environment.IS_REACT_ACT_ENVIRONMENT
  environment.IS_REACT_ACT_ENVIRONMENT = true
  try {
    await act(async () => {
      message.destroy()
      notification.destroy()
      Modal.destroyAll()
    })
  } finally {
    if (hadFlag) environment.IS_REACT_ACT_ENVIRONMENT = previousFlag
    else delete environment.IS_REACT_ACT_ENVIRONMENT
  }
})

afterAll(() => {
  ConfigProvider.config({ holderRender: previousHolderRender })
  messageActWrapper((callback) => {
    callback()
  })
  notificationActWrapper((callback) => {
    callback()
  })
})
