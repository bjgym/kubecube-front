# KubeCube Frontend

[![License](https://img.shields.io/badge/license-MITC-blue.svg)](LICENSE)

KubeCube Frontend is the web console for KubeCube: multi-cluster and multi-tenant
Kubernetes resource management, platform administration, observability, YAML authoring,
log search and browser terminals.

The application is a React 19 + TypeScript + Vite single-page app built on a Cordis plugin
runtime. The former Vue implementations have been removed; this repository now builds and
ships only the React console.

## Architecture

- React 19, Cordis services, TanStack Query 5 and a History API router
- Ant Design 6 and Tailwind CSS 4 with shared design tokens and responsive layouts
- Typed Cordis slots for navigation, pages and cluster tabs; plugin deactivation removes its
  routes and page policies through the same lifecycle
- A floating Plugin Console for non-core built-in plugins and runtime ESM plugins, plus a
  local Plugin Center service for upload/list/delete during development
- Typed API modules that preserve the KubeCube API, session and workspace contracts
- ECharts 6, Monaco Editor and xterm.js loaded behind lazy boundaries
- A single page-policy table for routing and navigation authorization
- Vitest unit tests, Playwright mock/visual E2E and a Live backend suite

## Console plugins

Two optional components render their flows here, and each ships a topic diagram in its own
repository documentation:

| Plugin                                                  | Route                                    | The question its diagram answers                                                                                                                                                                       |
| ------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [Agent application centre](./docs/agent-governance.png) | `/control/agent`                         | How a session is established, when a tool call is refused, how a refusal becomes a request someone can approve, and how an owner or target authority reviews and executes a typed modification request |
| [AI environment runtime](./docs/agent-runtime.png)      | `/control/agentenv`, `/control/baseline` | How an application blueprint becomes a deliverable environment — middleware, build, deploy, model proxy — and how far a failure rolls back                                                             |
| [Network management](./docs/network-management.png)     | `/control/netmgmt`                       | What a business user troubleshooting read-only sees versus what an operator reviewing a write sees, and why incomplete coverage yields an impact preview instead of a permitted write                  |

The plugins are only reachable when their component is installed: `global.componentsEnable.mcp`
for the agent surface, `netmgmt` and `agentenv` for the other two — all `"false"` in a default
chart install. The route policies live in `src/config/policy.ts`, so an offline console still
shows Shells, workloads and audit without any of the three.

### Network policies

Platform, tenant and project administrators can open the read-only network workspace at
`/control/netmgmt` when the component is enabled. Ordinary users can ask their tenant or
project administrator to diagnose a path. Include the source, destination, namespace,
protocol and port. Ask a platform administrator to review proposed changes in Cluster
Detail and verify that the deployment profile matches the detected policy APIs.

Cluster Detail provides a read-only policy inventory at `/platform/cluster/:cluster/network`.
It reads standard NetworkPolicy objects through the resource API and can display rules
and matching Pods even when the optional network management service is unavailable.

With network management enabled, the cluster tab opens the policy inventory.
Search by policy, namespace, workload, label or port. The workload view groups
current Pods by their direct controller. Select a workload to check its replicas,
labels, declared ports and applicable policies. Network analysis contains topology,
published paths and exposure filters. Environment and coverage shows policy APIs,
the network profile, missing inputs and access checks.

Check a connection by source, destination, protocol and port. The result separates
source egress and destination ingress. These are configuration-derived assessments.
The console does not observe traffic or attribute packets to individual rules.

In Cluster Detail, select a namespace to start a draft or use a denied connection
to prefill the workload wizard. Check the generated selectors. Keep the existing
allowance to create another policy, or replace a specific eligible rule in place.
The form and JSON editor support more complex policies. Switching to another view
keeps the draft within the current session and expires the preview. Review internal
and external connectivity changes, export rollback material and acknowledge possible
interruptions before submitting. Recheck the original path after submission.

Deploy a matching network service before enabling the new console. Check that the
workload inventory loads and that the policy list returns `spec`. Older services
can still supply rule counts, but cannot provide reliable workload selections
or separate endpoint verdicts. The workspace at `/control/netmgmt` stays read-only.

## Requirements

- Node.js 22.12 or later
- A KubeCube deployment for real API access

## Install and run

```shell
npm ci
npm run dev
```

Open `http://localhost:4330/`. The development server uses History API routes.

Copy `.env.example` to `.env.local` to change API proxy targets. The available targets
are the Cube API, monitoring, Logseer, WebConsole and audit services.

For a backend-independent UI preview, set the following in `.env.local`:

```dotenv
VITE_USE_MOCK=true
```

Mock mode is for interface verification only. It does not validate Kubernetes behavior,
permissions or backend compatibility.

To exercise the local Plugin Center, run the development server and plugin service in
separate terminals:

```shell
npm run dev
npm run plugin-server
```

The plugin service listens on `127.0.0.1:3456`; Vite proxies `/plugin-center` to it. Runtime
ESM plugins execute same-origin and are trusted code. The chart serves unversioned files from
`/dev-plugins/` with `no-cache`.

## Verify

```shell
npm run format:check
npm run lint
npm run typecheck
npm test
npm run build
```

Run the Chromium end-to-end suite:

```shell
npx playwright install chromium
npm run test:e2e
```

The suite starts a mock-backed development server when one is not already running and
covers login, workspace selection, cross-cluster scope, resource lists and details,
workload/Service/Ingress/Secret/NetworkPolicy/AlertmanagerConfig guided editors,
container and PVC details, Monaco YAML editing and importing, platform administration,
role bindings, audit sorting, quota capacity hints, Dashboard CR panels, Logseer task
filtering, the network-management policy/impact views and mobile overflow.

The behavioural suite also covers History API shell geometry, the four-level scope selector,
the native netmgmt and agentenv plugins, built-in plugin deactivation/reactivation and runtime
ESM install/uninstall. Use `npx playwright test --grep-invert "visual regression"` for that
subset; it starts both Vite and the Plugin Center service.

Visual baselines are host-rendered and reviewed by eye. The committed snapshots were generated
with Chromium on macOS; after an intentional styling change, regenerate and review them on
your platform with:

```shell
npx playwright test e2e/visual.spec.ts e2e/visual-extra.spec.ts --update-snapshots
```

The Live suite exercises the same UI against a running KubeCube API. Start the console
with a live target (for example through an SSH tunnel), then set the account explicitly:

```shell
KUBECUBE_LIVE_BASE_URL=http://127.0.0.1:30080 \
KUBECUBE_LIVE_USER=admin \
KUBECUBE_LIVE_PASSWORD='<password>' \
npm run test:e2e:live
```

`VITE_USE_MOCK` must be `false` and the API proxy targets must point at the KubeCube
endpoint used by the console. The Live suite is not part of the mock `test:e2e` run and
does not ship credentials.

To check resource groups alone, run `npm run test:e2e:live -- e2e-live/agent-groups.spec.ts`.
Set `KUBECUBE_LIVE_CLUSTER`, `KUBECUBE_LIVE_TENANT`, `KUBECUBE_LIVE_PROJECT` and
`KUBECUBE_LIVE_NAMESPACE` to a test workspace on the control cluster. The test creates
and removes a resource group and two ConfigMaps. Set `KUBECUBE_LIVE_GROUP_USER=1` to
also check access with a temporary local account. This requires permission to create
and delete users. The test assigns no roles and removes the account during teardown.

For the Helm overlap check, set `KUBECUBE_LIVE_GROUP_HELM_RELEASE` to a disposable
release named `rg-live-xxxxxxxx-xxx` (lowercase hexadecimal digits). It must manage
only one ConfigMap named `<release>-root` in the test namespace, with the Helm
managed-by label, no group label and only `data.marker: <release>`. The test uses
this ConfigMap as the parent, adds a child, checks both membership paths and
removes the group association. The fixture owner retains the release and parent
ConfigMap for teardown. Never use an application release for this test.

## Container image

The bundle is built inside the image, so a local production build is not required:

```shell
docker build -t kubecube/frontend:dev .
```

`make image` builds for the current architecture. `make image-multi-arch` uses
`Dockerfile.multiarch` to build and push an amd64+arm64 manifest. Set the product name at
build time when needed:

```shell
docker build -t kubecube/frontend:dev --build-arg VITE_BRAND_NAME="My Cloud" .
```

The image is a static bundle behind stock nginx on port 80. The Helm chart is the only
supported deployment path: it supplies the nginx reverse proxy, `/healthz`, cache policy
and the NodePort Service. See [deploy/README.md](deploy/README.md) for the build, install
and verification contract.

## License

Copyright 2021 KubeCube Authors

Licensed under the MITC License. See [LICENSE](LICENSE).
