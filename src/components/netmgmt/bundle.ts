// Page-scoped loader cache for the kubecube-netmgmt bundle. This lives in a real ES module
// (not in <script setup>, whose top-level state is per component instance) because the
// contract is page-wide: one script tag may execute per page, and every host view on the
// page must reuse the element that script registered.

let bundlePromise: Promise<void> | null = null
let bundleVersion: string | null = null

/** Inject the bundle script once per page and cache the load promise. */
export function injectNetmgmtBundle(src: string): Promise<void> {
  bundlePromise ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = src
    script.async = true
    script.onload = () => resolve()
    script.onerror = () => {
      // Leave the cache empty so the local failure placeholder's retry can try again.
      bundlePromise = null
      script.remove()
      reject(new Error('组件资源加载失败'))
    }
    document.head.appendChild(script)
  })
  return bundlePromise
}

/** The bundle version this page registered, if any. */
export function registeredNetmgmtVersion(): string | null {
  return bundleVersion
}

/** Record the bundle version whose script registered the element on this page. */
export function recordNetmgmtVersion(version: string) {
  bundleVersion = version
}
