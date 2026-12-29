import { msg } from '@/shell/i18n/messages'

export const AGENT_ENV_USER_TOOLS = [
  'app_create',
  'app_delete',
  'app_env_create',
  'app_env_delete',
  'app_env_get',
  'app_env_list',
  'app_env_rebuild',
  'app_env_runtime_start',
  'app_env_runtime_stop',
  'app_get',
  'app_list',
  'app_update',
  'browser_targets',
  'browser_switch',
  'browser_downloads',
  'browser_cancel_download',
  'browser_upload',
  'browser_click',
  'browser_console',
  'browser_eval',
  'browser_navigate',
  'browser_network',
  'browser_screenshot',
  'browser_snapshot',
  'browser_type',
  'env_create',
  'env_delete',
  'env_describe',
  'env_endpoints',
  'env_expose',
  'env_get',
  'env_list',
  'env_reset',
  'file_list',
  'file_read',
  'file_write',
  'middleware_attach',
  'middleware_catalog_list',
  'middleware_create',
  'middleware_detach',
  'middleware_list',
  'middleware_query',
  'middleware_reset_seed',
  'middleware_status',
  'pipeline_run_cancel',
  'pipeline_run_get',
  'pipeline_run_logs',
  'process_list',
  'process_start',
  'process_stop',
  'project_create',
  'project_delete',
  'project_get',
  'project_list',
  'project_update',
  'service_logs',
  'shell_exec',
] as const

const nativeTools = new Set<string>(AGENT_ENV_USER_TOOLS)

export function isAgentEnvNativeTool(name: string): boolean {
  return nativeTools.has(name)
}

const resourceLabels: Record<string, string> = {
  app: '应用编排',
  app_env: '应用环境',
  browser: '浏览器',
  env: '环境',
  file: '文件',
  middleware: '中间件',
  middleware_catalog: '中间件目录',
  pipeline_run: '流水线',
  process: '进程',
  project: '工程',
  service: '服务',
  shell: 'Shell',
}
const operationLabels: Record<string, string> = {
  targets: '查看页面',
  switch: '切换页面',
  downloads: '查看下载',
  cancel_download: '取消下载',
  upload: '上传文件',
  attach: '挂载',
  cancel: '取消',
  click: '点击',
  console: '查看控制台',
  create: '创建',
  delete: '删除',
  describe: '查看概况',
  detach: '卸载',
  endpoints: '查看端点',
  eval: '执行脚本',
  exec: '执行',
  expose: '开放访问',
  get: '查看',
  list: '查看列表',
  logs: '查看日志',
  navigate: '导航',
  network: '查看网络',
  query: '查询',
  read: '读取',
  rebuild: '重建',
  reset: '重置',
  reset_seed: '重置种子数据',
  runtime_start: '启动运行时',
  runtime_stop: '停止运行时',
  screenshot: '截图',
  snapshot: '查看快照',
  start: '启动',
  status: '查看状态',
  stop: '停止',
  type: '输入文本',
  update: '更新',
  write: '写入',
}

function permissionParts(name: string): { resource: string; operation: string } {
  if (name.startsWith('browser_')) return { resource: 'browser', operation: name.slice('browser_'.length) }
  if (name === 'middleware_catalog_list') return { resource: 'middleware_catalog', operation: 'list' }
  if (name === 'middleware_reset_seed') return { resource: 'middleware', operation: 'reset_seed' }
  if (name.startsWith('app_env_')) return { resource: 'app_env', operation: name.slice('app_env_'.length) }
  if (name.startsWith('pipeline_run_')) return { resource: 'pipeline_run', operation: name.slice('pipeline_run_'.length) }
  const at = name.lastIndexOf('_')
  return at > 0 ? { resource: name.slice(0, at), operation: name.slice(at + 1) } : { resource: name, operation: '' }
}

export interface AgentEnvToolPermission {
  name: string
  resource: string
  operation: string
}

export interface AgentEnvToolGroup {
  key: string
  resource: string
  tools: AgentEnvToolPermission[]
}

export function agentEnvToolPermission(name: string): AgentEnvToolPermission {
  const parts = permissionParts(name)
  return {
    name,
    resource: msg(resourceLabels[parts.resource] || parts.resource),
    operation: msg(operationLabels[parts.operation] || parts.operation),
  }
}

export function groupAgentEnvTools(names: readonly string[]): AgentEnvToolGroup[] {
  const groups = new Map<string, AgentEnvToolGroup>()
  for (const name of names) {
    const parts = permissionParts(name)
    const item = agentEnvToolPermission(name)
    const group = groups.get(parts.resource) || { key: parts.resource, resource: item.resource, tools: [] }
    group.tools.push(item)
    groups.set(parts.resource, group)
  }
  return [...groups.values()]
}
