import { msg } from '@/shell/i18n/messages'
import { parseAllDocuments } from 'yaml'
import { getResourceConfig, resourceConfigs, defaultResourceYaml } from '@/config/resources'
import { formObject, guideState, GUIDED_KEYS } from '@/domain/guided-editor'
import type { KubeResource } from '@/types/api'
import { toYAML } from '@/utils/yaml'

export function exampleYaml(key: string, namespace: string) {
  const config = getResourceConfig(key) ?? getResourceConfig('configmaps')!
  const resource: KubeResource = GUIDED_KEYS.has(config.key)
    ? formObject(config, guideState(config, undefined, namespace))
    : defaultResourceYaml(config, namespace)
  if (config.key === 'pods') resource.spec = { containers: [{ name: 'web', image: 'nginx:1.27' }] }
  if (config.key === 'ingresses')
    resource.spec = {
      rules: [
        {
          host: 'app.example.com',
          http: { paths: [{ path: '/', pathType: 'Prefix', backend: { service: { name: 'example-app', port: { number: 80 } } } }] },
        },
      ],
    }
  if (config.key === 'statefulsets') resource.spec = { ...resource.spec, serviceName: 'example-app' }
  if (config.key === 'secrets') resource.stringData = { token: 'replace-before-use' }
  if (config.key === 'configmaps') resource.metadata.name = 'app-config'
  if (!namespace) delete resource.metadata.namespace
  return toYAML(resource)
}

export interface YamlItem {
  id: string
  index: number
  line: number
  kind: string
  name: string
  namespace?: string
  key?: string
  object?: KubeResource
  problem?: string
}
export function yamlItems(content: string, namespace: string): YamlItem[] {
  const ids = new Set<string>()
  const items: YamlItem[] = []
  for (const doc of parseAllDocuments(content)) {
    if (!doc.contents && !doc.errors.length) continue
    const index = items.length + 1
    const line = doc.errors[0]?.linePos?.[0]?.line ?? content.slice(0, doc.range?.[0] ?? 0).split('\n').length
    const item: YamlItem = { index, line, id: 'error-' + index, kind: '—', name: '—' }
    items.push(item)
    try {
      if (doc.errors[0]) throw doc.errors[0]
      const object = doc.toJS() as KubeResource
      if (
        typeof object?.kind !== 'string' ||
        typeof object?.apiVersion !== 'string' ||
        typeof object?.metadata?.name !== 'string' ||
        !object.metadata.name.trim()
      )
        throw new Error(msg('请填写 apiVersion、kind 和 metadata.name'))
      item.kind = object.kind
      item.name = object.metadata.name
      const group = object.apiVersion.includes('/') ? object.apiVersion.split('/')[0] : ''
      const config = resourceConfigs.find((c) => c.kind === item.kind && (c.group || '') === group)
      item.key = config?.key
      if (config?.namespaced && !object.metadata.namespace && namespace) object.metadata.namespace = namespace
      item.namespace = object.metadata.namespace
      if (config?.namespaced && !item.namespace) throw new Error(msg('请明确填写 metadata.namespace，全部空间不会自动写入 default'))
      if (item.namespace && typeof item.namespace !== 'string') throw new Error(msg('命名空间需为字符串'))
      item.id = JSON.stringify([group, item.kind, item.namespace || '', item.name])
      if (ids.has(item.id)) throw new Error(msg('同一文档中存在重复目标'))
      ids.add(item.id)
      item.object = object
    } catch (reason) {
      item.problem = reason instanceof Error ? reason.message : String(reason)
    }
  }
  return items
}

export interface YamlOutcome {
  item: YamlItem
  error?: string
  created: boolean
}
export async function runYamlBatch(
  items: YamlItem[],
  created: YamlOutcome[],
  dryRun: boolean,
  send: (object: KubeResource, dryRun: boolean) => Promise<unknown>,
  onResult?: (result: YamlOutcome) => void,
) {
  const results: YamlOutcome[] = []
  for (const item of items) {
    if (!item.object || item.problem || created.some((row) => row.created && row.item.id === item.id)) continue
    const result: YamlOutcome = { item, created: false }
    try {
      await send(item.object, dryRun)
      result.created = !dryRun
    } catch (reason) {
      result.error = (reason instanceof Error ? reason.message : String(reason)) || msg('请求失败，请先核对资源是否已创建')
    }
    results.push(result)
    onResult?.(result)
  }
  return results
}

export function yamlResultLink(item: YamlItem, search: string) {
  if (!item.key) return
  const params = new URLSearchParams(search)
  if (item.namespace) params.set('namespace', item.namespace)
  return '/control/' + item.key + '/' + encodeURIComponent(item.name) + '/info?' + params.toString()
}
