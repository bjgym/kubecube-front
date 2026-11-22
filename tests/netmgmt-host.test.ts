import { mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import NetmgmtHostView from '@/components/netmgmt/NetmgmtHostView.vue'
import type { KubeCubeNetmgmtContext } from '@/types/netmgmt'

const manifest = (bundleVersion: string) => ({
  contractVersion: 'v1',
  bundleVersion,
  entry: `/api/v1/netmgmt/ui/${bundleVersion}/netmgmt.js`,
})

function stubFetch(value: { ok: boolean; status: number; body?: unknown }) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: value.ok, status: value.status, json: async () => value.body })),
  )
}

/** Simulate the bundle: one registration whose element emits ready from connectedCallback. */
class FakeNetmgmtElement extends HTMLElement {
  static defined = false
  static connected = 0
  static disconnected = 0
  readonly bundleVersion = '0.1.0'
  context: KubeCubeNetmgmtContext | null = null
  connectedCallback() {
    FakeNetmgmtElement.connected += 1
    this.dispatchEvent(
      new CustomEvent('kubecube-netmgmt:ready', {
        detail: { contractVersion: 'v1', bundleVersion: this.bundleVersion },
      }),
    )
  }
  disconnectedCallback() {
    FakeNetmgmtElement.disconnected += 1
  }
}

async function flush(times = 8) {
  for (let index = 0; index < times; index += 1) {
    await nextTick()
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
}

function injectScripts(): HTMLScriptElement[] {
  return Array.from(document.head.querySelectorAll<HTMLScriptElement>('script[src*="netmgmt"]'))
}

let wrapper: VueWrapper | undefined
afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  for (const script of injectScripts()) script.remove()
  vi.unstubAllGlobals()
})

describe('netmgmt host loader', () => {
  it('shows a local failure state when the manifest is missing, without affecting the page', async () => {
    stubFetch({ ok: false, status: 404 })
    wrapper = mount(NetmgmtHostView, { props: { cluster: 'pivot' }, attachTo: document.body })
    await flush()
    expect(wrapper.text()).toContain('组件未安装或加载失败')
    expect(wrapper.text()).toContain('HTTP 404')
    expect(document.querySelector('kubecube-netmgmt')).toBeNull()
  })

  it('rejects a non-v1 manifest before injecting anything', async () => {
    stubFetch({ ok: true, status: 200, body: { contractVersion: 'v2', bundleVersion: '9.9.9', entry: '/x' } })
    wrapper = mount(NetmgmtHostView, { props: { cluster: 'pivot' }, attachTo: document.body })
    await flush()
    expect(wrapper.text()).toContain('组件版本不兼容')
    expect(injectScripts()).toHaveLength(0)
  })

  it('runs the full §9.3 lifecycle: load, ready, remount, context rebind and version refusal', async () => {
    stubFetch({ ok: true, status: 200, body: manifest('0.1.0') })
    wrapper = mount(NetmgmtHostView, { props: { cluster: 'pivot' }, attachTo: document.body })
    await flush()

    // 1. one manifest fetch and exactly one injected script pointing at the versioned entry
    expect(injectScripts()).toHaveLength(1)
    expect(injectScripts()[0]?.src).toContain('/api/v1/netmgmt/ui/0.1.0/netmgmt.js')

    // 2. the bundle registers the element; the deferred load event lets the loader wait for
    //    whenDefined, create the element with the context and reach the ready state
    if (!FakeNetmgmtElement.defined) {
      customElements.define('kubecube-netmgmt', FakeNetmgmtElement)
      FakeNetmgmtElement.defined = true
    }
    injectScripts()[0]?.dispatchEvent(new Event('load'))
    await flush()
    const first = document.querySelector('kubecube-netmgmt') as FakeNetmgmtElement
    expect(first).not.toBeNull()
    expect(first.context).toMatchObject({
      contractVersion: 'v1',
      cluster: 'pivot',
      locale: 'zh-CN',
      apiBase: '/api/v1/netmgmt',
    })
    expect(first.context?.namespace).toBeUndefined()
    expect(wrapper.find('.netmgmt-host__state').exists()).toBe(false)
    expect(FakeNetmgmtElement.connected).toBe(1)

    // 3. unmount destroys the element; its disconnectedCallback is what unmounts the inner app
    wrapper.unmount()
    await flush(2)
    expect(document.querySelector('kubecube-netmgmt')).toBeNull()
    expect(FakeNetmgmtElement.disconnected).toBe(1)

    // 4. a second mount reuses the registered element: no second script is injected
    //    (the first script tag stays in the document head, as in a real single-page app)
    wrapper = mount(NetmgmtHostView, { props: { cluster: 'pivot', namespace: 'shop' }, attachTo: document.body })
    await flush()
    expect(injectScripts()).toHaveLength(1)
    const second = document.querySelector('kubecube-netmgmt') as FakeNetmgmtElement
    expect(second?.context?.namespace).toBe('shop')

    // 5. a context change rebuilds the element instead of rebinding the old one
    await wrapper.setProps({ cluster: 'member-1', namespace: 'team-a' })
    await flush()
    const third = document.querySelector('kubecube-netmgmt') as FakeNetmgmtElement
    expect(third.context).toMatchObject({ cluster: 'member-1', namespace: 'team-a' })
    expect(FakeNetmgmtElement.disconnected).toBeGreaterThanOrEqual(2)

    // 6. a manifest version that differs from the page's registered bundle is refused with a
    //    refresh hint, and no new script is injected
    stubFetch({ ok: true, status: 200, body: manifest('0.2.0') })
    await wrapper.setProps({ cluster: 'pivot' })
    await flush()
    expect(wrapper.text()).toContain('已加载其他版本的网络管理组件，请刷新页面')
    expect(injectScripts()).toHaveLength(1)
  })
})
