<template>
  <div class="page page-stack">
    <PageHeader
      title="网络管理"
      description="按当前工作空间上下文查看网络策略连通关系；页面由 kubecube-netmgmt 组件提供，读写权限沿用当前账户的 RBAC"
      :breadcrumbs="['资源管理', '网络管理']"
    />

    <el-alert
      v-if="!scope.cluster"
      type="info"
      show-icon
      :closable="false"
      title="请先在上方工作空间选择器中选择集群与空间"
      description="网络管理组件按所选集群与空间加载；空间留空表示集群模式。"
    />
    <el-skeleton v-else-if="!scope.initialized" :rows="8" animated />
    <template v-else>
      <section class="surface scope-summary">
        <el-tag effect="plain" type="info">集群：{{ clusterLabel }}</el-tag>
        <el-tag effect="plain" type="info">空间：{{ scope.namespace || '全部空间（集群模式）' }}</el-tag>
        <span class="text-secondary">切换集群或空间会重新加载组件；组件不会在宿主页面中改写路由。</span>
      </section>
      <NetmgmtHostView :cluster="scope.cluster" :namespace="scope.namespace || undefined" />
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import PageHeader from '@/components/PageHeader.vue'
import NetmgmtHostView from '@/components/netmgmt/NetmgmtHostView.vue'
import { useScopeStore } from '@/stores/scope'

// The standalone read-only entry for tenant/project administrators. The console's
// workspace selector (AppLayout ScopeBar, rendered for every /control route) chooses the
// cluster/namespace; this view only forwards that context to the thin host component.
const scope = useScopeStore()
const clusterLabel = computed(() => scope.currentCluster?.clusterDisplayName || scope.cluster)
</script>

<style scoped>
.scope-summary {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  padding: 14px 18px;
}
.scope-summary .text-secondary {
  font-size: 12px;
}
</style>
