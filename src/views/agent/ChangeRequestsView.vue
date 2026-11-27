<template>
  <div class="page page-stack">
    <PageHeader
      title="变更请求"
      description="AI 会话提交的变更需要人工审批后记录落地；平台自身从不写入生产，land 只记录落地人与时间。"
      :breadcrumbs="['应用中心']"
    >
      <template #actions>
        <el-button :icon="Refresh" :loading="loading" @click="load">刷新</el-button>
      </template>
    </PageHeader>

    <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon>
      <template #default><el-button link type="primary" @click="load">重新加载</el-button></template>
    </el-alert>

    <section class="surface surface-padded">
      <el-table v-loading="loading" :data="requests" size="small" row-key="metadata.name" empty-text="暂无变更请求">
        <el-table-column label="变更单" min-width="200">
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
        <el-table-column label="摘要" min-width="240">
          <template #default="{ row }">{{ row.spec.summary || '—' }}</template>
        </el-table-column>
        <el-table-column label="证据" min-width="240">
          <template #default="{ row }">
            <div class="evidence-tags">
              <el-tag v-for="item in evidenceItems(row)" :key="item.label" size="small" :type="item.type" effect="plain">
                {{ item.label }}
              </el-tag>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="阶段" width="120">
          <template #default="{ row }"><StatusTag :status="row.status?.phase" :label="phaseLabel(row.status?.phase)" /></template>
        </el-table-column>
        <el-table-column label="审批进度" width="120">
          <template #default="{ row }"> {{ (row.status?.approvals || []).length }} / {{ row.status?.requiredApprovers ?? 0 }} </template>
        </el-table-column>
        <el-table-column label="操作" width="120" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" data-test="open-change-request" @click="openDetail(row)">查看</el-button>
          </template>
        </el-table-column>
      </el-table>
      <EmptyState
        v-if="!loading && !requests.length && !error"
        title="暂无变更请求"
        description="当 AI 会话在沙箱内完成 validate 与冒烟测试后提交变更，这里会出现待审批的变更单。"
      />
    </section>

    <el-dialog v-model="detailVisible" title="变更请求详情" width="760px" :close-on-click-modal="!acting" @closed="resetDetail">
      <template v-if="detail">
        <el-descriptions :column="3" size="small" border>
          <el-descriptions-item label="变更单">
            <span class="mono">{{ detail.metadata.name }}</span>
          </el-descriptions-item>
          <el-descriptions-item label="阶段">{{ phaseLabel(detail.status?.phase) }}</el-descriptions-item>
          <el-descriptions-item label="审批进度">
            {{ (detail.status?.approvals || []).length }} / {{ detail.status?.requiredApprovers ?? 0 }}
          </el-descriptions-item>
          <el-descriptions-item label="资源组">{{ detail.spec.groupRef?.name || '—' }}</el-descriptions-item>
          <el-descriptions-item label="发起会话">{{ detail.spec.sessionRef?.name || '—' }}</el-descriptions-item>
          <el-descriptions-item label="提交人">{{ detail.status?.requester || '—' }}</el-descriptions-item>
          <el-descriptions-item label="落地人">{{ detail.status?.landedBy || '—' }}</el-descriptions-item>
          <el-descriptions-item label="沙箱">{{ detail.spec.changeSet?.namespace || '—' }}</el-descriptions-item>
          <el-descriptions-item label="创建时间">{{ formatDate(detail.metadata.creationTimestamp) }}</el-descriptions-item>
        </el-descriptions>

        <section class="detail-section">
          <h4>变更摘要</h4>
          <p>{{ detail.spec.summary || '—' }}</p>
        </section>

        <section class="detail-section">
          <h4>变更集</h4>
          <el-descriptions :column="2" size="small" border>
            <el-descriptions-item label="ConfigMap">
              <span class="mono">{{ detail.spec.changeSet?.configMapRef || '—' }}</span>
            </el-descriptions-item>
            <el-descriptions-item label="digest">
              <span class="mono">{{ detail.spec.changeSet?.digest || '—' }}</span>
            </el-descriptions-item>
            <el-descriptions-item label="沙箱 UID">
              <span class="mono">{{ detail.spec.changeSet?.sandboxUID || '—' }}</span>
            </el-descriptions-item>
            <el-descriptions-item label="证据一致性">
              <el-tag :type="digestConsistent ? 'success' : 'danger'" size="small" effect="plain">
                {{ digestConsistent ? 'digest 与证据一致' : 'digest 与证据不一致' }}
              </el-tag>
            </el-descriptions-item>
          </el-descriptions>
        </section>

        <section class="detail-section">
          <h4>证据（四项）</h4>
          <div class="evidence-grid">
            <div v-for="item in detailEvidence" :key="item.label" class="evidence-cell">
              <span class="text-secondary">{{ item.label }}</span>
              <el-tag :type="item.type" size="small" effect="plain">{{ item.text }}</el-tag>
            </div>
          </div>
          <div v-if="quotaEntries.length" class="quota-line">
            <span class="text-secondary">配额估算：</span>
            <el-tag v-for="entry in quotaEntries" :key="entry" size="small" effect="plain" type="info" class="quota-tag">{{
              entry
            }}</el-tag>
          </div>
          <p class="text-tertiary detail-note">审批人核对这四项与 digest 后再决定；证据与变更集不一致时不应通过。</p>
        </section>

        <section class="detail-section">
          <h4>审批账本</h4>
          <el-table :data="detail.status?.approvals || []" size="small" empty-text="暂无审批记录">
            <el-table-column prop="user" label="审批人" min-width="160" />
            <el-table-column label="审批时间" min-width="180">
              <template #default="{ row }">{{ formatDate(row.at, true) }}</template>
            </el-table-column>
          </el-table>
          <p class="text-tertiary detail-note">
            prod 环境需要 {{ detail.status?.requiredApprovers ?? 0 }} 位不同审批人；提交人本人审批不计入；同一人不能重复审批。
          </p>
        </section>

        <el-form v-if="canDecide" label-position="top">
          <el-form-item label="审批意见（驳回时填写）">
            <el-input v-model.trim="comment" type="textarea" :rows="2" maxlength="200" show-word-limit />
          </el-form-item>
        </el-form>

        <el-alert v-if="receipt" type="success" :closable="false" show-icon title="已受理，等待控制器推进">
          <template #default>
            回执：{{ receipt.requestId }} · 阶段 {{ receipt.phase }} · 下一步
            {{ receipt.nextAction === 'await' ? '等待控制器与 await 拉取结果' : '已完成' }}
          </template>
        </el-alert>
        <el-alert v-if="actionError" :title="actionError" type="error" :closable="false" show-icon class="detail-alert" />
      </template>

      <template #footer>
        <el-button :disabled="acting" @click="detailVisible = false">关闭</el-button>
        <el-button v-if="canCancel" type="warning" plain :disabled="acting" @click="act('cancel')">撤回</el-button>
        <el-button v-if="canDecide" type="danger" plain :disabled="acting" @click="act('reject')">驳回</el-button>
        <el-button v-if="canDecide" type="primary" :disabled="acting" data-test="approve-change-request" @click="act('approve')"
          >通过</el-button
        >
        <el-button v-if="canLand" type="primary" :disabled="acting" data-test="land-change-request" @click="act('land')"
          >记录落地</el-button
        >
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Refresh } from '@element-plus/icons-vue'
import { agentApi } from '@/api/agent'
import { formatDate } from '@/utils/format'
import PageHeader from '@/components/PageHeader.vue'
import EmptyState from '@/components/EmptyState.vue'
import StatusTag from '@/components/StatusTag.vue'
import type { AgentChangeRequest, AgentEvidenceResult, AgentReceipt } from '@/types/agent'

const requests = ref<AgentChangeRequest[]>([])
const loading = ref(false)
const error = ref('')
const detailVisible = ref(false)
const detail = ref<AgentChangeRequest | null>(null)
const acting = ref(false)
const receipt = ref<AgentReceipt | null>(null)
const actionError = ref('')
const comment = ref('')

const phaseLabels: Record<string, string> = {
  Pending: '待审批',
  Accepted: '已通过',
  Rejected: '已驳回',
  Applied: '已落地',
  Cancelled: '已撤回',
}
const evidenceLabels: Record<string, string> = { passed: '通过', failed: '失败', 'not-run': '未执行' }
const evidenceTypes: Record<string, 'success' | 'danger' | 'info'> = { passed: 'success', failed: 'danger', 'not-run': 'info' }

function phaseLabel(phase?: string): string {
  return phase ? phaseLabels[phase] || phase : '未知'
}
function evidenceResult(result?: AgentEvidenceResult): { label: string; type: 'success' | 'danger' | 'info' } {
  const value = result || 'not-run'
  return { label: evidenceLabels[value] || value, type: evidenceTypes[value] || 'info' }
}
function evidenceItems(request: AgentChangeRequest) {
  const evidence = request.spec.evidence
  return [
    { label: `干跑 ${evidenceResult(evidence?.dryRun).label}`, type: evidenceResult(evidence?.dryRun).type },
    { label: `策略 ${evidenceResult(evidence?.policy).label}`, type: evidenceResult(evidence?.policy).type },
    { label: `配额 ${evidence?.quota ? '已估算' : '未估算'}`, type: evidence?.quota ? ('success' as const) : ('info' as const) },
    { label: `冒烟 ${evidenceResult(evidence?.smokeTest).label}`, type: evidenceResult(evidence?.smokeTest).type },
  ]
}

const canDecide = computed(() => detail.value?.status?.phase === 'Pending' && !receipt.value)
const canLand = computed(() => detail.value?.status?.phase === 'Accepted' && !receipt.value)
const canCancel = computed(() => detail.value?.status?.phase === 'Pending' && !receipt.value)
const digestConsistent = computed(() => {
  const evidence = detail.value?.spec.evidence
  const changeSet = detail.value?.spec.changeSet
  return Boolean(evidence?.digest && changeSet?.digest && evidence.digest === changeSet.digest)
})
const detailEvidence = computed(() => {
  const evidence = detail.value?.spec.evidence
  const dryRun = evidenceResult(evidence?.dryRun)
  const policy = evidenceResult(evidence?.policy)
  const smoke = evidenceResult(evidence?.smokeTest)
  return [
    { label: '干跑（dry-run）', text: dryRun.label, type: dryRun.type },
    { label: '策略（policy）', text: policy.label, type: policy.type },
    {
      label: '配额（quota）',
      text: evidence?.quota ? '已估算' : '未估算',
      type: evidence?.quota ? ('success' as const) : ('info' as const),
    },
    { label: '冒烟（smoke）', text: smoke.label, type: smoke.type },
  ]
})
const quotaEntries = computed(() => {
  const quota = detail.value?.spec.evidence?.quota
  if (!quota) return []
  return [
    ...Object.entries(quota.delta || {}).map(([key, value]) => `+${key}=${value}`),
    ...Object.entries(quota.remaining || {}).map(([key, value]) => `剩余 ${key}=${value}`),
  ]
})

async function load() {
  loading.value = true
  error.value = ''
  try {
    requests.value = (await agentApi.listChangeRequests()).items
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '变更请求列表加载失败'
  } finally {
    loading.value = false
  }
}

async function openDetail(request: AgentChangeRequest) {
  detail.value = request
  detailVisible.value = true
  receipt.value = null
  actionError.value = ''
  comment.value = ''
  try {
    detail.value = await agentApi.getChangeRequest(request.metadata.namespace || '', request.metadata.name)
  } catch {
    // 列表数据仍可展示；详情读取失败不覆盖已有内容。
  }
}

async function act(action: 'approve' | 'reject' | 'land' | 'cancel') {
  const request = detail.value
  if (!request) return
  if (action === 'land') {
    try {
      await ElMessageBox.confirm('记录落地会把变更单标记为已落地，落地人取当前登录用户；平台不会向生产写入。确认继续吗？', '记录落地', {
        confirmButtonText: '确认落地',
        cancelButtonText: '取消',
      })
    } catch {
      return
    }
  }
  if (action === 'reject' && !comment.value) {
    actionError.value = '驳回时请填写审批意见'
    return
  }
  acting.value = true
  actionError.value = ''
  try {
    const namespace = request.metadata.namespace || ''
    const name = request.metadata.name
    const result =
      action === 'approve'
        ? await agentApi.approveChangeRequest(namespace, name)
        : action === 'reject'
          ? await agentApi.rejectChangeRequest(namespace, name, comment.value)
          : action === 'land'
            ? await agentApi.landChangeRequest(namespace, name)
            : await agentApi.cancelChangeRequest(namespace, name)
    receipt.value = result
    ElMessage.success('已受理，等待控制器推进')
    try {
      detail.value = await agentApi.getChangeRequest(namespace, name)
    } catch {
      // 回执已足够说明受理状态。
    }
    await load()
  } catch (cause) {
    actionError.value = cause instanceof Error ? cause.message : '操作失败，请稍后重试'
  } finally {
    acting.value = false
  }
}

function resetDetail() {
  detail.value = null
  receipt.value = null
  actionError.value = ''
  comment.value = ''
}

onMounted(load)
</script>

<style scoped>
.request-namespace {
  margin-top: 2px;
  font-size: 12px;
}
.evidence-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.detail-section {
  margin-top: 18px;
}
.detail-section h4 {
  margin-bottom: 8px;
  font-size: 14px;
}
.evidence-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}
.evidence-cell {
  display: flex;
  align-items: center;
  flex-direction: column;
  gap: 6px;
  padding: 10px 8px;
  background: var(--surface-subtle);
  border: 1px solid var(--border-light);
  border-radius: var(--radius-sm);
  font-size: 12px;
}
.quota-line {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 10px;
  font-size: 12px;
}
.quota-tag {
  font-family: 'SFMono-Regular', Consolas, 'Liberation Mono', monospace;
}
.detail-note {
  margin-top: 8px;
  font-size: 12px;
  line-height: 18px;
}
.detail-alert {
  margin-top: 12px;
}
@media (max-width: 768px) {
  .evidence-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
