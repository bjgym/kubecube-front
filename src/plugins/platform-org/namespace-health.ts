/**
 * The two annotations that say something about a tenant's or a project's own
 * namespace, and the reading of them the console does.
 *
 * Both live on the Tenant/Project object rather than on the namespace, because
 * the namespace is what goes missing: a record written into it disappears with
 * it, and the next reconcile would read the loss as a first build and quietly
 * rebuild. The warden controllers own the writes; this module only reads them,
 * and says what a person is supposed to do about what it read.
 */

/** Written once, when the namespace was first built. Never cleared. */
export const NAMESPACE_CREATED_ANNOTATION = 'kubecube.io/namespace-created'

/**
 * Written when a namespace that had been built was found missing. Its value is
 * the RFC 3339 time the loss was noticed. It is cleared when a person answers —
 * either by asking for a rebuild or by deleting the object.
 */
export const NAMESPACE_DELETED_ANNOTATION = 'kubecube.io/namespace-deleted'

/** What a scope object's namespace is doing, as far as the console can tell. */
export type NamespaceHealth = 'present' | 'missing' | 'unknown'

/**
 * namespaceHealthOf answers whether the object is waiting on a decision.
 *
 * `missing` means a namespace was built before and is now gone: the platform
 * recorded the loss and stopped, so the tree is blocked until somebody chooses
 * between rebuilding it and deleting the object. `unknown` means the object
 * carries the deleted marker but no recorded build, which happens when an older
 * warden wrote the marker without the other — the console reports it the same
 * way, because the decision it needs is the same one.
 *
 * Everything else is `present`, including an object with no annotations at all: a
 * tenant created a moment ago has no marker yet, and its namespace is built by the
 * controller a few seconds later. Reporting that as a problem would put a warning
 * on every freshly created tenant.
 */
export function namespaceHealthOf(resource: unknown, namespaces?: ReadonlySet<string>): NamespaceHealth {
  const deleted = annotationsOf(resource)[NAMESPACE_DELETED_ANNOTATION]
  if (typeof deleted === 'string' && deleted !== '') return 'missing'

  // The marker is the platform's own record, and it is the fast path — but it is
  // written by the tenant/project controller, and a console that trusted it alone
  // would go silent exactly when that controller had not run yet, was down, or
  // was itself unable to write. `namespaces` is the cluster's actual namespace
  // list; when the caller has it, the object's own `spec.namespace` is checked
  // against it, so a namespace that is gone is reported from the cluster's state
  // rather than from a marker somebody else was supposed to leave.
  //
  // The check needs the build record: an object whose namespace has never been
  // built — a tenant created seconds ago — is absent from the list too, and
  // calling that a loss would put a warning on every fresh tenant.
  if (namespaces && hasBuiltNamespace(resource)) {
    const namespace = declaredNamespaceOf(resource)
    if (namespace && !namespaces.has(namespace)) return 'missing'
  }

  return 'present'
}

/**
 * deletionNoticedAt returns the time the loss was recorded, or '' when the object
 * is not waiting on one.
 *
 * The value is whatever the warden wrote; a value that is not a parseable date is
 * returned as-is rather than dropped, because "a loss was noticed at some point"
 * is the fact that matters and the exact time is the detail.
 */
export function deletionNoticedAt(resource: unknown): string {
  const deleted = annotationsOf(resource)[NAMESPACE_DELETED_ANNOTATION]
  return typeof deleted === 'string' ? deleted : ''
}

/**
 * hasBuiltNamespace reports whether the platform recorded building this object's
 * namespace at least once.
 *
 * It is not what decides `missing` — the deleted marker does — but it is what
 * tells an operator whether the namespace they are looking at is one the
 * platform built or one somebody made by hand before the marker existed.
 */
export function hasBuiltNamespace(resource: unknown): boolean {
  const created = annotationsOf(resource)[NAMESPACE_CREATED_ANNOTATION]
  return typeof created === 'string' && created !== ''
}

/**
 * rebuildPatch is the request body that answers "rebuild it": clearing the
 * records is what lets the controller build the namespace again.
 *
 * Both are cleared, not just the deleted one. The controller treats either marker
 * as "existed once, therefore wait" — that is what stops a loss it has not
 * recorded yet from being rebuilt. Clearing only the deleted marker leaves the
 * build record behind, the controller reads the same wait again, and it writes
 * the deleted marker straight back: the console would say "已请求重建" and
 * nothing would happen. This was observed on a live cluster before the two were
 * cleared together.
 *
 * A JSON merge patch with an explicit `null` removes a key. An empty object or a
 * missing key would not: merge patch treats absence as "leave it alone", so the
 * marker would survive and the controller would keep waiting.
 */
export function rebuildPatch(): { metadata: { annotations: Record<string, null> } } {
  return {
    metadata: {
      annotations: {
        [NAMESPACE_DELETED_ANNOTATION]: null,
        [NAMESPACE_CREATED_ANNOTATION]: null,
      },
    },
  }
}

/**
 * declaredNamespaceOf reads the namespace the object says its tree is rooted at.
 *
 * `spec.namespace` is what the controller writes and what an operator reads in
 * the console's own 命名空间 column; the prefix fallback covers an object created
 * before that field was filled in, and matches what the column would show.
 */
export function declaredNamespaceOf(resource: unknown): string {
  const declared = record(resource).spec?.namespace
  if (typeof declared === 'string' && declared !== '') return declared
  const name = record(record(resource).metadata).name
  return typeof name === 'string' && name !== '' ? `${NAMESPACE_PREFIX_BY_KIND[String(record(resource).kind)] || ''}${name}` : ''
}

/** The prefix each kind's own namespace carries, for an object with no spec.namespace. */
const NAMESPACE_PREFIX_BY_KIND: Record<string, string> = {
  Tenant: 'kubecube-tenant-',
  Project: 'kubecube-project-',
}

/** annotationsOf reads `metadata.annotations`, which is where they live. */
function annotationsOf(resource: unknown): Record<string, any> {
  return record(record(record(resource).metadata).annotations)
}

/** record narrows an unknown to an object without asserting anything about it. */
function record(value: unknown): Record<string, any> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, any>) : {}
}
