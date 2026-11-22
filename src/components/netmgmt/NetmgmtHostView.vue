<template>
  <section class="netmgmt-host" aria-label="网络管理组件">
    <div v-if="status === 'loading'" class="netmgmt-host__state">
      <el-skeleton :rows="8" animated />
      <p class="netmgmt-host__hint">正在加载网络管理组件…</p>
    </div>
    <div v-else-if="status === 'error'" class="netmgmt-host__state">
      <EmptyState title="组件未安装或加载失败" :description="errorMessage" action-text="重新加载" @action="retry" />
    </div>
    <div v-show="status === 'ready'" ref="mountPoint" class="netmgmt-host__mount" />
  </section>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import EmptyState from '@/components/EmptyState.vue'
import type { KubeCubeNetmgmtContext, KubeCubeNetmgmtElement, NetmgmtErrorDetail, NetmgmtReadyDetail } from '@/types/netmgmt'
import {
  NETMGMT_API_BASE,
  NETMGMT_CONTRACT_VERSION,
  NETMGMT_ELEMENT_TAG,
  NETMGMT_MANIFEST_PATH,
  NETMGMT_READY_TIMEOUT_MS,
  NETMGMT_SCRIPT_TIMEOUT_MS,
  normalizeNetmgmtEntry,
  parseNetmgmtManifest,
} from './entry'
import { injectNetmgmtBundle, recordNetmgmtVersion, registeredNetmgmtVersion } from './bundle'

// Thin same-origin host for the kubecube-netmgmt Web Component. The bundle is never
// imported at build time: this component fetches the manifest, injects one script tag,
// creates the element with a context, and shows a local failure state when any step
// fails, so a broken component can never take another route down.
const props = defineProps<{ cluster: string; namespace?: string }>()

type HostStatus = 'loading' | 'ready' | 'error'

const mountPoint = ref<HTMLElement>()
const status = ref<HostStatus>('loading')
const errorMessage = ref('')
const brand = import.meta.env.VITE_BRAND_NAME || 'KubeCube'

let mounted = false
let generation = 0
let element: KubeCubeNetmgmtElement | null = null
let readyTimer: ReturnType<typeof setTimeout> | undefined
let listeners: { ready: (event: Event) => void; error: (event: Event) => void; navigate: (event: Event) => void } | null = null

function buildContext(): KubeCubeNetmgmtContext {
  return {
    contractVersion: 'v1',
    cluster: props.cluster,
    ...(props.namespace ? { namespace: props.namespace } : {}),
    locale: 'zh-CN',
    brand,
    apiBase: NETMGMT_API_BASE,
  }
}

function errorText(error: unknown): string {
  return error instanceof Error && error.message ? error.message : '网络管理组件加载失败'
}

function clearReadyTimer() {
  if (readyTimer !== undefined) {
    clearTimeout(readyTimer)
    readyTimer = undefined
  }
}

function detachElement() {
  clearReadyTimer()
  if (!element) return
  if (listeners) {
    element.removeEventListener('kubecube-netmgmt:ready', listeners.ready)
    element.removeEventListener('kubecube-netmgmt:error', listeners.error)
    element.removeEventListener('kubecube-netmgmt:navigate', listeners.navigate)
  }
  // disconnectedCallback of the element unmounts its internal Vue app and releases
  // observers; the host only removes the node.
  element.remove()
  element = null
  listeners = null
  mountPoint.value?.replaceChildren()
}

function teardown() {
  generation += 1
  detachElement()
}

function fail(gen: number, message: string) {
  if (gen !== generation) return
  detachElement()
  status.value = 'error'
  errorMessage.value = message
}

async function fetchManifest(): Promise<unknown> {
  let response: Response
  try {
    response = await fetch(NETMGMT_MANIFEST_PATH, {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    })
  } catch {
    throw new Error('组件清单请求失败')
  }
  if (!response.ok) throw new Error(`组件未安装或不可用（HTTP ${response.status}）`)
  try {
    return await response.json()
  } catch {
    throw new Error('组件清单格式无效')
  }
}

function waitForDefinition(): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('组件注册超时')), NETMGMT_SCRIPT_TIMEOUT_MS)
    customElements.whenDefined(NETMGMT_ELEMENT_TAG).then(
      () => {
        clearTimeout(timer)
        resolve()
      },
      () => {
        clearTimeout(timer)
        reject(new Error('组件注册失败'))
      },
    )
  })
}

async function start() {
  teardown()
  const gen = generation
  status.value = 'loading'
  errorMessage.value = ''
  if (!props.cluster) {
    fail(gen, '缺少集群上下文')
    return
  }
  try {
    const manifest = parseNetmgmtManifest(await fetchManifest())
    if (gen !== generation) return
    // Normalize before using the entry anywhere: same origin, http(s), and confined to
    // /api/v1/netmgmt/ui/ so `..`, backslashes or an absolute URL cannot escape.
    const entry = normalizeNetmgmtEntry(manifest.entry, location.origin)

    if (customElements.get(NETMGMT_ELEMENT_TAG)) {
      const registeredVersion = registeredNetmgmtVersion()
      if (registeredVersion && registeredVersion !== manifest.bundleVersion) {
        throw new Error('已加载其他版本的网络管理组件，请刷新页面')
      }
    } else {
      await injectNetmgmtBundle(entry.href)
      await waitForDefinition()
      if (gen !== generation) return
      recordNetmgmtVersion(manifest.bundleVersion)
    }

    const current = document.createElement(NETMGMT_ELEMENT_TAG) as KubeCubeNetmgmtElement
    // The context is set before insertion; connectedCallback reads it and mounts the
    // internal app into its own shadow root.
    current.context = buildContext()
    if (current.bundleVersion !== manifest.bundleVersion) {
      throw new Error('组件版本不兼容，请刷新页面')
    }

    const ready = (event: Event) => {
      if (gen !== generation) return
      const detail = (event as CustomEvent<NetmgmtReadyDetail>).detail
      if (detail?.contractVersion !== NETMGMT_CONTRACT_VERSION || detail.bundleVersion !== manifest.bundleVersion) {
        fail(gen, '组件版本不兼容，请刷新页面')
        return
      }
      clearReadyTimer()
      status.value = 'ready'
    }
    const onError = (event: Event) => {
      if (gen !== generation) return
      const detail = (event as CustomEvent<NetmgmtErrorDetail>).detail
      fail(gen, detail?.message || '网络管理组件加载失败')
    }
    const navigate = () => {
      // v1 keeps the console route fixed: the component renders its views inside its own
      // shadow root, so a navigate intent is intentionally not turned into a host push.
    }
    listeners = { ready, error: onError, navigate }
    current.addEventListener('kubecube-netmgmt:ready', ready)
    current.addEventListener('kubecube-netmgmt:error', onError)
    current.addEventListener('kubecube-netmgmt:navigate', navigate)
    element = current

    // Arm the timeout before insertion: the element dispatches ready synchronously from
    // connectedCallback, and a settled ready must not be overwritten by the timeout.
    readyTimer = setTimeout(() => {
      if (gen === generation && status.value !== 'ready') fail(gen, '组件加载超时')
    }, NETMGMT_READY_TIMEOUT_MS)
    mountPoint.value?.replaceChildren(current)
    if (!mountPoint.value) {
      fail(gen, '网络管理组件挂载点缺失')
    }
  } catch (error) {
    fail(gen, errorText(error))
  }
}

function retry() {
  void start()
}

watch(
  () => [props.cluster, props.namespace] as const,
  () => {
    if (mounted) void start()
  },
  { flush: 'post' },
)

onMounted(() => {
  mounted = true
  void start()
})

onBeforeUnmount(() => {
  mounted = false
  teardown()
})
</script>

<style scoped>
.netmgmt-host {
  display: block;
  width: 100%;
  min-height: 360px;
}
.netmgmt-host__state {
  padding: 8px 0;
}
.netmgmt-host__hint {
  margin-top: 12px;
  color: var(--text-secondary);
  font-size: 13px;
}
.netmgmt-host__mount {
  display: block;
  width: 100%;
  min-height: 480px;
}
.netmgmt-host__mount :deep(kubecube-netmgmt) {
  display: block;
  width: 100%;
  min-height: 480px;
}
</style>
