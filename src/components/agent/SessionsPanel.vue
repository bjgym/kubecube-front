<template>
  <section class="sessions-panel">
    <el-alert type="info" :closable="false" show-icon title="令牌只在签发时展示一次">
      <template #default>
        会话令牌在签发时一次性展示，关闭后无法再次查看；会话列表只保留 jti
        前缀作为审计线索，如需更换请重新签发（轮换）令牌，旧令牌会立即失效。
      </template>
    </el-alert>

    <div class="toolbar sessions-toolbar">
      <div class="toolbar__group">
        <el-button type="primary" :icon="Plus" :disabled="!group.status?.groupUID" data-test="create-session" @click="createVisible = true"
          >新建会话</el-button
        >
        <el-button :icon="Refresh" :loading="loading" @click="load">刷新</el-button>
      </div>
      <span class="text-secondary">
        资源组 <span class="mono">{{ group.metadata.name }}</span> · 共 {{ sessions.length }} 个会话
      </span>
    </div>

    <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon>
      <template #default><el-button link type="primary" @click="load">重新加载</el-button></template>
    </el-alert>

    <el-table v-loading="loading" :data="sessions" size="small" row-key="metadata.name" empty-text="该资源组还没有会话">
      <el-table-column label="会话名称" min-width="200">
        <template #default="{ row }"
          ><span class="mono">{{ row.metadata.name }}</span></template
        >
      </el-table-column>
      <el-table-column label="模式" width="100">
        <template #default="{ row }">
          <el-tag size="small" :type="row.spec.mode === 'sandbox' ? 'warning' : 'info'" effect="plain">{{
            modeLabel(row.spec.mode)
          }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column label="阶段" width="130">
        <template #default="{ row }"><StatusTag :status="row.status?.phase" :label="phaseLabel(row.status?.phase)" /></template>
      </el-table-column>
      <el-table-column label="所有者" min-width="170">
        <template #default="{ row }">
          <div class="owner-cell">
            <strong>{{ row.spec.owner?.user || '—' }}</strong>
            <small v-if="row.spec.owner?.client">{{ row.spec.owner.client }}</small>
          </div>
        </template>
      </el-table-column>
      <el-table-column label="令牌" min-width="190">
        <template #default="{ row }">
          <template v-if="row.status?.tokenJTI">
            <el-tag size="small" type="success" effect="plain">已签发</el-tag>
            <span class="mono token-jti">{{ jtiPrefix(row.status.tokenJTI) }}</span>
          </template>
          <span v-else class="text-tertiary">未签发</span>
        </template>
      </el-table-column>
      <el-table-column label="到期时间" min-width="160">
        <template #default="{ row }">{{ formatDate(row.status?.expiresAt) }}</template>
      </el-table-column>
      <el-table-column label="操作" width="190" fixed="right">
        <template #default="{ row }">
          <el-button
            link
            type="primary"
            :disabled="row.status?.phase !== 'Ready'"
            :loading="issuingFor === row.metadata.name"
            :data-test="`issue-token-${row.metadata.name}`"
            @click="issueToken(row)"
            >{{ row.status?.tokenJTI ? '轮换 token' : '签发 token' }}</el-button
          >
          <el-button link type="danger" :disabled="row.status?.phase !== 'Ready'" @click="revoke(row)">吊销</el-button>
        </template>
      </el-table-column>
    </el-table>

    <CreateSessionDialog
      v-model="createVisible"
      :namespace="group.metadata.namespace || ''"
      :group-name="group.metadata.name"
      @created="load"
      @issued="onIssued"
    />
    <TokenRevealDialog v-model="tokenVisible" :token="tokenValue" :session-name="tokenSession" :jti="tokenJti" @closed="onTokenClosed" />
  </section>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Plus, Refresh } from '@element-plus/icons-vue'
import { agentApi } from '@/api/agent'
import { formatDate } from '@/utils/format'
import StatusTag from '@/components/StatusTag.vue'
import CreateSessionDialog from './CreateSessionDialog.vue'
import TokenRevealDialog from './TokenRevealDialog.vue'
import type { AgentSession, ResourceGroup } from '@/types/agent'

const props = defineProps<{ group: ResourceGroup }>()

const sessions = ref<AgentSession[]>([])
const loading = ref(false)
const error = ref('')
const issuingFor = ref('')
const createVisible = ref(false)
const tokenVisible = ref(false)
const tokenValue = ref('')
const tokenSession = ref('')
const tokenJti = ref('')

const modeLabels: Record<string, string> = { readonly: '只读', sandbox: '沙箱' }
const phaseLabels: Record<string, string> = {
  Pending: '等待就绪',
  Ready: '已就绪',
  Expired: '已过期',
  Revoked: '已吊销',
}

function modeLabel(mode?: string): string {
  return mode ? modeLabels[mode] || mode : '只读'
}
function phaseLabel(phase?: string): string {
  return phase ? phaseLabels[phase] || phase : '未知'
}
function jtiPrefix(jti: string): string {
  return `${jti.slice(0, 8)}…`
}

async function load() {
  if (!props.group.metadata.namespace) return
  loading.value = true
  error.value = ''
  try {
    const result = await agentApi.listSessions(props.group.metadata.namespace, props.group.metadata.name)
    sessions.value = result.items
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '会话列表加载失败'
  } finally {
    loading.value = false
  }
}

function showToken(session: AgentSession, token: string) {
  tokenValue.value = token
  tokenSession.value = session.metadata.name
  tokenJti.value = session.status?.tokenJTI || ''
  tokenVisible.value = true
}

function onIssued(payload: { session: AgentSession; token: string }) {
  showToken(payload.session, payload.token)
  void load()
}

async function issueToken(session: AgentSession) {
  issuingFor.value = session.metadata.name
  try {
    const result = await agentApi.issueSessionToken(props.group.metadata.namespace || '', session.metadata.name)
    if (!result.token) throw new Error('平台未返回令牌，请重试')
    showToken(result.session, result.token)
    await load()
  } catch {
    // 请求层已提示失败原因；可能是会话尚未 Ready。
  } finally {
    issuingFor.value = ''
  }
}

async function revoke(session: AgentSession) {
  try {
    await ElMessageBox.confirm(`吊销后令牌立即失效且不能恢复，会话 ${session.metadata.name} 的记录会保留。确认吊销吗？`, '吊销会话', {
      confirmButtonText: '确认吊销',
      cancelButtonText: '取消',
      type: 'warning',
      confirmButtonClass: 'el-button--danger',
    })
  } catch {
    return
  }
  try {
    await agentApi.revokeSession(props.group.metadata.namespace || '', session.metadata.name)
    ElMessage.success('会话已吊销')
    await load()
  } catch {
    // 请求层已提示失败原因。
  }
}

function onTokenClosed() {
  tokenValue.value = ''
  tokenSession.value = ''
  tokenJti.value = ''
}

watch(() => props.group.metadata.uid, load, { immediate: true })
watch(() => props.group.metadata.namespace, load)
</script>

<style scoped>
.sessions-panel {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.sessions-toolbar {
  margin-top: 2px;
}
.owner-cell {
  display: flex;
  flex-direction: column;
}
.owner-cell small {
  color: var(--text-tertiary);
  font-size: 11px;
}
.token-jti {
  margin-left: 8px;
  color: var(--text-secondary);
  font-size: 12px;
}
</style>
