<template>
  <el-dialog
    :model-value="modelValue"
    title="会话令牌（仅展示一次）"
    width="560px"
    :close-on-click-modal="false"
    :close-on-press-escape="false"
    @update:model-value="onVisibleChange"
    @closed="handleClosed"
  >
    <el-alert type="warning" :closable="false" show-icon title="关闭后无法再次查看">
      <template #default>
        AI
        会话令牌只在签发时展示一次，平台不保存原文，本对话框关闭后无法再次取回。如需继续使用，请在会话列表中重新签发（轮换）令牌，旧令牌会立即失效。
      </template>
    </el-alert>

    <div class="token-block">
      <div class="token-block__header">
        <span>令牌</span>
        <el-button text type="primary" :icon="CopyDocument" @click="copyToken">复制令牌</el-button>
      </div>
      <code class="token-block__value" data-test="agent-session-token">{{ token }}</code>
    </div>

    <el-descriptions :column="2" size="small" border class="token-meta">
      <el-descriptions-item label="会话">{{ sessionName || '—' }}</el-descriptions-item>
      <el-descriptions-item label="令牌 jti">{{ jti ? `${jti}…` : '—' }}</el-descriptions-item>
    </el-descriptions>

    <p class="token-hint text-tertiary">会话列表只会保留 jti 前缀作为审计线索；令牌原文不会再次出现在任何页面。</p>

    <template #footer>
      <el-button type="primary" @click="close">{{ savedLabel }}</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { ElMessage } from 'element-plus'
import { CopyDocument } from '@element-plus/icons-vue'

const props = defineProps<{ modelValue: boolean; token: string; sessionName?: string; jti?: string }>()
const emit = defineEmits<{ 'update:modelValue': [value: boolean]; closed: [] }>()

const savedLabel = computed(() => '我已保存，关闭')

function close() {
  emit('update:modelValue', false)
}

function onVisibleChange(value: boolean) {
  emit('update:modelValue', value)
}

function handleClosed() {
  emit('closed')
}

async function copyToken() {
  try {
    await navigator.clipboard.writeText(props.token)
    ElMessage.success('令牌已复制到剪贴板')
  } catch {
    ElMessage.warning('复制失败，请手动选中令牌文本后复制')
  }
}
</script>

<style scoped>
.token-block {
  margin-top: 18px;
  padding: 14px 16px;
  background: var(--surface-subtle);
  border: 1px solid var(--border-light);
  border-radius: var(--radius-md);
}
.token-block__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: var(--text-secondary);
  font-size: 12px;
}
.token-block__value {
  display: block;
  margin-top: 8px;
  overflow-wrap: anywhere;
  color: var(--text-primary);
  font-size: 13px;
  line-height: 20px;
}
.token-meta {
  margin-top: 16px;
}
.token-hint {
  margin-top: 12px;
  font-size: 12px;
}
</style>
