# v1.3.58

- Show only the `租户` selector (hiding `项目`, `集群`, and `空间`) in the header scope bar on `/control/agentenv/llm`, keep tenant switches on `/control/agentenv/llm` instead of redirecting to `空间总览` (`/namespace`), filter `LLM Provider` rows by selected tenant (while keeping `platform` providers visible), show tenant name on tenant-scoped rows, and tighten `LLM Provider` table column widths (`scroll.x: 960`).
- Cube chart `1.1.135` pins `frontend:v1.3.58@sha256:18c0306ef3e37f43f647c070d0dc137c915ecb7af92d4b5351751eab23fbd4b0` for `linux/amd64` and `linux/arm64`.

# v1.3.57

- Redesign `LLM 配置`: decouple `LLM Provider` from project/cluster/namespace (move `EnvironmentSelect` and troubleshooting popover into `环境虚拟 LLM Key`, move `全平台小助手基础环境模板` to `环境模板` → `模板列表`), rename `上游 LLM Provider` → `LLM Provider`, `默认上游协议` → `客户端协议`, `默认上游 Base URL` → `默认 Base URL`, `客户端格式` → `上游格式`, hide `gemini` from UI dropdowns, drop redundant `上游协议` from compatible routes with blank default Base URL and origin-change API key warning, add `拉取模型` merge-append picker (`POST /v1/llm/providers/fetch-models`), and default new/fetched model `context_window` to `1000000` (1M).
- Cube chart `1.1.134` pins `frontend:v1.3.57@sha256:7b7226f5f2ac3a862ff0cbf8d49c01ed90bd927f975c88ee47806d89577d06a3` and `agentenv:v0.1.35@sha256:2e03f0938243e26df223d2e4cce272b22429f82dc4fdc57fbab1f48e283f7860` for `linux/amd64` and `linux/arm64`.

# v1.3.56

- Tighten `镜像目录` table column widths (`scroll.x: 920`) so the fixed-right `操作` header never overlaps `引用模板` at `1280×720` or `1440×900`.
- Cube chart `1.1.133` pins `frontend:v1.3.56@sha256:22ad51c9a7773d324f4021b756383e896f1502a766061f3ef0c2c4f8c9cd50a6` for `linux/amd64` and `linux/arm64`.

# v1.3.55

- Fix horizontal clipping on the `镜像目录` tab info banner (`grid-cols-1`, `min-w-0 break-words`) and invalidate `['agentenv', 'runtime-images']` whenever an environment template is saved or deleted so reference counts update immediately.
- Cube chart `1.1.132` pins `frontend:v1.3.55@sha256:9353a5c6003e908da21ea0e717771017c0ba37f3432bf40b00079ea943f5060c` for `linux/amd64` and `linux/arm64`.

# v1.3.54

- Unify sidebar menu and template labels from `运行时模版` / `运行时模板` to `环境模板` (route `/control/agentenv/templates` unchanged).
- Add `镜像目录` tab inside `环境模板` displaying read-only Helm-Chart-managed presets (`agentenv-runtime-ubuntu`, `agentenv-runtime-work`) plus dual-scope (`platform` / `tenant`) custom runtime image CRUD with reference-count delete protection.
- Replace the template editor `AutoComplete` with grouped `RuntimeImageSelect` (`预置镜像` / `自定义镜像目录` / `其他镜像（手动输入）`) with readable short names, full-ref source hints, and clean edit/disabled echo.
- Split `网络策略与模型（可选）` into a collapsed `模型配置（可选）` panel placed above `开发工具链（可选）` and `网络策略（可选）` at the bottom.
- Cube chart `1.1.131` pins `frontend:v1.3.54@sha256:bcd66fa16ed16efbb6b4be059fc32bfc7061dc7acbba4ca673aeef643e751bb0` and `agentenv:v0.1.34@sha256:6841285a472a7634330c6cca6e9bec8dd28559dae9fe1e25462fb198edcd1f02` for `linux/amd64` and `linux/arm64`.

# v1.3.53

- Replace legacy `Git 凭据 Secret` inputs in environment template and custom environment creation modals with protocol-aware `GitCredentialSelect` backed by `integration_credential` (`git_https` / `git_ssh`), with URL protocol auto-detection, host-match sorting, incompatible selection auto-clear, `刷新` / `去新建凭据` shortcuts, and read-only bound credential labels on preset templates.
- Add `测试连接` / `测试连通性` actions wired to `POST /v1/credentials/{id}/test?tenant=<tenant>` and clarify SSH `known_hosts` (`accept-new` when omitted). (`v1.3.52` was superseded before deployment because it omitted the `tenant` query parameter.)
- Cube chart `1.1.130` pins `frontend:v1.3.53@sha256:94acda22a6fa5830d2b61ff2fd0268d56b928582d0a0d798431abad3621da0f0` and `agentenv:v0.1.33@sha256:f91f0f07538216b72acbf9720ccba3505908f230a48e5dd64071c59ef2c330fb` for `linux/amd64` and `linux/arm64`.

# v1.3.51

- Fix the final 2px truncation dots on the `类型` pill (`ellipsis: false`, `118px`) and `续期` button spacing inside the `操作` column (`412px`).
- Cube chart `1.1.129` pins `frontend:v1.3.51@sha256:eccc30bd59356997ff38f5a564851cc1635dcd79dc273c379e8da7f57d2c3904` for `linux/amd64` and `linux/arm64`.

# v1.3.50

- Unify 「工作环境」 list visual design across managed AI environments and custom sandboxes: consistent 2-line `环境` and `命名空间` cells (`所有者` shown on all rows, noisy `• 未归档` pill removed), calm low-saturation `类型` pills (no yellow/blue warning collision), unified `<StatusBadge>` lifecycle labels (`运行中` / `已停用` / `已到期` / `准备中` / `清理中` / `启动失败` / `已删除`) with expiry underneath, fixed-slot vertical alignment (`AI 工作台` / `重新启动` spacer, `云端 IDE`, text-only secondary actions including always-present `详情`, right-aligned `...`), elastic ultrawide column layout, and continuous selected/hover row backgrounds.
- Cube chart `1.1.128` pins `frontend:v1.3.50@sha256:4434af8a3be06d82b6aee2fc67529658ecc92ce87a1660510ee7f5ba5a96a435` for `linux/amd64` and `linux/arm64`.

# v1.3.49

- Tighten 「工作环境」 table column widths (`scroll.x: max-content`, hide `过期时间` into the status cell below `1380px`, and move the legacy `新建托管工作环境` action link into the disabled `云端 IDE` Tooltip) so `1280×720` and `1440×900` viewports render without clipped columns or internal horizontal scrolling.
- Cube chart `1.1.127` pins `frontend:v1.3.49@sha256:f1f26f434d49689f7832e1728e516275e182395391b378fccc6e018763390999` for `linux/amd64` and `linux/arm64`.

# v1.3.48

- Unify 「运行时实例」 and 「AI 工作环境」 into a single 「工作环境」 sidebar entry (keeping `/control/agentenv/environments`, bookmarks, RBAC and backend APIs unchanged).
- Replace the split create dropdown with one 「新建工作环境」 modal offering 「快速创建（推荐）」 and 「自定义配置」, auto-switching to custom mode with a gentle notice when the namespace lacks an AI pool or default model.
- Keep an iconified 「云端 IDE」 button visible on every row (with clear disabled reasons for stopped AI environments and legacy `ephemeral` / `external_root` volumes), add filter pills (`全部` / `含 AI 工作台` / `IDE 可用` / `自定义沙箱`), rename 「接入 AI」 to 「接入外部 Agent」, and consolidate secondary actions into one 「更多」 menu.
- Cube chart `1.1.126` pins `frontend:v1.3.48@sha256:4fa8780a09a79e88f2376f7071a7bd821c9b9f0fa293534d3be9358fe86eff5a` for `linux/amd64` and `linux/arm64`.

# Unreleased

- Enable a resource group sandbox in the session wizard, inspect replicas, take control and review verified business changes in the existing approval queue. Deploy the matching Cube and MCP builds together.

- MCP onboarding opens the dsh tab by default for resource sessions, platform grants and AgentEnv credentials. Merge the generated client entry into `~/.dsh/cordis.patch.yml`. Replace the matching entry after token rotation and keep the file out of version control.

- Manage Helm releases from the workspace. Browse Git, HTTPS, OCI and offline charts, review changes, submit for approval, compare revisions and roll back. Platform administrators can manage repositories, project grants and namespace approval rules.

- Manage AI working environments and their runtimes in a single row under 智能体环境 → 运行时实例. Choose 新建环境 to create either kind of environment. Existing AI environment bookmarks open the combined list with the same workspace selection.

- Ship the on-demand companion Cloud IDE for AgentEnv: open a managed workbench from the runtime list, AI workbench and runtime details, share the `managed_v1` workspace PVC and `mise` toolchain with the runtime, keep work across IDE restarts, renew in place, reset the IDE separately, preview services through `ide_port`, and use the official `agentenv-vscode` extension for dual terminals, Runtime-managed processes, middleware and Browser Sidecar views, offline Go/Java/Python/Node LSP and F5 debugging, Git shadow task diffs/reverts, and opt-in S3 `tar.zst` archive recovery. `KubeCube/` has zero Cloud IDE changes.
- Chart `kubecube-1.1.125` (`appVersion: 1.8.30`, aligned with `origin/master` `95eaba0e` `cube:v1.8.30-amd64` & `mcp:v0.1.15-amd64`) pins formal dual-arch (`linux/amd64`, `linux/arm64`) images on `docker-hub.gitee.work/gitee-test/`: `frontend:v1.3.47@sha256:bf218b65dbb0d796257dc49eb482af3ba6fc0b0bdd9bca43e9c0dc88acb7d99b`, `agentenv:v0.1.32@sha256:d7487cffe208f841edaaaff74033496207f356de9fc82fc221b9a563557674b0`, `agentenv-envd:v0.1.11@sha256:f8c315e512f33d8e28290161765465b4ff5693b46f633803cc423b08fbddfd7f`, `agentenv-browser:v0.1.2@sha256:eec0f273d6aca87fbdb91ba8b13c0473f2fdaa929266b5df3be38c18fa13ee2e`, `agentenv-runtime-ubuntu:v0.1.10@sha256:d3a5b7d9779e64140d570fe6421b70fda76625d0a8b54354d492d87727b28eb2`, `agentenv-ide-vscode:v0.1.6@sha256:e311edbcaae9c17f991be92e8a8283019bc9af5d3d25c751642584e389f0b0f7`. The `agentenv-mise` OCI `ide-presets` catalogs (Go / Java / Python / Node, 7 VSIX per arch) are `cube-m2-amd64-ide-f196db0b-1` (`sha256:41b637bce3527b0cf1a2289b781a783e93859a12acaa75edb17390e20919f98a`) for AMD64 (Cube) and `vm-m2-arm64-ide-v1` (`sha256:7271722092bce7f54dc17043183b5111168d1f0348c23306b52685c6b3f2ed10`, imported via `mise-layout-m2-ide-v1`) for ARM64 (VM).

# v1.3.44

- Keep session-based Helm permissions from v1.3.43-amd64 and the sandbox changes from v1.3.42 while restoring the Cloud IDE controls on the runtime list, workbench and details. Add English translations for the new approval settings.
- Cube chart 1.1.122 uses `frontend:v1.3.44@sha256:520846c465314dcf4e42e3cd859389bc7f6f05ed48350966ffb4b209118952a5` for AMD64 and ARM64.

# v1.3.41

- Restore Cloud IDE actions in the runtime list, AI workbench and runtime details. Keep task history and open editors during in-place renewal. Allow separate IDE resets and port previews.
- Restore keyboard focus to the workbench after starting a task so Escape still closes the dialog.
- Cube chart 1.1.118 uses `frontend:v1.3.41@sha256:4a51fb48436b099efb1b5e7be27e9e8509d52a91e92ea17c94a5bdff0bab5fef` for AMD64 and ARM64.

# v1.3.31-amd64

- Chart 1.1.96 pairs this console with `agentenv:v0.1.28@sha256:bd05402e5ba66b212caa7d731565510aa2dcd643b6928d3a2a0ab13585780883` for the optional independent Cloud IDE domain.

- Chart 1.1.95 keeps this console image and pairs it with `agentenv:v0.1.27@sha256:238b63567b25194afc35ee390153f570ed4bdf84a6ca0b0f75ee2163ef352208` for the Cloud IDE and formal QA lock.

- Open, inspect and stop Cloud IDE from AI and general environments. Show workspace locks and provide IDE port previews, separate IDE reset and managed workspace settings.
- Keep the active runtime visible when renewing an AI environment.
- The Cube overlay pins `frontend:v1.3.31-amd64@sha256:2b7939f88e232d9510aa298df82c723b00ca84213051f81416beb398aaa0928e`.

# v1.3.23-amd64

- Use unified session endpoints and expose approval settings for Gateway sessions.

# v1.3.22-amd64

- Restore session approval defaults, decision timeouts and resource rules in the policy page alongside change approval counts.

# Frontend image v1.3.20-amd64

- Use one session wizard, batch approval rules and explicit AI connection. Preserve approval settings on clone and rebuild.

# V2.0.0

## Fix

- 平台治理 → 操作审计 opens on every audit event the platform administrator may read; the time range stays 全部时间 until one is selected, and 重置 returns to it. Event times from every producer render on the same clock: Cube and AgentEnv store milliseconds, older webconsole and Kubernetes records keep seconds, and both display correctly.

- Switching between English and Chinese updates the open console page, menus, table headings, dialogs and browser tab title. Resource names, logs and other user or server data keep their original text.

- In 组规则 → 操作上限, search by the displayed operation name or its API value. Both 重启 and `restart` find the same operation.

- The AI working environment dialog shows the default model and its source. Users can choose another available model and see it in the environment list. Deploy the matching AgentEnv API first. Check that switching templates or namespaces clears a manual model selection and that a workspace with no models blocks creation.

- Users can choose a runtime template when creating an AI working environment. The dialog waits for a workspace selection and explains denied access. Install the matching AgentEnv API and migration 0028 first. Check that the template name remains visible after restarting an environment.

- Frontend v1.3.8-multi keeps the runtime template list open and refreshes it when the workspace tenant changes.

## Feature

- Choose 永久 for a tenant, project or resource group session without a group lifetime limit. Upgrade Cube first. After extending a session, issue a new token and update the client. Sandboxes keep their own deadlines.

- Tenant and project sessions can use the AgentEnv gateway through `/mcp`. Select a personal, CI or fixed-environment scope and confirm the gateway tool list in the server preview. Gateway calls run directly after authorization. The existing AgentEnv endpoints remain available while users rebuild credentials as sessions.

- 资源组 lists Helm releases alongside group members. Use 添加资源 to associate a release and expand its row to review the objects it manages. The console counts releases separately and shows each matching object once in search. 解除关联 keeps the release and its resources intact.

- 资源组 opens on the selected group's resources. Expand a resource to see what it brings into the group, or open 组规则 for access settings. The group menu lets authorized users edit the display name and description or delete an empty group after checking dependencies. Session records, including those needed for rebuilding ended sessions, block deletion.

- AI 工作环境 under 智能体环境 lists independent environments by workspace and owner. Users can create several environments in one namespace and manage tasks, renewals, restarts and removal by environment ID. Deploy the matching agentenv API and database migration 0021 with this console. Stop any migrated environment marked 待清理 to revoke its previous session before restarting it.

- AI read and one-time modification requests are private to the session owner until they explicitly ask an authorized reviewer for help. Deploy with the matching Cube API that returns `decisionAction` for reads and `escalate` in modification actions. Verify that an owner can decide in scope and another account sees only requests forwarded to it.

- Frontend v1.3.17-multi supports per-repository branch and commit overrides and collapsible runtime settings. The environment list shows the runtime Pod on hover and keeps reset actions behind the preview dialog.

- Network management opens on the policy inventory. The workload view, directional diagnosis and guided policy editor use the workload inventory, policy specs and endpoint assessments in the matching netmgmt service. Deploy the service first and check that the workload list resolves Pod labels before using the wizard.
- Review changes to existing allowances, acknowledge possible interruptions and recheck the original connection after submission. The editor preserves existing owner references during updates.
- Cluster Detail and network management share a searchable NetworkPolicy inventory with rule summaries and matching Pods. Operators can diagnose a path, preview a change and repeat the same diagnosis after submission. Creating a policy requires an explicit namespace.
- Policy editing preserves advanced selectors in JSON mode. Exposure and impact views distinguish missing evidence, empty port lists and unrestricted access.
- Frontend v1.3.9-multi moves providers and environment virtual keys to 智能体环境 → LLM配置. MCP, integration credentials and the built-in registry remain under MCP 与集成凭据.

- Frontend v1.3.7-multi lets users copy a runtime template, edit the draft and save it as a separate template.
- Frontend v1.3.6-multi adds a per-model Responses option for Chat providers and selects the Ubuntu v0.1.2 runtime.
- Frontend v1.3.5-multi distinguishes runtime bootstrap failures from Pod readiness and refreshes provisioning status.
- Frontend v1.3.4-multi uses searchable workspace tenant lists for Multica and Mesh credentials.
- Frontend v1.3.3-multi validates runtime names and checks manually entered source namespaces before provisioning.
- Frontend v1.3.2-multi loads mock data only in mock mode so the login page can open on HTTP NodePorts without crypto.randomUUID.

- let resource groups contain ordinary Kubernetes resources and custom resources as well as environment anchors: the add-member dialog offers top-level anchors, workload/configuration kinds and discovered custom resources, submits several selections in one batch, folds any declared member's derived descendants under it, and lets any declared member be released; namespace-grain workspaces can add ordinary members while still refusing environment anchors.
- let the resource-group add-member dialog declare several environment anchors in one submission: the picker accepts multiple candidates or manually entered environment IDs, submits one declaration per anchor, keeps failed anchors selected for retry with their resolved errors, and refreshes the member list, counts and candidates once after the batch.
- fold automatically included group members under the manually added member that brought them in: the member list shows only manually added resources by default, and expanding a manual row reveals its derived descendants while search still filters all members.
- let people create and edit a resource group's template policy from the 资源组 surface: both normal and cluster-grain groups offer allow/deny lists for environment and middleware template names (restricted namespace-grain workspaces do not), the group overview shows a one-line policy summary, the group detail 高级配置 holds an editable policy panel, the form trims and de-duplicates names and refuses a name that is both allowed and denied before saving, and the mock API stores and enforces the same policy when creating groups and declaring environment anchors.
- trim the resource-group list status column to one concise status: an empty group reads 空组 instead of the verbose Ready and Pending explanation, while a group with members keeps its phase badge; the full condition text stays on the group's detail page.
- make every resource-group row in 智能体申请中心 open the group's detail page, not only its name link; the member expand button still expands the group's member list in place without navigating.
- move 智能体申请中心's 资源组, 审批 and 策略 from an in-page tab control into a 工作空间 sidebar submenu at `/control/agent/resource-groups`, `/control/agent/approvals` and `/control/agent/policies`: the three entries share the page's existing identity and namespace-grain rules (策略 is manager-only, grain keeps 资源组), and old `/control/agent?tab=...` bookmarks plus the legacy session, permission, change-request and request paths still land on the surface they name.
- move 智能体环境, 基准环境 and 智能体申请中心 out of 资源控制台 into the 工作空间 rail: their sidebar groups and pages belong to the workspace area, the workspace icon stays active on their `/control/*` URLs, and the resource console keeps the workload, monitoring, logging, network and other control menus.
- present the session mode whose API value is `readonly` as 读取与申请 in full
  workspaces, with the hint that it reads objects, events and logs, can submit
  permission requests or change requests, and cannot write directly. The
  session list, create/rebuild dialog, group default mode and overview, and
  permission simulator use the word; the namespace-grain workspace keeps 只读
  because its request and approval paths are unavailable, and the API value
  stays `readonly`
- add the AI modification centre at `/control/agent?tab=approvals&approval=modification`: an owner queue, target-authority queues and a manager-only `策略` tab that holds only the tenant, project and platform `ModificationApprovalPolicy` guardrails (session policies are no longer separate objects listed there), with guardrail settings moved out of 审批. The primary card shows the server-generated typed change, target, quorum, deadline and `willExecute`; consent, approve, reject and cancel actions, approval progress, terminal, timeout and unknown states, polling and deep links all use server-derived `access`, `decidable` and `remainingApprovals`. Default-approved requests render a distinct 默认审批通过 badge with 会话策略 (the `AgentSession` carrying the embedded policy), its session reference + UID, owner/executor and tool, suppress consent/approve/reject/cancel controls and misleading human approval progress, and show their Executing or terminal state; `status.defaultApproval.policy` and `status.policies` reference that session rather than a `map-session-*` object, and the server message states `default-approved by session policy <session ns>/<name>; executing once as <owner>`. Full YAML and diff stay in a collapsed read-only technical panel, and an ordinary session owner reaches 资源组 and 审批 without exposing queues or controls they cannot use.
- move the per-session default approval onto the session itself as `AgentSession.spec.modificationApproval` (default action, decision timeout, allowed request tools and up to 32 default-approved declared members): the owned session row's `审批策略` action opens an editor that replaces or clears the embedded policy through `PUT /agentsessions/:namespace/:name/modification-approval`, with no policy object name or `sessionRef`; new member UIDs are resolved server-side, tools are filtered by workload kind, matching requests still skip human approval and execute once as the owner with live membership, UID and RBAC checks, and administrator guardrails still take precedence. The action, tag and create-dialog policy section are owner-only and hidden in namespace-grain workspaces; administrator guardrails lose the `session` scope and their `owner`, `sessionRef` and `defaultApprovedMembers` fields.
- extend the session create dialog with a 默认审批策略 section: inherit from 不继承 or any of the caller's own sessions in the group (including recycle-bin/terminal records), copy the chosen policy as an editable draft, or clear it to submit an explicit `{}`. Owners gain `克隆会话` on any owned session (source preselected, source mode/client/sandbox TTL prefilled and editable, `${name}-new` or the next free suffix, policy copied, old record kept) and `重建会话` on owned terminal sessions (same name locked while mode/client/sandbox TTL stay editable, replacement warning, `recreate: true` plus an explicit inherited or cleared policy, new UID while old requests, grants and audit records stay); normal create keeps its automatic onboarding flow.
- when a resource group has a ready agent environment, the session's 接入 AI dialog now also shows the environment MCP endpoint and writes it into every generated client config as the `kubecube-agentenv` server, using the same session token (no second credential); the dialog also offers a curl check for that endpoint
- mark the current sandbox-network policy with a labelled, bold summary row on the resource-group page so the active egress configuration is visible at a glance
- The sandbox session dialog also offers 24 hours.
- rebuild the console with Cordis, React 19, Ant Design 6, TanStack Query 5, Tailwind CSS 4 and the History API while preserving the existing KubeCube API, session, route and workspace-context contracts
- unify responsive application navigation, workspace selection, resource lists and details, forms, monitoring, logs, YAML editing and browser terminals under one design system
- add backend-independent UI preview data and unit coverage for Kubernetes API paths, YAML processing, scope query inheritance and readable resource status
- render monitoring from Dashboard CR variables, rows and graph/table/singleStat panels, falling back explicitly to built-in metrics when a definition is unavailable
- keep Logseer search on its `_search` contract and model log tasks through the dedicated v2 API rather than a Kubernetes CRD, including task-scoped log filters
- preserve unedited workload, Service, Ingress, Secret and rule fields during guided edits; rolling updates change images only, and default image-pull Secrets stay protected
- provide structured workload editing for multi-container/init containers, ports, environment sources, volumes, mounts, probes, affinity, tolerations, strategies, Job/CronJob settings and StatefulSet volume claim templates
- provide structured Service multi-port/headless/external-IP/session-affinity editing and Ingress multi-host/path/TLS editing without dropping unknown fields
- provide typed Secret editors for TLS and dockerconfigjson, full NetworkPolicy ingress/egress peers and ports, and LogConfig labels, multiline, exclusions and retention
- provide multi-group PrometheusRule editing plus AlertmanagerConfig receiver channels for WeCom, email and webhook, including the `kubecube_io_owner` route matcher and labels
- add type-aware resource overviews, Pod container entry points, container mounts/probes/commands, PVC mounted Pods, Deployment current/history Pod filtering, event/Condition auto-refresh and replica scaling from the detail page
- add direct RoleBinding/ClusterRoleBinding subjects to the role page, audit time sorting, node role/instance-type/GPU facts, namespace quota used/hard limits, quota capacity hints and inline quota/member steps in the quick-start wizard
- make member management its own page at `/platform/member` instead of a tab of 租户与项目: the tenant and project pages keep their two tabs, and `/platform/tenant/member` redirects to the standalone entry
- give 成员管理 the full lifecycle the page was missing: 修改角色 revokes the member's binding and re-grants it at the new role (the backend has no verb that rewrites a binding), 禁用账号/启用账号 toggles the account state the user page already writes and says in its confirmation that disabling reaches past the current scope, and 移除成员 deletes the RoleBinding by the name the cluster actually holds rather than by a console-derived `{user}-in-{namespace}` that may match nothing and silently succeed. The page also regains the 按角色筛选 selector, the 所属租户/所属项目 columns, the read-only scope context in the add dialog, a duplicate-member refusal, per-role empty states and an 账号状态 column
- give 空间管理 the inverse of onboarding: 取消纳管 releases a space from its project. It removes the three ownership labels, the RoleBindings warden spread into the namespace for the project's members — those are not re-derived when the labels disappear, because the namespace predicate stops matching, so leaving them would keep the old project's reach in place — and the space's ResourceQuota, whose deletion also drops it from the parent CubeResourceQuota's accounting through the warden finalizer. Everything the namespace holds is kept: a release changes who may reach it, not what is in it. The backend has no such verb, so the control plane gains `POST /api/v1/cube/clusters/nsquota/offboard`, platform-administrator only, refusing a namespace nobody owns, a tenant's or project's own namespace and a sandbox, and cleaning up the propagated bindings before the labels so a failure part-way leaves a space that is still managed rather than one nobody owns but the old project can still reach
- fold resource configuration into an 编辑 dialog: it opens on the quota a space holds, and the 设置配额/不设配额 switch reaches all four states — a bounded space can have its limits merged, an adopted space with no quota can be given one, and a quota can be removed so the space goes back to being unbounded. Ownership stays out of the dialog and out of 元信息: the tenant and project are written by the onboarding relationship and locked there
- collapse the row actions to 元信息 plus a three-dot menu: 纳管, 取消纳管, 编辑 and 删除 leave the row, so the actions a space can have done to it no longer shift the layout from one row to the next
- keep every refused action visible and greyed rather than hiding it, with its reason as the item's title: 纳管 says a managed space needs no second adoption, 取消纳管 says an unowned namespace has no relationship to release, 编辑 and 删除 name the page that owns a tenant's or project's namespace, and 删除 says an unowned namespace is not 空间管理's to delete. A menu that shortened itself per row left an operator guessing whether an action was missing or merely refused
- separate a tenant's and a project's own namespace from the spaces in 空间管理: they are the tree's middle nodes, a project's spaces are created under the project namespace, and neither is expected to hold a quota, so they get their own section below the space table with a heading that says so. Their quota cell reads 结构命名空间，不计配额 rather than the 「未配置」 a space without a quota gets, and they are left out of the per-space quota reads. The rule is the namespace's level label, never its name: a user's space may begin with the platform's prefix and is still a space
- let a space be adopted without a quota: 纳管's 设置配额/不设配额 switch omits `resourceQuota` entirely rather than sending an empty one, so an administrator who only needs the project's members to reach the namespace no longer has to invent a limit nobody asked for. The backend reports which managed spaces hold no quota (`quotaMissing`), so the row offers 补建配额 instead of an edit that would patch a quota that is not there
- add a structured global Alertmanager route/receiver editor while retaining the full YAML mode
- validate the console against a live KubeCube 1.8.2 deployment and fix the contracts it exposed: `/clusters/namespaces` returns cluster names rather than cluster objects, direct `/namespace` loads initialize scope, and a deployment without the monitoring feature enters the console through the deployment list instead of the monitoring dashboard
- keep namespace overview loading within the browser's connection budget: metrics are skipped when monitoring is disabled, resource counts are silent and capped at two concurrent namespaces, and API calls allow 30 seconds for slower clusters
- migrate `kubecube-netmgmt` into the Cordis plugin center as a native React 19 plugin under `src/plugins/netmgmt/`, keeping the standalone `/api/v1/netmgmt/v1/*` API contract while adding topology, exposure, explain, policy inventory/authoring, CNI detection and coverage-detail surfaces
- register the component's host entries behind the `netmgmt` feature flag: a 网络管理 tab on the cluster detail page for platform administrators and a standalone `/control/netmgmt` entry for tenant/project administrators, both resolved through the single page-policy table with exact `feature: "netmgmt"` rules that take precedence over the generic `/platform/cluster/` and `/control/` prefixes. The sidebar, the tabs and the router guard all call the same `canAccessPath`, so an installation without the component has no entry anywhere; the built-in 网络策略 page and its create/edit routes are unchanged
- cover netmgmt domain normalization, API behavior, policy authoring, graph options and plugin lifecycle, including complete removal of both console surfaces when `ctx.plugins.deactivate('kubecube-netmgmt')` runs
- migrate `kubecube-agentenv` into the Cordis plugin center as a native React 19 plugin under `src/plugins/agentenv/`, preserving the `/api/v1/agentenv/v1/*` contract while adding environment/template/middleware/gateway/credential/E2E views, scoped lifecycle controls, lazy xterm/noVNC inspection and complete cleanup of PTY/noVNC resources when a drawer closes or the view unmounts
- default application-environment creation to Ingress and generate an editable `<environment-id>.<cluster-name>.mesh.com` host, keeping the `mesh.com` suffix fixed in the form and submitting the complete host to Agentenv
- register `/control/agentenv` and its sidebar entry behind the exact `agentenv` feature policy, with complete route, navigation and policy cleanup when `ctx.plugins.deactivate('kubecube-agentenv')` runs
- restore the MCP application centre the V2.0.0 rewrite dropped: the five human-facing surfaces of the agent MCP v1 plan (resource groups with their sessions, authorizations with the absorbed-by relation and a scope preview, change requests with their evidence, and the request centre) return as the `kubecube-agent` Cordis plugin under `src/plugins/agent/`, reading the same `/api/v1/cube` human API the controllers ship. The page sits at `/control/agent` behind the `mcp` feature key, which the feature-configmap publishes from `global.componentsEnable.mcp`; the 权限申请 list answers one verdict per row (可审批 / 只读可见) so a platform administrator sees a tenant's stuck requests with the tenant name and no decision buttons, the reviewer role reaches `/control/agent` through the page policy without being treated as a manager, the once-only token reveal, the 202 receipt semantics and the requester-never-counts ledger carry over from the pre-rewrite console, and the API contract tests cover them against the mock
- finish the three console capabilities the restore left as client methods with no caller, each of which the plan's walkthrough names and the backend already served: the 资源组 table expands in place into the group's member list (GET `/resourcegroups/:ns/:name/members`) — a declared row says 由人声明, a derived row says 自动纳入 and names the owner it was reached through, which is the answer "why is this object in here" that three counts never gave; 会话 gains the 新建会话 dialog (the create answers 202 and states that the controller advances the phase and the token is revealed once); and the 新建授权 dialog binds a group — the field whose absence made every real submit a 400 — and adds 对象类型 and 标签选择 inputs, so kinds and matchLabels are no longer unreachable. The mock adapter serves the member list and mirrors the platform's exactly-one-reference validation, and three Playwright tests walk each flow against it
- make the agent application centre understandable from its first screen: a workspace-aware 使用流程 guide names the four steps (建资源组 → 添加成员 → 建会话并接入 AI → 按需授权与审批), highlights the step the current workspace is on and offers that step's action; the five top-level tabs become three (资源组, 授权, 审批) and 审批 holds the permission-request and change-request queues as one switch; a resource group's name opens one workspace containing its facts, members, sessions and MCP onboarding (the separate 会话 tab and 查看会话 jump are gone, and old session links open the group page); 声明成员 becomes 添加成员, 令牌签发/轮换 becomes 接入 AI, and 基线/派生/吸收 become 组默认/手动添加/自动纳入/覆盖 so the same concept reads the same way across tabs. Wide tables fold related facts into fewer columns instead of squeezing them: a session shows mode, owner, sandbox, expiry and usage beside its name; a permission shows source and status together and a baseline's reach reads as the group's members; a request shows its session and tenant in the identity cell with progress and access together; a change request pairs its summary with its name and its phase with its evidence. Session, permission, request and change phases render in Chinese, the active queue and tab stay in the URL, and every removed surface keeps a redirect from its old path
- polish the normalized design system with neutral surface hierarchy, accessible text and status contrast, subtle panel depth, combined KPI groups, compact token-backed tables, clearer navigation and keyboard focus, and consistent Panel/Toolbar framing on the workspace and OpenAPI pages
- align the colour language with the `release/v0.0.1` reference console: ink brand actions, neutral selection and focus surfaces, inverse dark-theme brand tokens, semantic green, amber, red and blue status palettes, and its green-led chart series
- restore the UI contract checker's className/inline-style colour-literal scan and cover it with fixture-based regression tests
- regenerate reviewed visual baselines with a fixed zh-CN browser locale, add workspace and dark-theme coverage, and repair stale visual-test selectors
- distinguish failed, filtered-empty and genuinely empty states on the user, alert-rule, alert-config, workspace-overview and OpenAPI lists, with retry and clear-filter actions where they apply
- configure agent authorizations as tasks or as advanced grants: a session or
  group grant can allow reading, creating/updating, deleting, executing in a Pod
  and the older read tools, with an explicit execution environment, exec
  container/command/timeout constraints, labels, annotations, exact objects
  with optional UID, exclusions and TTL. Mutating tasks require an execution
  choice and a high-risk confirmation before submit; the full authorization
  can also be edited in the Monaco YAML mode. Session grants and group-wide
  grants are listed where they belong, each row previews the platform's
  resolved reach, and the group page gains a permission simulator plus a
  sandbox-network panel with closed, group-internal and custom CIDR presets
  that write the sandbox network policy the controller reads
- make the authorization scope pickers searchable and selectable instead of
  free text: namespaces come from the workspace scope; kinds, labels,
  annotations and exact objects with UID come from the group's
  permission-options read; the exclusion pickers reuse the same choices, and
  every selector still accepts typed values for kinds or objects the account
  cannot list. Selecting an exact object fills its namespace, apiVersion,
  kind, name and UID together, while selecting a kind widens the object list
  to include that kind's objects (including CRDs)

## Build

- use `docker-hub.gitee.work/gitee-test` for the console build script and AgentEnv runtime and Alpine defaults
- build the React 19 application with Node.js 24 in the container image; remove host-platform build-argument requirements, so plain `docker build` and buildx both work
- keep the React application at the repository root and exclusively use the root npm commands; the legacy Vue trees are removed
- override DOMPurify to the patched 3.4.17 release for the Monaco dependency tree

## Bug fix

- keep the mock fixtures out of the real console startup: the request adapter now imports the mock module only when a mock request runs, so a production bundle served over plain HTTP on a private address no longer evaluates mock UUID generation (which requires a secure context for `crypto.randomUUID`) and boots to the login page instead of a blank screen; mock mode still loads the adapter lazily on its first request
- give the workspace 空间 selector an explicit 全部空间 option: the choice is kept in the URL and the header, it survives reloads and navigation, and namespace-bound views keep their existing 请选择空间 safeguard instead of querying with an empty namespace
- let the agent centre's 资源组 list read 全部空间: it aggregates every namespace in the selected scope instead of stopping at a 请先选择集群与命名空间 banner, and 新建资源组 stays disabled until one namespace is selected
- remove the agent centre's separate 授权 tab and place authorizations with the objects that own them: group detail manages the default read scope (pause/restore), each session owns its 额外授权 (view, add, revoke, delete), and a manually added grant now binds the session it belongs to instead of a group
- give the NetworkPolicy list an explicit 全部命名空间 filter option, aggregating the selected namespaces' policy lists and showing a namespace column so cross-namespace rows remain identifiable; 新建策略 stays disabled until one namespace is selected
- correct what the session dialog's 有效期 means: the field is 沙箱有效期 (`spec.sandbox.ttl`), shown only for sandbox sessions, while the session's own expiry is written by the controller from the platform default (2 hours in the current deployment) and the resource group's cap (8 hours maximum) and cannot be extended after creation; the earlier 有效期 label could be read as extending the session itself
- give the namespace filter an explicit 全部命名空间 option, so a selected namespace can return to the cluster-wide graph without clearing the field
- make 添加成员 a lookup instead of a typing exercise: the dialog loads the objects the group's namespace can offer from the member-candidates endpoint, orders them by kind, lets the operator type to filter or pick one, and fills 资源类型 and API 版本 from the selection, while a hint keeps manual entry available for an object outside the list or when the read fails; 对象 still means an existing Kubernetes resource in the group's namespace (for example a Deployment named `web`), not an image or an application name. The member table gains a search box over kind, name, owner and 手动添加/自动纳入, with a clear message when nothing matches, and the mock adapter serves the same candidate shape for normal and namespace-grain groups
- explain why a session's 接入 AI action is disabled: only a Ready session can issue a token, so expired and revoked sessions now say so in a banner above the list and in each disabled action's tooltip, and point the operator to 新建会话 instead of showing the same grey button with no reason
- move a group's revoked and expired session records into a 回收站 instead of mixing them into the active list: the session panel shows 进行中 by default with counts for both views, 撤销 puts the record in the recycle bin rather than deleting it, and a group with no active session points to 回收站 rather than presenting dead sessions as connectable; the records remain retained for audit
- make the agent centre's navigation and actions honest: the resource-group table gains an explicit 详情 action, the detail page links to the group's 查看会话, the active tab and selected group live in the URL (old `/control/agent/<surface>` bookmarks redirect to their tab while keeping the workspace query), and a reviewer-only account opens the permission-request queue without a workspace instead of landing on a group tab its role cannot read; declaring or releasing a member and the detail page's 刷新 refresh the group row/detail as well as the member list, the request centre's no-op 变更单 switch is removed, the list no longer repeats the object name as its subtitle and uses the Chinese phase label, and the 新建授权 dialog labels its fields and validates namespaces, authorizable tools and `key=value` label pairs before submit. Group, session and authorization creation and member release ask the same RBAC question the API enforces and disable the action with the missing item when refused, and an HTML gateway error page is replaced in toasts by a short status message instead of the whole document
- make a resource group's conditions readable and its declaration action honest: the console translates the controller's known condition reasons into Chinese for the row, the failure alert and the conditions table while keeping the controller identifiers beside them, and it keeps the controller's prose only where that prose names the objects that need inspection; before offering 声明成员 it asks the same `create resourcegroups/members` authorization the API enforces, disables the action with the reason when the account lacks it, and offers a re-check instead of letting the operator walk into a 403. The API's phase and raw conditions stay unchanged for MCP and machine readers
- split the cluster node and space counts into two columns: nodes show 正常节点数/节点总数 and spaces show 纳管空间数/空间总数. A namespace-grain member shows — for nodes and `1/—` for spaces because a namespace-only credential can neither read cluster-wide nodes nor list all namespaces; an uncollected cluster shows — instead of 0/0
- mark a namespace-grain member as 受限 beside its status in the cluster list and the detail summary, with a tooltip explaining that only the managed namespace is governed and node and cluster-wide namespace totals are unreadable. Whole-cluster members stay unmarked, so a normal status on its own never describes a restricted membership
- show a namespace-grain member's managed namespace in 空间管理 as its restricted, already-managed namespace rather than as an adoptable unmanaged one: the row carries the 受限 tag, reads 已纳管, and says 受限成员不参与配额, so the space table matches the cluster's `1/—` space count. Its tenancy actions — 纳管, 取消纳管, 编辑, 元信息 and 删除 — stay visible but are disabled with the member's refusal, the page explains the managed namespace and its scope, and the create/adopt dialogs no longer offer a namespace-grain member as a target, where the backend refuses space operations
- make a namespace-grain member's managed namespace a usable restricted workspace for platform administrators: the workspace scope loads it from the grain-aware inventory, marks the cluster and namespace 受限, and 空间总览 lists it with 租户/项目 as — and an 进入资源控制台 action, so workloads, ConfigMaps, pods, YAML and logs open inside it. The authorization helper endpoints answer from the pivot's platform-administrator boundary, so the console's write-permission read returns instead of hanging; CloudShell and kubectl kubeconfig download keep the grain's existing exclusions, while the agent centre supports readonly sessions, declared members and resource groups on the grain
- open the readonly agent centre on a namespace-grain workspace: the whole-page refusal is gone, the notice explains that only readonly sessions are supported and that sandbox writes, change requests, manual authorizations, permission requests and approvals are unavailable, the group dialog fixes the cluster to the current grain cluster and the mode to readonly, the session dialog offers readonly only with no sandbox TTL, and a hidden 授权/审批 URL shows an unsupported notice with no API call and a way back to groups. Every group/member/session call now carries the workspace cluster so clusters and namespaces with the same name cannot collide; normal clusters keep the three tabs, four-step guide and sandbox dialog, and the mock/E2E suite covers both
- keep a target the account may see but cannot use right now listed and disabled instead of removing it: an abnormal, processing, stuck or deleting cluster stays in every cluster picker with its status in the label and the reason as its tooltip, and a terminating namespace stays in the scope picker the same way. Normal targets — including namespace-grain members marked 受限 — remain selectable, so a permission-restricted target is not mistaken for a broken one

# V1.3.1

## Feature

- the terminal renders the server's out-of-band `toast` hint — the note that a `kubectl get` table is only a summary — on its own coloured line, in both socket handlers (CloudShell and the container exec dialog). The message contract already reserved the channel; the client had no case for it

## Build

- build the bundle inside the image, so `docker build` no longer needs a prior `npm run build`; the builder is pinned to Node 12.18, the npm registry moves off the retired taobao mirror, and `KUBECUBE_BRAND_NAME` is a build argument

## Bug fix

- the project's namespace selector asks for `project-<name>`, following the platform's ownership label value, which cannot carry the `:` it used to
- a new cluster's network type defaults to `cilium`, matching the backend and the CNI the installer installs, and Cilium joins the network type list. Calico stays in the list: a member cluster is free to run it, and the dialog still falls back to a free text field for anything unlisted

# V1.3.0

## Bug fix

- limiting cluster operations
- alertmanagerConfig operating button cannot click issue
- add logseer switch check
- cluster params missing when control page refresh

## Features

- replace UI components
- adapt to a new logging module

### Dependencies

- [KubeCube v1.8.2](https://github.com/kubecube-io/KubeCube/tree/v1.8.2)
- [WebConsole v1.3.0](https://github.com/kubecube-io/kubecube-webconsole/tree/v1.3.0)

# V1.2.0

## Bug fix

### Platform management

- Fix cluster allocable resources in the tenant quota adjustment page

### Resource management

- Fix create userKey issue

## Features

### Resource management

- Support dry run action for yaml edit
- remove monitor title
- Support configuration for ingress domain suffix

### Dependencies

- [KubeCube v1.2.0](https://github.com/kubecube-io/KubeCube/tree/v1.2.0)
- [WebConsole v1.2.0](https://github.com/kubecube-io/kubecube-webconsole/tree/v1.2.0)

# V1.1.1

## Bug fix

### Resource management

- Fix imagePullSecrets format

# V1.0.2

## Bug fix

### Platform management

- Fix project list refresh issue

### Resource management

- Fix kubecube config file download issue
- Fix vaildate rules

# V1.0.1

## Features

### Platform management

- Support tenant, project and member pagenation
- Disable delete pivot-cluster, change node appending link

### Resource management

- Query monitor variables with timing
- Yaml Viewer bugfix

### Dependencies

- [KubeCube v1.0.0](https://github.com/kubecube-io/KubeCube/tree/v1.0.0)
- [WebConsole v1.0.0](https://github.com/kubecube-io/kubecube-webconsole/tree/v1.0.0)

### Appendix

- Extract [JChart](https://www.npmjs.com/package/@joskii/jchart)

# V1.0.0

## Features

### Platform management

- Support component monitor
- Support global alarm config

### Dependencies

- [KubeCube v1.0.0](https://github.com/kubecube-io/KubeCube/tree/v1.0.0)
- [WebConsole v1.0.0](https://github.com/kubecube-io/kubecube-webconsole/tree/v1.0.0)

### Appendix

- Extract [JChart](https://www.npmjs.com/package/@joskii/jchart)

# V1.0.0-rc0

## Features

### Platform management

- Support user management
- Support role management
- Support tenant management
- Support tenant quota management
- Support cluster management
- Support namespace management
- Support audit

### Resource management

- Support resource monitor
- Support workload management
- Support service management
- Support storage management
- Support configs management
- Support yaml configs
- Support crd management
- Support cloud shell
- Support log config and search
- Support alarm config
