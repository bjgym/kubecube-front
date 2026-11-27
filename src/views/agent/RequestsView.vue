<template>
  <div class="page page-stack">
    <PageHeader
      title="请求中心"
      description="AI 会话提交的权限申请在这里审批：审批前核对申请原因、范围预览与审批账本，同一申请只能由非提交人处理。"
      :breadcrumbs="['应用中心']"
    >
      <template #actions>
        <el-select v-model="phase" class="phase-filter" data-test="request-phase-filter" @change="load">
          <el-option label="全部阶段" value="" />
          <el-option label="待审批" value="Pending" />
          <el-option label="已通过" value="Approved" />
          <el-option label="已驳回" value="Rejected" />
        </el-select>
        <el-button :icon="Refresh" :loading="loading" @click="load">刷新</el-button>
      </template>
    </PageHeader>

    <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon>
      <template #default><el-button link type="primary" @click="load">重新加载</el-button></template>
    </el-alert>

    <section class="surface surface-padded">
      <el-table v-loading="loading" :data="requests" size="small" row-key="metadata.name" empty-text="当前筛选条件下没有权限申请">
        <el-table-column label="申请" min-width="230">
          <template #default="{ row }">
            <span class="mono">{{ row.metadata.name }}</span>
            <div class="text-tertiary request-namespace">{{ row.metadata.namespace }}</div>
          </template>
        </el-table-column>
        <el-table-column label="发起会话" min-width="170">
          <template #default="{ row }"
            ><span class="mono">{{ row.spec.sessionRef?.name || '—' }}</span></template
          >
        </el-table-column>
        <el-table-column label="申请原因" min-width="260">
          <template #default="{ row }">
            <span class="reason-text" :title="row.spec.reason">{{ row.spec.reason || '—' }}</span>
          </template>
        </el-table-column>
        <el-table-column label="阶段" width="120">
          <template #default="{ row }"><StatusTag :status="row.status?.phase" :label="phaseLabel(row.status?.phase)" /></template>
        </el-table-column>
        <el-table-column label="审批进度" width="120">
          <template #default="{ row }"> {{ (row.status?.approvals || []).length }} / {{ row.status?.requiredApprovers ?? 1 }} </template>
        </el-table-column>
        <el-table-column label="范围对象数" width="130">
          <template #default="{ row }">{{ row.resolved?.objects ?? '—' }}</template>
        </el-table-column>
        <el-table-column label="创建时间" width="160">
          <template #default="{ row }">{{ formatDate(row.metadata.creationTimestamp) }}</template>
        </el-table-column>
        <el-table-column label="操作" width="130" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" data-test="open-permission-request" @click="openDetail(row)">
              {{ row.status?.phase === 'Pending' ? '审批' : '查看' }}
            </el-button>
          </template>
        </el-table-column>
      </el-table>
      <EmptyState
        v-if="!loading && !requests.length && !error"
        title="没有待处理的权限申请"
        description="AI 会话在授权范围外读取时提交申请，这里会出现待审批记录。"
      />
    </section>

    <ApprovePermissionRequestDialog v-model="detailVisible" :request="detailRequest" @done="onDecided" />
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { Refresh } from '@element-plus/icons-vue'
import { agentApi } from '@/api/agent'
import { formatDate } from '@/utils/format'
import PageHeader from '@/components/PageHeader.vue'
import EmptyState from '@/components/EmptyState.vue'
import StatusTag from '@/components/StatusTag.vue'
import ApprovePermissionRequestDialog from '@/components/agent/ApprovePermissionRequestDialog.vue'
import type { AgentPermissionRequest, AgentReceipt } from '@/types/agent'

const requests = ref<AgentPermissionRequest[]>([])
const loading = ref(false)
const error = ref('')
const phase = ref('')
const detailVisible = ref(false)
const detailRequest = ref<AgentPermissionRequest | null>(null)

const phaseLabels: Record<string, string> = {
  Pending: '待审批',
  Approved: '已通过',
  Rejected: '已驳回',
  Expired: '已过期',
  Cancelled: '已撤回',
}
function phaseLabel(value?: string): string {
  return value ? phaseLabels[value] || value : '未知'
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    requests.value = (await agentApi.listPermissionRequests(phase.value ? { phase: phase.value } : {})).items
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '权限申请列表加载失败'
  } finally {
    loading.value = false
  }
}

async function openDetail(request: AgentPermissionRequest) {
  detailRequest.value = request
  detailVisible.value = true
  try {
    detailRequest.value = await agentApi.getPermissionRequest(request.metadata.namespace || '', request.metadata.name)
  } catch {
    // 列表数据仍可展示；详情读取失败不覆盖已有内容。
  }
}

function onDecided(_receipt: AgentReceipt) {
  void load()
}

onMounted(load)
</script>

<style scoped>
.phase-filter {
  width: 140px;
}
.request-namespace {
  margin-top: 2px;
  font-size: 12px;
}
.reason-text {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-height: 20px;
}
</style>
