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

On 2026-12-14 the suite was run against a real single-cluster install
(`https://10.211.55.5:30444`, k0s 1.28.15). These passed: the API contract
suite, CRD list, pod log cursor (against the `test-gym` scope fallback, not a
real log read), login/logout/password reset, identity retry, SSO callback,
expired session, concurrent 401 redirect, platform administration pages,
four-role identities and URL boundaries, node drain, global alert config CRUD,
ConfigMap create/delete against `test-gym`, the structured create-form
headings and the netmgmt policy editor entry, and the dashboard Prometheus
panels after the frontend nginx resolver fix was rolled out to the host. The remaining tests are blocked by
environment and fixtures (member clusters abnormal; the tests scope to
`kubecube-system`/`default`, which are not workspace namespaces; monitoring and
logseer routes behind an nginx resolver bug that is fixed in `kubecube-chart`
7f79595fb but not yet rolled out; the chart has no `audit` hotplug component;
and the transactional dirty-editor test asserts a behavior the React console
does not implement). See `gaps.md` for the row-by-row status.

No row in `matrix.md` is promoted to `Live verified` from this partial run.
Run `npm run test:e2e:live` after the chart fix and fixtures land, and record
which rows pass before restoring any `Live verified` status.

## Rules

- A guided editor is not complete because the advanced YAML mode can express the field.
- A request row records method, path, query/body shape and response parsing.
- An edit must preserve unknown fields and fields the user did not touch.
- A legacy surface that is commented out, unreachable or broken is recorded as an
  intentional difference, not copied mechanically.
- Backend-corrected legacy bugs are not reproduced for compatibility.
