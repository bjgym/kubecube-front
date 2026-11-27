<template>
  <section class="resolve-preview" aria-label="授权范围预览">
    <div class="resolve-preview__metrics">
      <div class="resolve-metric">
        <span class="resolve-metric__label">对象数</span>
        <strong class="resolve-metric__value">{{ resolved ? resolved.objects : '—' }}</strong>
      </div>
      <div class="resolve-metric">
        <span class="resolve-metric__label">命名空间数</span>
        <strong class="resolve-metric__value">{{ resolved ? resolved.namespaces : '—' }}</strong>
      </div>
      <div class="resolve-metric">
        <span class="resolve-metric__label">是否截断</span>
        <strong class="resolve-metric__value">{{ resolved ? (resolved.truncated ? '已截断' : '未截断') : '—' }}</strong>
      </div>
    </div>
    <div v-if="resolved && resolved.sample && resolved.sample.length" class="resolve-preview__sample">
      <span class="resolve-preview__sample-label">样例</span>
      <el-tag v-for="item in resolved.sample" :key="item" size="small" effect="plain" class="mono">{{ item }}</el-tag>
    </div>
    <p v-else-if="resolved" class="text-tertiary resolve-preview__empty">控制器未返回样例对象；对象数来自实际列表。</p>
    <p v-if="loading" class="text-secondary resolve-preview__loading">正在计算范围预览…</p>
  </section>
</template>

<script setup lang="ts">
import type { AgentPermissionResolved } from '@/types/agent'

defineProps<{ resolved?: AgentPermissionResolved; loading?: boolean }>()
</script>

<style scoped>
.resolve-preview {
  padding: 14px 16px;
  background: var(--surface-subtle);
  border: 1px solid var(--border-light);
  border-radius: var(--radius-md);
}
.resolve-preview__metrics {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}
.resolve-metric {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.resolve-metric__label {
  color: var(--text-secondary);
  font-size: 12px;
}
.resolve-metric__value {
  color: var(--text-primary);
  font-size: 18px;
  font-weight: 600;
}
.resolve-preview__sample {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 14px;
}
.resolve-preview__sample-label {
  color: var(--text-secondary);
  font-size: 12px;
}
.resolve-preview__empty,
.resolve-preview__loading {
  margin-top: 12px;
  font-size: 12px;
}
@media (max-width: 768px) {
  .resolve-preview__metrics {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
