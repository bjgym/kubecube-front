import type { NetmgmtManifest } from '@/types/netmgmt'

// The host side of the kubecube-netmgmt component contract. Everything here is pure:
// NetmgmtHostView.vue uses it to validate the manifest and confine the bundle URL before
// injecting a single script tag. No netmgmt code is imported at build time.

export const NETMGMT_ELEMENT_TAG = 'kubecube-netmgmt'
export const NETMGMT_CONTRACT_VERSION = 'v1'
export const NETMGMT_API_BASE = '/api/v1/netmgmt'
export const NETMGMT_MANIFEST_PATH = '/api/v1/netmgmt/ui/manifest'
export const NETMGMT_ENTRY_PREFIX = '/api/v1/netmgmt/ui/'
export const NETMGMT_SCRIPT_TIMEOUT_MS = 15000
export const NETMGMT_READY_TIMEOUT_MS = 10000

/**
 * Reject a manifest document that this loader cannot drive. The contract version is
 * fixed at v1: an old loader must never load an incompatible module.
 */
export function parseNetmgmtManifest(value: unknown): NetmgmtManifest {
  if (!value || typeof value !== 'object') throw new Error('组件清单格式无效')
  const manifest = value as Partial<NetmgmtManifest>
  if (manifest.contractVersion !== NETMGMT_CONTRACT_VERSION) throw new Error('组件版本不兼容')
  if (typeof manifest.bundleVersion !== 'string' || !manifest.bundleVersion.trim()) throw new Error('组件清单缺少版本号')
  if (typeof manifest.entry !== 'string' || !manifest.entry.trim()) throw new Error('组件清单缺少入口地址')
  return manifest as NetmgmtManifest
}

/**
 * Normalize a manifest entry against the page origin and confine it to the same-origin
 * /api/v1/netmgmt/ui/ prefix. Normalization happens first, so `..`, percent-encoded dots
 * and protocol-relative or absolute URLs cannot escape the prefix. A raw backslash is
 * rejected before parsing because URL treats it as a separator on some browsers.
 */
export function normalizeNetmgmtEntry(entry: string, origin: string): URL {
  if (entry.includes('\\') || /%5c/i.test(entry)) throw new Error('组件入口地址不能包含反斜杠')
  let url: URL
  try {
    url = new URL(entry, origin)
  } catch {
    throw new Error('组件入口地址无效')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('组件入口地址协议不受支持')
  if (url.origin !== origin) throw new Error('组件入口必须与页面同源')
  if (url.username || url.password) throw new Error('组件入口地址不能包含凭据')
  if (!url.pathname.startsWith(NETMGMT_ENTRY_PREFIX)) throw new Error('组件入口必须位于 /api/v1/netmgmt/ui/ 下')
  return url
}
