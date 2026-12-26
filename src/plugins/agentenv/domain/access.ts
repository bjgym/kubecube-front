export const toolHelp: Record<string, string> = {
  env_describe: '查看环境概况',
  env_endpoints: '查看访问端点',
  env_reset: '重置工作区，可能丢失改动',
  shell_exec: '在运行时执行 Shell 命令',
  process_start: '启动进程',
  process_list: '查看进程列表',
  process_stop: '终止进程',
  service_logs: '只读服务日志',
  file_list: '浏览目录',
  file_read: '读取文件',
  file_write: '写入文件，可能覆盖内容',
  browser_navigate: '导航到网页',
  browser_click: '点击页面元素',
  browser_type: '在页面输入',
  browser_snapshot: '获取页面快照',
  browser_screenshot: '抓取浏览器截图',
  browser_console: '查看控制台日志',
  browser_network: '查看网络请求',
  browser_eval: '执行页面脚本',
  middleware_status: '查看中间件状态',
  middleware_query: '执行数据库查询',
  middleware_reset_seed: '重置数据库，可能覆盖已绑定实例的数据',
  middleware_list: '查看中间件实例',
  middleware_catalog_list: '列出中间件目录',
  middleware_attach: '挂载中间件',
  middleware_detach: '卸载中间件',
  middleware_create: '创建中间件',
  env_list: '列出环境',
  env_get: '查看环境',
  env_create: '创建环境',
  env_delete: '删除环境',
  env_expose: '开放访问端口',
  pipeline_run_logs: '读取流水线日志',
  pipeline_run_get: '查看流水线',
  pipeline_run_cancel: '取消流水线',
  app_env_rebuild: '重新构建服务',
  app_env_runtime_start: '启动伴生运行时',
  app_env_runtime_stop: '停止伴生运行时',
}
for (const [prefix, target] of Object.entries({ project: '工程', app: '编排', app_env: '应用环境' })) {
  for (const [suffix, action] of Object.entries({ list: '列出', get: '查看', create: '创建', update: '修改', delete: '删除' }))
    toolHelp[prefix + '_' + suffix] = action + target
}
export function readOnlyTool(name: string) {
  return /_(?:list|get|describe|endpoints|logs|read|snapshot|screenshot|console|network|status)$/.test(name)
}
export function toolLabel(name: string) {
  return (toolHelp[name] || '其他工具') + ' · ' + name
}
