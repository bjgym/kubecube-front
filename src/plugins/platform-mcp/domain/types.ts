/** The platform MCP contract, mirrored from KubeCube/pkg/apiserver/cubeapi/platformmcp. */

export interface PlatformMcpGrant {
  id: string
  owner: string
  client: string
  description?: string
  tools?: string[]
  createdAt: string
  expiresAt: string
  revoked: boolean
  revokedAt?: string
}

export interface PlatformMcpGrantList {
  total: number
  items: PlatformMcpGrant[]
}

export interface PlatformMcpCapability {
  name: string
  title?: string
  description: string
  inputSchema?: Record<string, unknown>
  readOnly: boolean
  assistantOnly: boolean
  grantable: boolean
}

export interface PlatformMcpCapabilityList {
  total: number
  items: PlatformMcpCapability[]
}

export interface PlatformMcpGrantInput {
  client: string
  description?: string
  tools?: string[]
  expiresInSeconds?: number
}

export interface PlatformMcpCreatedGrant {
  grant: PlatformMcpGrant
  token: string
}

/**
 * What the assistant was looking at. It is never an authorization input: every
 * platform tool still checks the person's live RBAC against its own target.
 */
export interface PlatformMcpPageContext {
  group?: string
  groupUID?: string
  session?: string
  sessionUID?: string
  kind?: string
  name?: string
  apiVersion?: string
  approvalKind?: string
  approvalName?: string
  route?: string
  cluster?: string
  tenant?: string
  project?: string
  namespace?: string
  resource?: string
}

export interface PlatformMcpToolAnnotations {
  readOnlyHint?: boolean
  destructiveHint?: boolean
  idempotentHint?: boolean
  openWorldHint?: boolean
}

export interface PlatformMcpTool {
  name: string
  title?: string
  description?: string
  inputSchema?: Record<string, unknown>
  annotations?: PlatformMcpToolAnnotations
}

export interface PlatformMcpNavigationResource {
  kind?: string
  namespace?: string
  name?: string
  cluster?: string
}

/** The raw MCP `tools/call` result object relayed to the assistant runtime. */
export interface PlatformMcpToolResult {
  content?: Array<{ type?: string; text?: string }>
  isError?: boolean
  structuredContent?: unknown
  _meta?: Record<string, unknown>
  [key: string]: unknown
}

/** The page a console-mode tool was associated with, returned beside the result. */
export interface PlatformMcpNavigation {
  path: string
  label?: string
  resource?: PlatformMcpNavigationResource
}

export interface PlatformMcpToolOutcome {
  ok: boolean
  tool: string
  arguments: Record<string, unknown>
  result?: unknown
  error?: { code?: number; message: string; data?: unknown }
  navigation?: PlatformMcpNavigation
  text?: string
}

export interface PlatformMcpMe {
  user: string
}
