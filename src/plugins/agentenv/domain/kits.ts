import { msg } from '@/shell/i18n/messages'
import type { MiddlewareTemplate } from './types'
const uses: Record<string, string> = {
  get mysql() {
    return msg('关系数据库 MySQL')
  },
  get postgresql() {
    return msg('关系数据库 PostgreSQL pg')
  },
  get mongodb() {
    return msg('文档数据库 MongoDB')
  },
  get clickhouse() {
    return msg('列式数据库 SQL')
  },
  get redis() {
    return msg('缓存 RESP')
  },
  get memcached() {
    return msg('缓存 TCP')
  },
  get minio() {
    return msg('对象存储 S3')
  },
  get kafka() {
    return msg('消息队列 Kafka')
  },
  get rabbitmq() {
    return msg('消息队列 AMQP')
  },
  get rocketmq() {
    return msg('消息队列 RocketMQ')
  },
  get pulsar() {
    return msg('消息队列 Pulsar')
  },
  get nats() {
    return msg('消息队列 NATS')
  },
  get emqx() {
    return msg('消息队列 MQTT')
  },
  get elasticsearch() {
    return msg('搜索 REST HTTP')
  },
  get opensearch() {
    return msg('搜索 REST HTTP')
  },
  get solr() {
    return msg('搜索 HTTP')
  },
  get nexus() {
    return msg('流水线制品库 HTTP')
  },
  get artifactory() {
    return msg('流水线制品库 HTTP')
  },
  get registry() {
    return msg('镜像仓库 Docker Registry HTTP')
  },
  get etcd() {
    return msg('注册中心 服务发现 分布式键值 gRPC')
  },
  get consul() {
    return msg('注册中心 服务发现 HTTP DNS')
  },
  get nacos() {
    return msg('注册中心 服务发现 配置管理 HTTP')
  },
  get zookeeper() {
    return msg('注册中心 协调服务 TCP')
  },
  get vault() {
    return msg('密钥管理 HTTP')
  },
  get jaeger() {
    return msg('追踪 tracing OTLP')
  },
  get zipkin() {
    return msg('追踪 tracing HTTP')
  },
  get skywalking() {
    return msg('追踪 tracing gRPC')
  },
  get loki() {
    return msg('日志 logging HTTP')
  },
  get 'fluent-bit'() {
    return msg('日志采集 logging')
  },
  get monitoring() {
    return msg('监控 metrics HTTP')
  },
}
export function describeKit(t: MiddlewareTemplate) {
  const defaults = t.defaults ?? {}
  const request = (t.manifest_tmpl || '')
    .match(/requests:\s*\n((?:[ \t]+(?:memory|cpu):[^\n]+\n?)+)/)?.[1]
    ?.trim()
    .replace(/\s+/g, ' ')
  const storage = defaults.storage_size
    ? msg('持久卷 {{0}} · {{1}}', defaults.storage_size, defaults.storage_class || msg('默认存储类'))
    : msg('未声明默认持久卷，请核对 YAML')
  const protocol = uses[t.name.toLowerCase()] || t.type
  const port = defaults.port || t.form_schema?.find((f) => f.key === 'port')?.default || msg('见 YAML')
  return {
    protocol,
    summary: msg(
      '{{0}} · 服务端口 {{1}} · {{2}} · 单容器资源请求 {{3}} · 副本 {{4}}',
      protocol,
      port,
      storage,
      request || msg('未指定，请核对 YAML'),
      defaults.replicas ?? msg('未指定'),
    ),
  }
}
export function matchesKit(t: MiddlewareTemplate, filter: string, type?: string) {
  return (
    (!type || type === t.type) &&
    [t.name, t.type, t.description, describeKit(t).protocol].join(' ').toLowerCase().includes(filter.trim().toLowerCase())
  )
}
