# Platform MCP assistant and personal-centre grants

This plugin owns two surfaces. They share the platform MCP client but never
touch the resource MCP.

| Surface             | Where                                          | Server contract                                                        |
| ------------------- | ---------------------------------------------- | ---------------------------------------------------------------------- |
| KubeCube assistant  | global floating drawer                         | `GET /api/v1/agentenv/v1/assistant` (status), same-origin assistant WS |
| Platform MCP grants | `/settings/platform-mcp` (个人中心 → MCP 接入) | `/api/v1/cube/platformmcp`                                             |

The assistant discovers its tool directory from the browser's `/mcp/platform`
`tools/list`, then opens the same-origin WebSocket at
`/api/v1/agentenv/v1/assistant` on the first question of each drawer open. It
sends `start` with `{name, description, inputSchema}` for every discovered tool
before the first `prompt`, which carries the message and page context. The
console JWT continues to ride in the HttpOnly cookie; no `Authorization` header
is added and no credential reaches the prompt.

The server can only ask for a tool by `{type: "tool", id, name, arguments}`.
The browser checks `name` against the actual directory before doing anything,
answers an unknown tool with an MCP error result and never executes it. A tool
is confirmed before execution when its MCP annotations do not declare it
read-only, or when it carries `destructiveHint` / a mutation-shaped name. The
browser calls `/mcp/platform` and relays the raw MCP `tools/call` result object
as `{type: "result", id, result, isError}`. The platform server still performs
the live RBAC check; confirmation is a console-side guard, not the authorization
boundary.

A tool result that carries `structuredContent.navigation` (or
`_meta["kubecube.io/navigation"]`) opens the associated console page and stages
its draft. Declining a confirmation closes the assistant connection and stops
the turn. Closing the drawer closes the connection and clears the conversation,
tool directory and transient confirmation state. The old `/plan` protocol,
deterministic planner and local fallback are removed; the assistant does not
have a plan-based degradation path. The status `GET` interface remains for the
drawer's model/invariant display.

The personal-centre page lists only the caller's platform grants, creates a
grant with a one-time token, shows the client configuration through the shared
onboarding dialog, and revokes a grant. It links to the normal agent
environment and resource-group management pages without replacing them.

The assistant never calls `/mcp`, `/api/v1/cube/agentsessions/.../token` or any
resource-side agentenv endpoint. Its only agentenv path is the assistant
WebSocket/status pair above.

## Required wiring outside this plugin

`src/main.tsx` declares the plugin and `index.tsx` owns the runtime plus browser
MCP client. `vite.config.ts` routes `/mcp/platform` to cube before the `/mcp`
prefix. The console chart's nginx configuration owns the production route; it
serves an exact `/mcp/platform` location to cube before the resource MCP's `/mcp`
location. The `/api/v1/cube/platformmcp/` routes are covered by the existing
`/api/v1/cube/` location, and `/api/v1/agentenv/` already routes to agentenv.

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
and mocks the assistant WebSocket, so it exercises the browser transport,
tool confirmation, automatic navigation, grant creation and revocation without
a cluster or a live model.
