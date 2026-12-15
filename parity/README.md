# Console parity baseline (historical)

This directory is the auditable migration checklist from the Vue 2 console to the
Vue 3 console. The legacy Vue 2 tree has been removed; this record is retained so the
operation coverage, request contracts and evidence stay reviewable.

## Status values

Only these values are valid in `matrix.md`:

- `Implemented` — the console entry exists, but no browser or backend evidence yet.
- `Mock verified` — unit or Mock browser evidence exists; no live backend evidence.
- `Live verified` — the operation passed against a real KubeCube backend.
- `Intentional difference` — the legacy behavior is deliberately not reproduced; the
  reason is recorded in the row.
- `Blocked` — an external dependency prevents verification; the dependency is named.

`gaps.md` records surfaces that do not yet have a console entry. A row moves into
`matrix.md` only after the entry exists.

## Evidence commands

```shell
cd kubecube-front
npm run format:check
npm run lint
npm run typecheck
npm test
npm run test:e2e
npm run test:e2e:live
npm run build
```

The live suite needs `VITE_USE_MOCK=false`, a running KubeCube endpoint, and
`KUBECUBE_LIVE_PASSWORD`. Credentials are never committed.

## Live evidence is partial

`e2e-live/live.spec.ts` used to drive the removed Vue console -- `.el-*`
selectors, Vue-only headings and a three-step wizard that no longer exists -- so
it could not pass against this tree, and every `Live verified` row recorded a
run of a suite that was no longer there. The assertions have since been aligned
with the React surfaces: zero `.el-*` selectors remain and the suite lists 30
tests.

On 2026-12-14 and 15 the suite was run against a real single-cluster install
(`https://10.211.55.5:30444`, k0s 1.28.15). It reads its workspace from
`KUBECUBE_LIVE_*` and provisions the objects it inspects. The last full run
(2026-12-15) reported 23 passed, 2 passed on retry (ConfigMap, Service) and 3
skipped (cases that need a reachable member cluster). Two failed on shared-VM
state rather than on the console: the dashboard while another operator had
scaled the monitoring stack to zero (it passed earlier while Prometheus data was
present), and the API-contract tenant delete while the `vtenant` webhook could
not list projects across the abnormal member clusters. Passing cases cover the
resource API contracts (on earlier runs), CRD list, namespace overview, alert
config CRUD, audit sort/export, log search, stream and LogConfig creation,
deployment list/detail/YAML, pod log, platform administration, node drain,
four-role identities and URL boundaries, the transactional dirty-editor scope
change, CronJob drill, PVC detail, container terminal, concurrent 401,
ConfigMap, Service selector retention and the structured create forms. See
`gaps.md` for the row-by-row status.

No row in `matrix.md` is promoted to `Live verified` from this run: several
cases still depend on fixtures the shared VM does not have, and the chart and
audit changes that unblock the last two are not rolled out through Helm yet.

## Rules

- A guided editor is not complete because the advanced YAML mode can express the field.
- A request row records method, path, query/body shape and response parsing.
- An edit must preserve unknown fields and fields the user did not touch.
- A legacy surface that is commented out, unreachable or broken is recorded as an
  intentional difference, not copied mechanically.
- Backend-corrected legacy bugs are not reproduced for compatibility.
