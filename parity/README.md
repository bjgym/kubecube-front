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
with the React surfaces: zero `.el-*` selectors remain and the suite lists 39
tests.

On 2026-12-14 and 15 the suite was run against a real single-cluster install
(`https://10.211.55.5:30444`, k0s 1.28.15). It reads its workspace from
`KUBECUBE_LIVE_*` and provisions the objects it inspects. Earlier on 2026-12-15,
with the test patch enabling logseer, the suite reported **48 passed, 3 skipped
and 0 failed**. A rerun at 23:33 PST the same day reported 45 passed, 3 failed
and 3 skipped: the three failures are the log-search, logconfig-wizard and
log-stream cases because the shared VM's `kubecube-feature-config` then had
`logseer=disabled`, so those pages answered 无权访问. The skipped cases initially needed a
reachable cluster-grain member with a workspace in the project. The live-only defects found along the way were
fixed in the console (a Job's Pods dialog field selector the API rejects, a missing
logseer plugin injection, the audit export reading a Blob as text, and a create
editor that remounted while the scope was still loading, member management losing usernames because the users endpoint answers with a flat name, project grants recorded as tenant scope because the binding translation checked the parent tenant label first, project creation sending an empty required description, a member removal that looked up a stale RoleBinding list immediately after the role changed, a CSV import whose selected file was stored as a raw RcFile without originFileObj so the import button sent no request), in the audit service
(enablement no longer waiting for a removed hotplug entry; export offset and
admin return) and in KubeCube (tenant/project deletion warning no longer failing
on a member that cannot answer). The dashboard passed after the shared VM's
monitoring stack was brought back to one replica of Prometheus and thanos
receive/query.

On 2026-12-21 the cluster-grain member `member-arm64-6002` came back normal.
A platform administrator created and onboarded a workspace for the live
tenant/project on it (`live-member-space`, holding `live-member-pod`). The run
also carried the console image with the flat `/user` name fix (commit
`b36756358`), restored the host logseer adapter, enabled `logseer` in the VM's
feature config, and temporarily gave the netmgmt pod a trailing-dot Cube URL to
avoid the resolver search suffix (chart fix `d388cfc2d`). After aligning the
stale live selectors, the full suite at 15:32 Asia/Shanghai reported **51
passed, 0 failed and 0 skipped**. The quick start, all three logseer cases and
the member cases now pass.

`matrix.md`'s Modern entry column names the current files under `src/` (or the
Dockerfile for the build rows), not the removed Vue component names. The matrix
carries `live:` evidence and `Live verified` on the rows whose operations the
passing suite actually exercised (65 rows). No row is `Blocked`; rows the suite
does not touch stay `Mock verified`, and a page load alone does not promote a
row. The chart, audit and KubeCube changes that unblocked the run — including
the netmgmt FQDN fix — are not rolled out through Helm yet.

## Rules

- A guided editor is not complete because the advanced YAML mode can express the field.
- A request row records method, path, query/body shape and response parsing.
- An edit must preserve unknown fields and fields the user did not touch.
- A legacy surface that is commented out, unreachable or broken is recorded as an
  intentional difference, not copied mechanically.
- Backend-corrected legacy bugs are not reproduced for compatibility.
