import type { MiddlewareTemplate } from './types'
const uses: Record<string, string> = {
  mysql: '关系数据库 MySQL',
  postgresql: '关系数据库 PostgreSQL pg',
  mongodb: '文档数据库 MongoDB',
  clickhouse: '列式数据库 SQL',
  redis: '缓存 RESP',
  memcached: '缓存 TCP',
  minio: '对象存储 S3',
  kafka: '消息队列 Kafka',
  rabbitmq: '消息队列 AMQP',
  rocketmq: '消息队列 RocketMQ',
  pulsar: '消息队列 Pulsar',
  nats: '消息队列 NATS',
  emqx: '消息队列 MQTT',
  elasticsearch: '搜索 REST HTTP',
  opensearch: '搜索 REST HTTP',
  solr: '搜索 HTTP',
  nexus: '流水线制品库 HTTP',
  artifactory: '流水线制品库 HTTP',
  registry: '镜像仓库 Docker Registry HTTP',
  etcd: '注册中心 服务发现 分布式键值 gRPC',
  consul: '注册中心 服务发现 HTTP DNS',
  nacos: '注册中心 服务发现 配置管理 HTTP',
  zookeeper: '注册中心 协调服务 TCP',
  vault: '密钥管理 HTTP',
  jaeger: '追踪 tracing OTLP',
  zipkin: '追踪 tracing HTTP',
  skywalking: '追踪 tracing gRPC',
  loki: '日志 logging HTTP',
  'fluent-bit': '日志采集 logging',
  monitoring: '监控 metrics HTTP',
}
export function describeKit(t: MiddlewareTemplate) {
  const defaults = t.defaults ?? {}
  const request = (t.manifest_tmpl || '')
    .match(/requests:\s*\n((?:[ \t]+(?:memory|cpu):[^\n]+\n?)+)/)?.[1]
    ?.trim()
    .replace(/\s+/g, ' ')
  const storage = defaults.storage_size
    ? `持久卷 ${defaults.storage_size} · ${defaults.storage_class || '默认存储类'}`
    : '未声明默认持久卷，请核对 YAML'
  const protocol = uses[t.name.toLowerCase()] || t.type
  const port = defaults.port || t.form_schema?.find((f) => f.key === 'port')?.default || '见 YAML'
  return {
    protocol,
    summary: `${protocol} · 服务端口 ${port} · ${storage} · 单容器资源请求 ${request || '未指定，请核对 YAML'} · 副本 ${defaults.replicas ?? '未指定'}`,
  }
}
export function matchesKit(t: MiddlewareTemplate, filter: string, type?: string) {
  return (
    (!type || type === t.type) &&
    [t.name, t.type, t.description, describeKit(t).protocol].join(' ').toLowerCase().includes(filter.trim().toLowerCase())
  )
}
