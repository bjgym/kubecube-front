// The netmgmt API is same-origin. The console shell owns authentication and passes a
// callback so a 401 from this fetch client reaches the shared unauthorized gate.
export interface NetmgmtContext {
  cluster: string
  namespace?: string
  locale?: string
  apiBase: string
}
