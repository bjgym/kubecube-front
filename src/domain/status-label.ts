import { msg } from '@/shell/i18n/messages'
/**
 * Human labels for the status words the console receives from Kubernetes and
 * from its own services. Unknown words stay untouched: a kubelet reason such as
 * CrashLoopBackOff is more useful than a guessed translation.
 */
const STATUS_LABELS: Record<string, string> = {
  Running: '运行中',
  Pending: '等待中',
  Succeeded: '已完成',
  Failed: '失败',
  Unknown: '未知',
  Active: '正常',
  Bound: '已绑定',
  Available: '可用',
  Unavailable: '不可用',
  Ready: '就绪',
  NotReady: '未就绪',
  Terminating: '正在终止',
  True: '是',
  False: '否',
  Current: '当前',
  current: '当前',
  history: '历史',
  success: '成功',
  failed: '失败',
  warning: '警告',
  critical: '严重',
  info: '信息',
  unknown: '未知',
  succeeded: '已完成',
  running: '运行中',
  pending: '等待中',
  provisioning: '创建中',
  deploying: '部署中',
  queued: '排队中',
  cancelled: '已取消',
  canceled: '已取消',
  passed: '已通过',
  completed: '已完成',
  Completed: '已完成',
  timeout: '超时',
  paused: '已暂停',
  stopped: '已停止',
  revoked: '已吊销',
  expired: '已过期',
  deleted: '已删除',
  active: '正常',
  error: '错误',
  creating: '创建中',
  ContainerCreating: '创建中',
  PodInitializing: '初始化中',
  CrashLoopBackOff: '异常重启',
  ImagePullBackOff: '镜像拉取失败',
  ErrImagePull: '镜像拉取失败',
  CreateContainerConfigError: '容器配置错误',
}

export function statusLabel(value: unknown): string {
  const raw = value === undefined || value === null ? '' : String(value)
  return Object.hasOwn(STATUS_LABELS, raw) ? msg(STATUS_LABELS[raw]) : raw || '—'
}
