/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_AGENTENV_TARGET?: string
  readonly VITE_NETMGMT_TARGET?: string
  readonly VITE_PLUGIN_CENTER_TARGET?: string
  readonly VITE_USE_MOCK?: string
  readonly VITE_BRAND_NAME?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
