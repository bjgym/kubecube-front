<template>
  <div class="page page-stack">
    <PageHeader
      title="授权"
      description="授权决定 AI 会话能读取哪些对象。被更宽授权吸收的授权会折叠展示，其判定结果不变。"
      :breadcrumbs="['应用中心']"
    >
      <template #actions>
        <el-button :icon="Refresh" :loading="loading" @click="load">刷新</el-button>
        <el-button type="primary" :icon="Plus" data-test="create-permission" @click="createVisible = true">新建授权</el-button>
      </template>
    </PageHeader>

    <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon>
      <template #default><el-button link type="primary" @click="load">重新加载</el-button></template>
    </el-alert>

    <section class="surface surface-padded">
      <div class="toolbar permission-toolbar">
        <div class="toolbar__group">
          <span class="text-secondary">生效授权 {{ activePermissions.length }} 条</span>
          <span v-if="absorbedPermissions.length" class="text-tertiary">· 被吸收 {{ absorbedPermissions.length }} 条</span>
        </div>
        <span class="text-tertiary">范围预览为评审辅助，实际判定始终以实时对象为准。</span>
      </div>

      <el-table v-loading="loading" :data="activePermissions" size="small" row-key="metadata.name" empty-text="暂无生效授权">
        <el-table-column label="授权名称" min-width="220">
          <template #default="{ row }">
            <span class="mono">{{ row.metadata.name }}</span>
            <el-tag v-if="row.status?.absorbedCount" type="info" size="small" effect="plain" class="absorbed-count">
              吸收 {{ row.status.absorbedCount }} 条
            </el-tag>
            <div class="text-tertiary permission-namespace">{{ row.metadata.namespace }}</div>
          </template>
        </el-table-column>
        <el-table-column label="效果" width="100">
          <template #default="{ row }">
            <el-tag size="small" :type="row.spec.effect === 'Deny' ? 'danger' : 'success'" effect="plain">
              {{ row.spec.effect === 'Deny' ? '拒绝' : '允许' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="来源" width="110">
          <template #default="{ row }">{{ sourceLabel(row.spec.source) }}</template>
        </el-table-column>
        <el-table-column label="阶段" width="110">
          <template #default="{ row }"><StatusTag :status="row.status?.phase" :label="phaseLabel(row.status?.phase)" /></template>
        </el-table-column>
        <el-table-column label="覆盖范围" min-width="260">
          <template #default="{ row }">
            <div class="scope-line">
              <span v-for="namespace in row.spec.namespaces || []" :key="namespace" class="scope-chip">{{ namespace }}</span>
              <span v-if="!(row.spec.namespaces || []).length" class="text-tertiary">按组成员</span>
            </div>
            <div class="text-tertiary scope-kinds">{{ (row.spec.target?.kinds || []).join('、') || '全部类型' }}</div>
          </template>
        </el-table-column>
        <el-table-column label="已知对象数" width="120">
          <template #default="{ row }">{{ row.status?.resolved?.objects ?? '—' }}</template>
        </el-table-column>
        <el-table-column label="操作" width="220" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" :data-test="`resolve-permission-${row.metadata.name}`" @click="openResolve(row)"
              >范围预览</el-button
            >
            <el-button link type="warning" :disabled="row.status?.phase !== 'Active'" @click="revokePermission(row)">吊销</el-button>
            <el-button link type="danger" @click="deletePermission(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>

      <EmptyState
        v-if="!loading && !activePermissions.length && !error"
        title="暂无生效授权"
        description="授权来自控制器生成的基线、人工创建的长期授权，以及已批准的权限申请。"
        action-text="新建授权"
        @action="createVisible = true"
      />

      <el-collapse v-if="absorbedPermissions.length" v-model="absorbedOpen" class="absorbed-collapse">
        <el-collapse-item name="absorbed">
          <template #title>
            <div class="absorbed-header">
              <AbsorbedBadge />
              <span>被更宽授权吸收的授权（{{ absorbedPermissions.length }}）</span>
            </div>
          </template>
          <el-alert type="info" :closable="false" show-icon title="吸收只改变展示与自动裁决，不改变判定结果">
            <template #default>这些授权仍按原范围生效；删除父授权后会自动恢复为生效授权。</template>
          </el-alert>
          <el-table :data="absorbedPermissions" size="small" row-key="metadata.name">
            <el-table-column label="授权名称" min-width="220">
              <template #default="{ row }">
                <span class="mono">{{ row.metadata.name }}</span>
                <div class="text-tertiary permission-namespace">被 {{ row.status?.absorbedBy || '更宽授权' }} 吸收</div>
              </template>
            </el-table-column>
            <el-table-column label="效果" width="100">
              <template #default="{ row }">
                <el-tag size="small" :type="row.spec.effect === 'Deny' ? 'danger' : 'success'" effect="plain">
                  {{ row.spec.effect === 'Deny' ? '拒绝' : '允许' }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column label="覆盖范围" min-width="240">
              <template #default="{ row }">
                {{ (row.spec.namespaces || []).join('、') || '按组成员' }} · {{ (row.spec.target?.kinds || []).join('、') || '全部类型' }}
              </template>
            </el-table-column>
            <el-table-column label="已知对象数" width="120">
              <template #default="{ row }">{{ row.status?.resolved?.objects ?? '—' }}</template>
            </el-table-column>
            <el-table-column label="操作" width="120" fixed="right">
              <template #default="{ row }">
                <el-button link type="primary" @click="openResolve(row)">范围预览</el-button>
              </template>
            </el-table-column>
          </el-table>
        </el-collapse-item>
      </el-collapse>
    </section>

    <CreatePermissionDialog v-model="createVisible" :groups="groups" @created="load" />

    <el-dialog v-model="resolveVisible" title="范围预览" width="520px">
      <template v-if="resolvedPermission">
        <el-descriptions :column="1" size="small" border>
          <el-descriptions-item label="授权">
            <span class="mono">{{ resolvedPermission.metadata.name }}</span>
          </el-descriptions-item>
          <el-descriptions-item label="作用域">
            {{ (resolvedPermission.spec.namespaces || []).join('、') || '按组成员' }}
          </el-descriptions-item>
        </el-descriptions>
        <el-alert v-if="resolveError" :title="resolveError" type="error" :closable="false" show-icon class="resolve-alert">
          <template #default>预览接口不可用时不能推断范围，请检查服务状态后重试。</template>
        </el-alert>
        <ResolvePreview v-else :resolved="resolved" :loading="resolving" class="resolve-preview" />
      </template>
      <template #footer>
        <el-button @click="resolveVisible = false">关闭</el-button>
        <el-button type="primary" :loading="resolving" @click="refreshResolve">重新预览</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Plus, Refresh } from '@element-plus/icons-vue'
import { agentApi } from '@/api/agent'
import PageHeader from '@/components/PageHeader.vue'
import EmptyState from '@/components/EmptyState.vue'
import StatusTag from '@/components/StatusTag.vue'
import AbsorbedBadge from '@/components/agent/AbsorbedBadge.vue'
import ResolvePreview from '@/components/agent/ResolvePreview.vue'
import CreatePermissionDialog from '@/components/agent/CreatePermissionDialog.vue'
import type { AgentPermission, AgentPermissionResolved, ResourceGroup } from '@/types/agent'

const permissions = ref<AgentPermission[]>([])
const groups = ref<ResourceGroup[]>([])
const loading = ref(false)
const error = ref('')
const createVisible = ref(false)
const absorbedOpen = ref<string[]>([])

const resolveVisible = ref(false)
const resolving = ref(false)
const resolveError = ref('')
const resolved = ref<AgentPermissionResolved>()
const resolvedPermission = ref<AgentPermission | null>(null)

const activePermissions = computed(() => permissions.value.filter((permission) => !permission.status?.absorbedBy))
const absorbedPermissions = computed(() => permissions.value.filter((permission) => Boolean(permission.status?.absorbedBy)))

const sourceLabels: Record<string, string> = { Baseline: '基线', Manual: '手工', Request: '申请' }
const phaseLabels: Record<string, string> = { Pending: '待生效', Active: '生效中', Expired: '已过期', Revoked: '已吊销' }

function sourceLabel(source?: string): string {
  return source ? sourceLabels[source] || source : '—'
}
function phaseLabel(phase?: string): string {
  return phase ? phaseLabels[phase] || phase : '未知'
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const result = await agentApi.listAgentPermissions()
    permissions.value = result.items
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '授权列表加载失败'
  } finally {
    loading.value = false
  }
}

async function loadGroups() {
  try {
    groups.value = (await agentApi.listResourceGroups()).items
  } catch {
    groups.value = []
  }
}

async function openResolve(permission: AgentPermission) {
  resolvedPermission.value = permission
  resolved.value = undefined
  resolveError.value = ''
  resolveVisible.value = true
  await refreshResolve()
}

async function refreshResolve() {
  const permission = resolvedPermission.value
  if (!permission) return
  resolving.value = true
  resolveError.value = ''
  try {
    resolved.value = await agentApi.resolveAgentPermission(permission.metadata.namespace || '', permission.metadata.name)
  } catch (cause) {
    resolveError.value = cause instanceof Error ? cause.message : '范围预览失败'
  } finally {
    resolving.value = false
  }
}

async function revokePermission(permission: AgentPermission) {
  try {
    await ElMessageBox.confirm(
      `吊销后授权立即失效，但记录会保留（阶段变为 Revoked）。确认吊销 ${permission.metadata.name} 吗？`,
      '吊销授权',
      { confirmButtonText: '确认吊销', cancelButtonText: '取消', type: 'warning', confirmButtonClass: 'el-button--danger' },
    )
  } catch {
    return
  }
  try {
    await agentApi.revokeAgentPermission(permission.metadata.namespace || '', permission.metadata.name)
    ElMessage.success('授权已吊销')
    await load()
  } catch {
    // 请求层已提示失败原因。
  }
}

async function deletePermission(permission: AgentPermission) {
  try {
    await ElMessageBox.confirm(`删除后无法恢复，确认删除授权 ${permission.metadata.name} 吗？`, '删除授权', {
      confirmButtonText: '确认删除',
      cancelButtonText: '取消',
      type: 'warning',
      confirmButtonClass: 'el-button--danger',
    })
  } catch {
    return
  }
  try {
    await agentApi.deleteAgentPermission(permission.metadata.namespace || '', permission.metadata.name)
    ElMessage.success('授权已删除')
    await load()
  } catch {
    // 请求层已提示失败原因。
  }
}

onMounted(() => {
  void load()
  void loadGroups()
})
</script>

<style scoped>
.permission-toolbar {
  margin-bottom: 14px;
}
.permission-namespace {
  margin-top: 2px;
  font-size: 12px;
}
.absorbed-count {
  margin-left: 8px;
}
.scope-line {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.scope-chip {
  padding: 1px 6px;
  color: var(--text-regular);
  background: var(--surface-subtle);
  border: 1px solid var(--border-light);
  border-radius: 4px;
  font-size: 12px;
}
.scope-kinds {
  margin-top: 4px;
  font-size: 12px;
}
.absorbed-collapse {
  margin-top: 18px;
  border-top: 1px solid var(--border-light);
}
.absorbed-header {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
}
.absorbed-collapse :deep(.el-collapse-item__content) {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.resolve-preview,
.resolve-alert {
  margin-top: 16px;
}
</style>
