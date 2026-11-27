<template>
  <div class="page page-stack">
    <PageHeader
      title="会话"
      description="管理资源组的 AI 会话：会话创建后由控制器推进到 Ready，令牌只在签发时一次性展示。"
      :breadcrumbs="['应用中心']"
    >
      <template #actions>
        <el-button :icon="Refresh" :loading="loading" @click="loadGroups">刷新资源组</el-button>
      </template>
    </PageHeader>

    <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon>
      <template #default><el-button link type="primary" @click="loadGroups">重新加载</el-button></template>
    </el-alert>

    <section class="surface surface-padded">
      <div class="toolbar group-toolbar">
        <div class="toolbar__group">
          <span class="text-secondary">资源组</span>
          <el-select
            v-model="selectedKey"
            class="group-select"
            filterable
            placeholder="选择资源组"
            :loading="loading"
            data-test="session-group-select"
          >
            <el-option v-for="option in groupOptions" :key="option.key" :label="option.label" :value="option.key" />
          </el-select>
        </div>
        <span v-if="selectedGroup" class="text-secondary"> {{ selectedGroup.spec.cluster }} / {{ selectedGroup.metadata.namespace }} </span>
      </div>

      <SessionsPanel v-if="selectedGroup" :group="selectedGroup" />
      <EmptyState
        v-else-if="!loading"
        title="还没有可用的资源组"
        description="会话必须归属于一个资源组；请先在应用中心创建资源组并声明成员。"
        action-text="前往资源组"
        @action="goGroups"
      />
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Refresh } from '@element-plus/icons-vue'
import { agentApi } from '@/api/agent'
import PageHeader from '@/components/PageHeader.vue'
import EmptyState from '@/components/EmptyState.vue'
import SessionsPanel from '@/components/agent/SessionsPanel.vue'
import type { ResourceGroup } from '@/types/agent'

const route = useRoute()
const router = useRouter()
const groups = ref<ResourceGroup[]>([])
const loading = ref(false)
const error = ref('')
const selectedKey = ref(typeof route.query.group === 'string' ? route.query.group : '')

interface GroupOption {
  key: string
  label: string
}

const groupOptions = computed<GroupOption[]>(() =>
  groups.value.map((group) => ({
    key: `${group.metadata.namespace}/${group.metadata.name}`,
    label: `${group.spec.displayName || group.metadata.name}（${group.metadata.namespace} · ${group.spec.cluster}）`,
  })),
)
const selectedGroup = computed(() => groups.value.find((group) => groupKey(group) === selectedKey.value))

function groupKey(group: ResourceGroup): string {
  return `${group.metadata.namespace}/${group.metadata.name}`
}

async function loadGroups() {
  loading.value = true
  error.value = ''
  try {
    const result = await agentApi.listResourceGroups()
    groups.value = result.items
    if (!selectedGroup.value && groups.value.length) selectedKey.value = groupKey(groups.value[0]!)
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '资源组列表加载失败'
  } finally {
    loading.value = false
  }
}

function goGroups() {
  void router.push({ name: 'control.agent.resourceGroups' })
}

watch(selectedKey, (value) => {
  void router.replace({ query: value ? { ...route.query, group: value } : { ...route.query, group: undefined } })
})

onMounted(loadGroups)
</script>

<style scoped>
.group-toolbar {
  margin-bottom: 16px;
}
.group-select {
  width: 360px;
  max-width: 100%;
}
@media (max-width: 768px) {
  .group-select {
    width: 100%;
  }
}
</style>
