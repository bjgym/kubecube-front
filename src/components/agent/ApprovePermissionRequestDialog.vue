<template>
  <el-dialog v-model="visible" title="审批权限申请" width="640px" :close-on-click-modal="!submitting" @closed="reset">
    <template v-if="request">
      <el-descriptions :column="2" size="small" border>
        <el-descriptions-item label="申请名称">
          <span class="mono">{{ request.metadata.name }}</span>
        </el-descriptions-item>
        <el-descriptions-item label="阶段">{{ phaseLabel(request.status?.phase) }}</el-descriptions-item>
        <el-descriptions-item label="发起会话">{{ request.spec.sessionRef?.name || '—' }}</el-descriptions-item>
        <el-descriptions-item label="提交人">{{ request.status?.requester || '—' }}</el-descriptions-item>
        <el-descriptions-item label="审批进度">
          {{ (request.status?.approvals || []).length }} / {{ request.status?.requiredApprovers ?? 1 }}
        </el-descriptions-item>
        <el-descriptions-item label="创建时间">{{ formatDate(request.metadata.creationTimestamp) }}</el-descriptions-item>
      </el-descriptions>

      <section class="request-section">
        <h4>申请原因</h4>
        <p class="request-reason">{{ request.spec.reason || '—' }}</p>
      </section>

      <section class="request-section">
        <h4>申请范围</h4>
        <div class="scope-tags">
          <el-tag v-for="namespace in request.spec.namespaces || []" :key="namespace" size="small" effect="plain">
            命名空间：{{ namespace }}
          </el-tag>
          <el-tag v-for="kind in request.spec.target?.kinds || []" :key="kind" size="small" effect="plain" type="info">
            {{ kind }}
          </el-tag>
          <el-tag v-for="(value, key) in request.spec.target?.matchLabels || {}" :key="key" size="small" effect="plain" type="success">
            {{ key }}={{ value }}
          </el-tag>
          <span v-if="!hasScope" class="text-tertiary">申请未限定范围，按组内全部成员评估。</span>
        </div>
        <el-alert v-if="request.status?.phase !== 'Pending'" type="info" :closable="false" show-icon class="request-alert">
          <template #default>该申请已不处于待审批状态；审批账本仅供查看，不能再次审批。</template>
        </el-alert>
        <ResolvePreview v-else :resolved="resolvedPreview" class="request-preview" />
      </section>

      <section class="request-section">
        <h4>审批账本</h4>
        <el-table :data="approvals" size="small" empty-text="暂无审批记录">
          <el-table-column prop="user" label="审批人" min-width="160" />
          <el-table-column label="审批时间" min-width="180">
            <template #default="{ row }">{{ formatDate(row.at, true) }}</template>
          </el-table-column>
        </el-table>
        <p class="request-note text-tertiary">
          提交人本人不能审批；同一人不能重复审批；prod 环境需要
          {{ request.status?.requiredApprovers ?? 1 }} 位不同审批人，达到人数后由控制器推进阶段。
        </p>
      </section>

      <el-form v-if="canDecide" label-position="top">
        <el-form-item label="审批意见（驳回时必填）">
          <el-input v-model.trim="comment" type="textarea" :rows="2" maxlength="200" show-word-limit placeholder="说明通过或驳回的原因" />
        </el-form-item>
      </el-form>

      <el-alert v-if="receipt" type="success" :closable="false" show-icon :title="`已受理，等待控制器推进`">
        <template #default>
          回执：{{ receipt.requestId }} · 阶段 {{ receipt.phase }} · 下一步
          {{ receipt.nextAction === 'await' ? '等待控制器与 await 拉取结果' : '已完成' }}
        </template>
      </el-alert>
      <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon class="request-alert" />
    </template>

    <template #footer>
      <el-button :disabled="submitting" @click="visible = false">关闭</el-button>
      <el-button
        v-if="canDecide"
        type="danger"
        plain
        :loading="submitting && decision === 'reject'"
        :disabled="submitting"
        data-test="reject-permission-request"
        @click="decide('reject')"
        >驳回</el-button
      >
      <el-button
        v-if="canDecide"
        type="primary"
        :loading="submitting && decision === 'approve'"
        :disabled="submitting"
        data-test="approve-permission-request"
        @click="decide('approve')"
        >通过</el-button
      >
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { agentApi } from '@/api/agent'
import { formatDate } from '@/utils/format'
import ResolvePreview from './ResolvePreview.vue'
import type { AgentPermissionRequest, AgentPermissionResolved, AgentReceipt } from '@/types/agent'

const props = defineProps<{ modelValue: boolean; request: AgentPermissionRequest | null }>()
const emit = defineEmits<{ 'update:modelValue': [value: boolean]; done: [receipt: AgentReceipt] }>()

const visible = ref(props.modelValue)
watch(
  () => props.modelValue,
  (value) => (visible.value = value),
)
watch(visible, (value) => emit('update:modelValue', value))

const comment = ref('')
const submitting = ref(false)
const decision = ref<'approve' | 'reject' | ''>('')
const receipt = ref<AgentReceipt | null>(null)
const error = ref('')

const phaseLabels: Record<string, string> = {
  Pending: '待审批',
  Approved: '已通过',
  Rejected: '已驳回',
  Expired: '已过期',
  Cancelled: '已撤回',
}
function phaseLabel(phase?: string): string {
  return phase ? phaseLabels[phase] || phase : '未知'
}

const approvals = computed(() => props.request?.status?.approvals || [])
const resolvedPreview = computed<AgentPermissionResolved | undefined>(() => props.request?.resolved)
const hasScope = computed(() => {
  const request = props.request
  if (!request) return false
  return Boolean(request.spec.namespaces?.length || request.spec.target?.kinds?.length || request.spec.target?.matchLabels)
})
const canDecide = computed(() => props.request?.status?.phase === 'Pending' && !receipt.value)

watch(
  () => props.request,
  () => {
    receipt.value = null
    error.value = ''
    comment.value = ''
  },
  { immediate: true },
)

async function decide(action: 'approve' | 'reject') {
  const request = props.request
  if (!request) return
  if (action === 'reject' && !comment.value) {
    error.value = '驳回时请填写审批意见'
    return
  }
  submitting.value = true
  decision.value = action
  error.value = ''
  try {
    const namespace = request.metadata.namespace || ''
    const result =
      action === 'approve'
        ? await agentApi.approvePermissionRequest(namespace, request.metadata.name)
        : await agentApi.rejectPermissionRequest(namespace, request.metadata.name, comment.value)
    receipt.value = result
    ElMessage.success('已受理，等待控制器推进')
    emit('done', result)
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '审批失败，请稍后重试'
  } finally {
    submitting.value = false
    decision.value = ''
  }
}

function reset() {
  comment.value = ''
  receipt.value = null
  error.value = ''
}
</script>

<style scoped>
.request-section {
  margin-top: 18px;
}
.request-section h4 {
  margin-bottom: 8px;
  font-size: 14px;
}
.request-reason {
  color: var(--text-regular);
  line-height: 22px;
}
.scope-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.request-preview {
  margin-top: 12px;
}
.request-alert {
  margin-top: 12px;
}
.request-note {
  margin-top: 10px;
  font-size: 12px;
  line-height: 18px;
}
</style>
