<template>
  <div class="page page-stack">
    <PageHeader
      :title="group ? group.spec.displayName || group.metadata.name : '资源组详情'"
      description="查看资源组的成员计数与条件，声明或释放成员，并管理该组的 AI 会话与令牌。"
      :breadcrumbs="['应用中心', '资源组']"
    >
      <template #badge>
        <StatusTag v-if="group" :status="group.status?.phase" :label="groupPhaseLabel(group.status?.phase)" />
      </template>
      <template #actions>
        <el-button :icon="Refresh" :loading="loading" @click="load">刷新</el-button>
        <el-button :icon="Back" @click="back">返回列表</el-button>
      </template>
    </PageHeader>

    <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon>
      <template #default><el-button link type="primary" @click="load">重新加载</el-button></template>
    </el-alert>

    <template v-if="group">
      <section class="surface surface-padded overview">
        <el-descriptions :column="3" size="small" border>
          <el-descriptions-item label="资源组">{{ group.metadata.namespace }} / {{ group.metadata.name }}</el-descriptions-item>
          <el-descriptions-item label="集群">{{ group.spec.cluster }}</el-descriptions-item>
          <el-descriptions-item label="环境">{{ environmentLabel(group.status?.environment) }}</el-descriptions-item>
          <el-descriptions-item label="组 UID">
            <span class="mono">{{ group.status?.groupUID || '—' }}</span>
          </el-descriptions-item>
          <el-descriptions-item label="默认会话模式">{{
            group.spec.agent?.defaultMode === 'sandbox' ? '沙箱' : '只读'
          }}</el-descriptions-item>
          <el-descriptions-item label="会话最长有效期">{{ group.spec.agent?.maxSessionTTL || '—' }}</el-descriptions-item>
          <el-descriptions-item label="声明成员">{{ group.status?.members?.declared ?? 0 }}</el-descriptions-item>
          <el-descriptions-item label="派生成员">{{ group.status?.members?.derived ?? 0 }}</el-descriptions-item>
          <el-descriptions-item label="标签丢失告警">{{ group.status?.members?.unlabelledWarnings ?? 0 }}</el-descriptions-item>
        </el-descriptions>
        <p v-if="group.spec.description" class="overview-description">{{ group.spec.description }}</p>
      </section>

      <el-tabs v-model="activeTab" class="surface detail-tabs">
        <el-tab-pane label="成员" name="members">
          <div class="tab-body">
            <div class="toolbar">
              <div class="toolbar__group">
                <el-button
                  type="primary"
                  :icon="Plus"
                  :disabled="!group.status?.groupUID"
                  data-test="declare-member"
                  @click="declareVisible = true"
                  >声明成员</el-button
                >
                <el-button :icon="Refresh" :loading="loading" @click="load">刷新计数</el-button>
              </div>
              <span class="text-secondary">声明只会给已存在的对象打上资源组标签，不会创建对象。</span>
            </div>

            <el-alert v-if="!group.members?.length" type="info" :closable="false" show-icon title="暂无可展示的成员清单">
              <template #default> 成员由控制器观测：上方计数来自组状态。声明或释放成员后，控制器会在下一轮调和时更新计数与条件。 </template>
            </el-alert>

            <el-table v-else :data="group.members" size="small" row-key="name" empty-text="暂无声明成员">
              <el-table-column label="资源类型" min-width="200">
                <template #default="{ row }"
                  ><span class="mono">{{ row.apiVersion }}/{{ row.kind }}</span></template
                >
              </el-table-column>
              <el-table-column prop="name" label="对象名称" min-width="180" />
              <el-table-column label="状态" width="130">
                <template #default><el-tag size="small" type="success" effect="plain">已声明</el-tag></template>
              </el-table-column>
              <el-table-column label="操作" width="120" fixed="right">
                <template #default="{ row }">
                  <el-button link type="danger" @click="release(row)">释放成员</el-button>
                </template>
              </el-table-column>
            </el-table>

            <section v-if="group.status?.conditions?.length" class="conditions">
              <h3>观测条件</h3>
              <el-table :data="group.status.conditions" size="small">
                <el-table-column prop="type" label="类型" width="160" />
                <el-table-column label="状态" width="100">
                  <template #default="{ row }">
                    <el-tag size="small" :type="row.status === 'True' ? 'success' : 'warning'" effect="plain">{{ row.status }}</el-tag>
                  </template>
                </el-table-column>
                <el-table-column prop="reason" label="原因" min-width="150" />
                <el-table-column prop="message" label="说明" min-width="260" />
                <el-table-column label="更新时间" width="170">
                  <template #default="{ row }">{{ formatDate(row.lastTransitionTime, true) }}</template>
                </el-table-column>
              </el-table>
            </section>
          </div>
        </el-tab-pane>
        <el-tab-pane label="会话" name="sessions">
          <div class="tab-body">
            <SessionsPanel :group="group" />
          </div>
        </el-tab-pane>
      </el-tabs>

      <DeclareMemberDialog
        v-model="declareVisible"
        :namespace="group.metadata.namespace || ''"
        :group-name="group.metadata.name"
        @declared="load"
      />
    </template>

    <EmptyState
      v-else-if="!loading && !error"
      title="资源组不存在"
      description="该资源组可能已被删除，或当前账号没有读取权限。"
      action-text="返回列表"
      @action="back"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Back, Plus, Refresh } from '@element-plus/icons-vue'
import { agentApi } from '@/api/agent'
import { formatDate } from '@/utils/format'
import PageHeader from '@/components/PageHeader.vue'
import EmptyState from '@/components/EmptyState.vue'
import StatusTag from '@/components/StatusTag.vue'
import DeclareMemberDialog from '@/components/agent/DeclareMemberDialog.vue'
import SessionsPanel from '@/components/agent/SessionsPanel.vue'
import type { AgentMemberRef, ResourceGroup } from '@/types/agent'

const route = useRoute()
const router = useRouter()
const group = ref<ResourceGroup | null>(null)
const loading = ref(false)
const error = ref('')
const activeTab = ref('members')
const declareVisible = ref(false)

const namespace = computed(() => String(route.params.namespace || ''))
const name = computed(() => String(route.params.name || ''))

const groupPhaseLabels: Record<string, string> = { Pending: '等待就绪', Ready: '已就绪', Degraded: '降级' }
const environmentLabels: Record<string, string> = { prod: '生产', staging: '预发', dev: '开发' }
function groupPhaseLabel(phase?: string): string {
  return phase ? groupPhaseLabels[phase] || phase : '未知'
}
function environmentLabel(environment?: string): string {
  return environment ? environmentLabels[environment] || environment : '—'
}

async function load() {
  if (!namespace.value || !name.value) return
  loading.value = true
  error.value = ''
  try {
    group.value = await agentApi.getResourceGroup(namespace.value, name.value)
  } catch (cause) {
    group.value = null
    error.value = cause instanceof Error ? cause.message : '资源组读取失败'
  } finally {
    loading.value = false
  }
}

async function release(member: AgentMemberRef) {
  const current = group.value
  if (!current) return
  try {
    await ElMessageBox.confirm(
      `释放后对象 ${member.kind}/${member.name} 只是在资源组内的标签被移除，对象本身不会被删除。确认释放吗？`,
      '释放成员',
      { confirmButtonText: '确认释放', cancelButtonText: '取消', type: 'warning' },
    )
  } catch {
    return
  }
  try {
    await agentApi.releaseMember(current.metadata.namespace || '', current.metadata.name, member.kind, member.name, member.apiVersion)
    ElMessage.success('成员已释放')
    await load()
  } catch {
    // 请求层已提示失败原因。
  }
}

function back() {
  void router.push({ name: 'control.agent.resourceGroups' })
}

watch(() => route.params.name, load, { immediate: true })
</script>

<style scoped>
.overview-description {
  margin-top: 14px;
  color: var(--text-secondary);
  line-height: 22px;
}
.detail-tabs {
  padding: 4px 20px 20px;
}
.detail-tabs :deep(.el-tabs__header) {
  margin-bottom: 18px;
}
.tab-body {
  display: flex;
  min-height: 220px;
  flex-direction: column;
  gap: 14px;
}
.conditions {
  margin-top: 8px;
}
.conditions h3 {
  margin-bottom: 10px;
  font-size: 15px;
}
</style>
