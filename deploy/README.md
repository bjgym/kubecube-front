# Deploying the console

The Helm chart is the only supported deployment path for the console. The image built
from this repository contains the static Vite bundle only; the chart owns the nginx
reverse proxy, health endpoint and cache policy. Do not deploy a second
`kubecube-frontend-modern` Deployment or a second NodePort Service beside the chart.

## What the chart provides

`kubecube-chart` renders, in `kubecube-system`:

- Deployment `frontend`, using `global.images.frontend` and the `nginx-config` ConfigMap;
- Service `frontend-nodeport` on NodePort `30080`;
- `nginx-config`, which serves the History API SPA from `/`, proxies `/api/v1/cube`,
  `/api/v1/audit`, `/api/v1/webconsole`, `/webconsole/api/sockjs`,
  `/api/v1/netmgmt/`, `/api/v1/agentenv/`, `/mcp`, Prometheus and Logseer, answers
  `/healthz`, and redirects legacy `/public` and `/public/` bookmarks to `/`;
- cache policy: `/index.html` is never cached, hashed files under `/assets/` are cached
  for a year, and unversioned `/dev-plugins/` files use `no-cache`.

The image itself therefore needs no `/healthz`, no API proxy and no custom port. It
listens on nginx's default port `80`.

## Build

```shell
# current architecture
make image IMG=<registry>/<project>/frontend:<tag>

# amd64 + arm64 manifest (requires buildx and a registry login)
make image-multi-arch IMG=<registry>/<project>/frontend:<tag>
```

`make image-multi-arch` uses `Dockerfile.multiarch`; the TypeScript/Vite build always
runs on the build host, so no architecture-specific native compilation is involved.

## Install and verify

```shell
helm lint kubecube-chart
helm template kubecube kubecube-chart >/dev/null
helm upgrade --install kubecube kubecube-chart -n kubecube-system --create-namespace
kubectl -n kubecube-system rollout status deploy/frontend
curl -fsS http://<nodeIP>:30080/healthz
curl -fsS http://<nodeIP>:30080/ >/dev/null
```

Then log in through `http://<nodeIP>:30080/` and check the four workspace
selectors, a resource list, the container terminal and the log page. The Live
Playwright suite (`npm run test:e2e:live`) can target the same NodePort through the
`KUBECUBE_LIVE_BASE_URL` environment variable; it does not need a second deployment.

## Live verification prerequisites

The Live suite runs against one reachable cluster and the workspace it is given.
Its defaults match the install it was developed against; another install sets:

| Variable                                                          | Default                                                   | Meaning                                                                             |
| ----------------------------------------------------------------- | --------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `KUBECUBE_LIVE_BASE_URL`                                          | `http://127.0.0.1:4331`                                   | console base URL                                                                    |
| `KUBECUBE_LIVE_USER` / `KUBECUBE_LIVE_PASSWORD`                   | `admin` / (required)                                      | account the suite logs in with                                                      |
| `KUBECUBE_LIVE_TENANT` / `KUBECUBE_LIVE_PROJECT`                  | `digital-retail` / `test001`                              | workspace tenant and project                                                        |
| `KUBECUBE_LIVE_ARCH`                                              | `arm64`                                                   | expected Kubernetes node architecture, e.g. `amd64` on x86-64                       |
| `KUBECUBE_LIVE_CLUSTER` / `KUBECUBE_LIVE_NAMESPACE`               | `pivot-cluster` / `test-gym`                              | workspace cluster and space                                                         |
| `KUBECUBE_LIVE_ALTERNATE_NAMESPACE`                               | `live-alt-space` (created and removed)                    | second space for the scope-transaction case                                         |
| `KUBECUBE_LIVE_MEMBER_CLUSTER` / `KUBECUBE_LIVE_MEMBER_NAMESPACE` | first normal member / discovered by tenant-project labels | cross-cluster cases; those cases skip when the install has no normal member cluster |

The workspace-scoped cases create and remove the objects they inspect (a
Deployment, Pod, PVC, CronJob, Service, ConfigMap, and the disposable second
space), so they do not rely on fixtures in the workspace. The chart-owned audit
component and the logseer feature still need a destination service: the suite
provisions the Logseer adapter under `test-support/logseer-adapter` and points
log search at it, while the audit page needs an Elasticsearch answering at the
configured address (the hotplug Elasticsearch, the webhook env, or the default
`elasticsearch-master.elasticsearch:9200`). The audit feature key is written by
the chart from `componentsEnable.audit`; the audit service itself reports
enabled only when such a destination answers.

In this verification environment the hotplug CRs are in `phase=fail` because the chart
packages they reference are missing from the hotplug package directory. Patching
`kubecube-feature-config` to `kubecube-monitoring: enabled` and `logseer: enabled` is a
**test prerequisite only**; the platform can reconcile the ConfigMap back to the
hotplug state, so it must be re-applied before a Live run. Do not treat the patch as a
durable platform configuration. The Logseer service is the test-only adapter under
`test-support/logseer-adapter`, not a production Logseer deployment.

For a local browser or Playwright run against a remote cluster, forward the chart's
Service instead of hardcoding a ClusterIP:

```shell
kubectl -n kubecube-system port-forward svc/frontend-nodeport 30080:80
# Only needed when the console is served by the Vite dev server rather than by the
# chart's nginx:
kubectl -n kubecube-system port-forward svc/webconsole 19081:9081
```

## Local UI preview

Use `npm run dev` for UI work and `VITE_USE_MOCK=true` for a backend-independent
preview. A local Docker run of the image serves only static files and cannot proxy
the KubeCube APIs; use the chart deployment for end-to-end checks.
