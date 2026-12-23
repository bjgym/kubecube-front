# Platform MCP assistant and personal-centre grants

This plugin owns two surfaces. They share the platform MCP client but never
touch the resource MCP.

| Surface             | Where                                          | Server contract                                  |
| ------------------- | ---------------------------------------------- | ------------------------------------------------ |
| KubeCube assistant  | global floating drawer                         | `POST /mcp/platform` with the console JWT cookie |
| Platform MCP grants | `/settings/platform-mcp` (个人中心 → MCP 接入) | `/api/v1/cube/platformmcp`                       |

The assistant calls only `/mcp/platform`. It sends the current route and
workspace scope through `X-KubeCube-Page-Context` and sends no `Authorization`
header; the HttpOnly console cookie is the credential. A tool result that
carries `structuredContent.navigation` (or `_meta["kubecube.io/navigation"]`)
opens the associated console page automatically. It never calls `/mcp`,
`/api/v1/cube/agentsessions/.../token`, or any agentenv endpoint.

A tool is confirmed before execution when its MCP annotations do not declare
it read-only, or when it carries `destructiveHint` / a mutation-shaped name.
The shell still relies on the platform server's live RBAC check; the
confirmation is a console-side guard, not the authorization boundary.

The personal-centre page lists only the caller's platform grants, creates a
grant with a one-time token, shows the client configuration through the shared
onboarding dialog, and revokes a grant. It links to the normal agent
environment and resource-group management pages without replacing them.

## Assistant runtime integration point

`PlatformAssistant` accepts a `PlatformAssistantPlanner`:

```ts
type PlatformAssistantPlanner = (input: {
  message: string
  tools: PlatformMcpTool[]
  history: AssistantHistoryMessage[]
}) => AssistantIntent[] | Promise<AssistantIntent[]>
```

`index.tsx` now wires the real user-level runtime at this seam:
`createAssistantPlanner({ runtime: new AssistantRuntime(transport) })` posts the
message, the discovered tool catalogue and the page context to
`/api/v1/agentenv/v1/assistant/plan` and returns the same `AssistantIntent`
contract. The component still executes the intents through
`PlatformMcpClient`, applies the danger confirmation and follows navigation
metadata, so the runtime never holds the credential and never executes a tool.

`AssistantRuntime` shares the cookie transport, sets no `Authorization` header
and refuses a non-platform endpoint. The runtime requires no agent environment,
no resource group and no resource session; with no LLM provider configured it
answers `mode: "manual"` and the deterministic planner keeps working, and any
runtime failure falls back to `planPlatformAssistant`. The drawer shows which
mode is live so a person can tell whether a model is answering.

Backend contract: `kubecube-agentenv/backend/pkg/api/ASSISTANT_PROTOCOL.md`.

## Required wiring outside this plugin

`src/main.tsx` declares the plugin. `vite.config.ts` routes `/mcp/platform` to
cube before the `/mcp` prefix. The console chart's nginx configuration owns the
production route; it serves an exact `/mcp/platform` location to cube before
the resource MCP's `/mcp` location. The `/api/v1/cube/platformmcp/` routes are
covered by the existing `/api/v1/cube/` location.

## Verification

Run on the acceptance host (not in the editing Pod):

```sh
cd kubecube-front
npm run format:check
npm run lint
npm run check:ui
npm run typecheck
npm test -- src/plugins/platform-mcp
npm run build
npx playwright test e2e/platform-mcp.spec.ts
```

The Playwright spec intercepts both the platform grant API and `/mcp/platform`,
so it exercises the real transport, automatic navigation, tool confirmation,
grant creation and revocation without a cluster.
