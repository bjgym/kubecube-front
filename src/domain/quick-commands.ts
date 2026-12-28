import { msg } from '@/shell/i18n/messages'
/**
 * The kubectl commands the tools page offers.
 *
 * The Vue console listed eight commands, each with a copy button and a
 * description, with the current space filled in. The React page kept a single
 * command in a read-only input, so an operator arriving to "install kubectl
 * and connect" got one screenshot of the fastest path and nothing for the
 * questions that follow.
 */
export interface QuickCommand {
  id: string
  title: string
  command: string
  description: string
}

export function quickCommands(namespace: string): QuickCommand[] {
  const space = namespace || '<namespace>'
  return [
    {
      id: 'nodes',
      title: msg('查看集群节点'),
      command: 'kubectl get nodes -o wide',
      description: msg('查看节点状态、角色、内外网地址与版本信息。'),
    },
    {
      id: 'pods',
      title: msg('查看全部 Pod'),
      command: 'kubectl get pods -A -o wide',
      description: msg('跨命名空间查看工作负载运行状态及所在节点。'),
    },
    {
      id: 'namespace-pods',
      title: msg('查看当前空间 Pod'),
      command: `kubectl get pods -n ${space}`,
      description: msg('仅查看 {{0}} 空间内的 Pod 资源。', space),
    },
    {
      id: 'describe',
      title: msg('诊断 Pod 状态'),
      command: `kubectl describe pod <pod-name> -n ${space}`,
      description: msg('查看 Pod 的详细配置、调度过程与最近事件。'),
    },
    {
      id: 'logs',
      title: msg('持续查看日志'),
      command: `kubectl logs -f <pod-name> -n ${space}`,
      description: msg('实时输出容器日志；多容器 Pod 可追加 -c <container>。'),
    },
    {
      id: 'apply',
      title: msg('应用 YAML 配置'),
      command: 'kubectl --context <context> apply -n ' + space + ' -f resource.yaml',
      description: msg('以声明式方式创建或更新 YAML 中描述的 Kubernetes 资源。'),
    },
    {
      id: 'crd',
      title: msg('查看自定义资源'),
      command: 'kubectl get crd',
      description: msg('列出集群中已经注册的 CustomResourceDefinition。'),
    },
    {
      id: 'contexts',
      title: msg('查看与切换上下文'),
      command: 'kubectl config get-contexts',
      description: msg('使用 kubectl config use-context <name> 切换访问上下文。'),
    },
  ]
}

/**
 * The three install paths, one per platform.
 *
 * The Linux line was replaced with "refer to the official docs", which leaves
 * the platform most clusters run on without a command.
 */
export const INSTALL_PATHS: ReadonlyArray<{ platform: string; command: string; note?: string }> = [
  { platform: 'Windows', command: 'winget install -e --id Kubernetes.kubectl' },
  { platform: 'macOS', command: 'brew install kubectl' },
  {
    platform: 'Linux',
    command:
      'curl -LO "https://dl.k8s.io/release/$(curl -L -s https://dl.k8s.io/release/stable.txt)/bin/linux/amd64/kubectl"\nchmod +x kubectl\nsudo install -o root -g root -m 0755 kubectl /usr/local/bin/kubectl\nrm kubectl',
    get note() {
      return msg('其他 CPU 架构请将 amd64 替换为 arm64 等对应架构。')
    },
  },
]

/**
 * The clipboard fallback.
 *
 * `navigator.clipboard` is unavailable outside a secure context, and a failed
 * copy used to look like a successful one because nothing caught the rejection.
 * `document.execCommand('copy')` is deprecated but is the only path a plain
 * http deployment has.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // Fall through to the legacy path rather than reporting a false success.
  }
  try {
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    const copied = document.execCommand('copy')
    area.remove()
    return copied
  } catch {
    return false
  }
}
