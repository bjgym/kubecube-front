import { msg } from '@/shell/i18n/messages'
export interface IngressPathForm {
  path: string
  pathType: 'Prefix' | 'Exact' | 'ImplementationSpecific'
  serviceName: string
  servicePort: number | string
}

export interface IngressRuleForm {
  host: string
  paths: IngressPathForm[]
}

export interface IngressTlsForm {
  hosts: string
  secretName: string
}

export interface IngressSpecInput {
  className: string
  rules: IngressRuleForm[]
  tls: IngressTlsForm[]
  editing: boolean
}

export function ingressMappings(spec: Record<string, any>) {
  return (spec.rules ?? []).flatMap((rule: Record<string, any>) =>
    (rule.http?.paths ?? []).map((p: Record<string, any>) => {
      const service = p.backend?.service
      const cert = (spec.tls ?? []).find((tls: Record<string, any>) => tls.hosts?.includes(rule.host))
      return [
        rule.host || '*',
        p.path || '/',
        service?.name ?? '—',
        service?.port?.number ?? service?.port?.name ?? '—',
        cert?.secretName || msg('未配置'),
      ].join(' · ')
    }),
  ) as string[]
}
export function mergeIngressSpec(spec: Record<string, any>, input: IngressSpecInput): Record<string, any> {
  const rules = input.rules
    .filter((rule) => rule.host || rule.paths.some((path) => path.path || path.serviceName))
    .map((rule) => ({
      ...(rule.host ? { host: rule.host } : {}),
      http: {
        paths: rule.paths
          .filter((path) => path.path || path.serviceName)
          .map((path) => ({
            path: path.path || '/',
            pathType: path.pathType,
            backend: {
              service: {
                name: path.serviceName,
                port: typeof path.servicePort === 'string' ? { name: path.servicePort } : { number: path.servicePort },
              },
            },
          })),
      },
    }))
  const tls = input.tls
    .filter((entry) => entry.secretName)
    .map((entry) => ({
      ...(entry.hosts.trim()
        ? {
            hosts: entry.hosts
              .split(',')
              .map((host) => host.trim())
              .filter(Boolean),
          }
        : {}),
      secretName: entry.secretName,
    }))
  const next: Record<string, any> = { ...spec, rules }
  const className = input.className.trim()
  if (className) next.ingressClassName = className
  else delete next.ingressClassName
  if (tls.length) next.tls = tls
  else if (input.editing) next.tls = []
  else delete next.tls
  return next
}
