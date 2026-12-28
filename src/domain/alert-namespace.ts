import { msg } from '@/shell/i18n/messages'
import type { KubeResource } from '@/types/api'

/**
 * Which namespace an alert object is read from.
 *
 * `PrometheusRule` and `AlertmanagerConfig` belong to the *project*, not to the
 * space the operator happens to be viewing: a rule that pages on
 * `online-shop`'s error rate still lives in the project's namespace, and the
 * platform's own rules live in `kubecube-monitoring`. The Vue console resolved
 * this explicitly; the React pages use the selected space, so a tenant who
 * navigated into a space saw an empty rule list while the same rules were
 * visible from another space in the same project.
 */

/** The monitoring namespace the platform's own rules live in. */
export const PLATFORM_MONITORING_NAMESPACE = 'kubecube-monitoring'

export interface AlertNamespaceInput {
  /** The platform is looking at its own monitoring objects. */
  platform: boolean
  /** The project's own namespace, when the tenant/project carries one. */
  projectNamespace?: string
  /** The space currently selected in the scope bar. */
  namespace: string
}

/** The namespace an alert object is listed in. */
export function alertNamespace(input: AlertNamespaceInput): string {
  if (input.platform) return PLATFORM_MONITORING_NAMESPACE
  return input.projectNamespace?.trim() || input.namespace
}

/** The project's namespace, read from the project resource the scope holds. */
export function projectNamespaceOf(project: KubeResource | undefined): string {
  if (!project) return ''
  const spec = project.spec as Record<string, unknown> | undefined
  const status = project.status as Record<string, unknown> | undefined
  const value = spec?.namespace ?? status?.namespace
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * Whether the console can tell the operator where the rules are read from.
 *
 * A rule list that is empty because it is looking in the wrong namespace is
 * indistinguishable from a project with no rules; the page states the namespace
 * it used so the operator can see which of the two happened.
 */
export function alertNamespaceHint(namespace: string, platform: boolean, fallback = false): string {
  if (!platform && fallback) return msg('项目命名空间不可用，当前仅读写所选空间') + ' ' + namespace + msg('，无法确认项目共享范围。')
  return platform
    ? msg('平台侧告警对象读取自 {{0}}', namespace)
    : msg('项目侧告警对象读取自 {{0}}；同一项目下的所有空间共享这套规则', namespace)
}
