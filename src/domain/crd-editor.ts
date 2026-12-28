import { msg } from '@/shell/i18n/messages'
import type { KubeResource } from '@/types/api'
import type { ResourceDefinition } from '@/api/resource'
import { validateObjectEdit } from './resource-actions'

interface Schema {
  required?: string[]
  properties?: Record<string, Schema>
}
interface CrdVersion {
  name: string
  served?: boolean
  storage?: boolean
  schema?: { openAPIV3Schema?: Schema }
}
interface CrdSpec {
  group?: string
  scope?: string
  version?: string
  versions?: CrdVersion[]
  names?: { kind?: string; plural?: string; singular?: string }
  [key: string]: unknown
}
export type CrdResource = KubeResource<CrdSpec>
export function versionsOf(crd: CrdResource): CrdVersion[] {
  if (Array.isArray(crd.spec?.versions) && crd.spec.versions.length) return crd.spec.versions
  return crd.spec?.version ? [{ name: crd.spec.version }] : []
}
export function preferredVersion(crd: CrdResource) {
  const active = versionsOf(crd).filter((v) => v.served !== false)
  return active.find((v) => v.storage)?.name || active[0]?.name || ''
}
export function instanceDefinition(crd: CrdResource | undefined, version: string): ResourceDefinition | null {
  if (
    !crd?.spec?.group ||
    !crd.spec.names?.plural ||
    !crd.spec.names.kind ||
    !version ||
    !versionsOf(crd).some((v) => v.name === version && v.served !== false)
  )
    return null
  return {
    group: crd.spec.group,
    version,
    plural: crd.spec.names.plural,
    kind: crd.spec.names.kind,
    namespaced: crd.spec.scope === 'Namespaced',
  }
}
export function instancePath(crd: CrdResource, version: string) {
  if (!instanceDefinition(crd, version)) throw new Error(msg('此版本未提供服务，请选择可用版本'))
  return '/control/crd/' + crd.spec!.scope + '/' + encodeURIComponent(crd.metadata.name) + '/' + encodeURIComponent(version)
}
export function requiredFields(crd: CrdResource, version: string) {
  const schema = versionsOf(crd).find((v) => v.name === version)?.schema?.openAPIV3Schema
  function fields(node: Schema | undefined, prefix: string): string[] {
    if (!node) return []
    const nested = Object.entries(node.properties || {}).flatMap(([key, child]) => fields(child, prefix + key + '.'))
    return [...(node.required ?? []).map((key) => prefix + key), ...nested]
  }
  return fields(schema, '')
}
export function checkCrd(resource: CrdResource, original?: CrdResource) {
  if (resource?.apiVersion !== 'apiextensions.k8s.io/v1' || resource.kind !== 'CustomResourceDefinition')
    throw new Error(msg('请输入 apiextensions.k8s.io/v1 的 CustomResourceDefinition'))
  if (original) validateObjectEdit(original, resource)
  if (
    !resource.spec?.group ||
    !resource.spec.names?.plural ||
    resource.metadata?.name !== resource.spec.names.plural + '.' + resource.spec.group
  )
    throw new Error(msg('metadata.name 必须为复数名称与 API 组的组合'))
  if (resource.spec.scope !== 'Cluster' && resource.spec.scope !== 'Namespaced')
    throw new Error(msg('spec.scope 应为 Cluster 或 Namespaced'))
  if (!instanceDefinition(resource, preferredVersion(resource))) throw new Error(msg('请填写资源 Kind 并启用至少一个服务版本'))
  if (versionsOf(resource).filter((v) => v.storage).length !== 1) throw new Error(msg('请指定唯一的存储版本'))
  return resource
}
export function checkInstance(resource: KubeResource, definition: ResourceDefinition, original?: KubeResource) {
  if (!resource?.metadata?.name) throw new Error(msg('资源必须包含 metadata.name'))
  if (original) validateObjectEdit(original, resource)
  if (resource.apiVersion !== definition.group + '/' + definition.version || resource.kind !== definition.kind)
    throw new Error(msg('实例类型或 API 版本与当前定义不一致'))
  if (!definition.namespaced && resource.metadata.namespace) throw new Error(msg('集群范围实例不能指定命名空间'))
  return resource
}
export function crdError(error: unknown) {
  const text = error instanceof Error ? error.message : String(error)
  const status =
    (error as { status?: number } | undefined)?.status ?? (error as { response?: { status?: number } } | undefined)?.response?.status
  return status === 409 || /409|conflict|版本冲突|object has been modified/i.test(text)
    ? msg('版本冲突，草稿已保留。请复制修改并重新获取最新版本后合并。') + text
    : text
}
