<template>
  <el-dialog
    v-model="visible"
    title="新建会话"
    width="520px"
    :close-on-click-modal="!busy"
    :close-on-press-escape="!busy"
    :show-close="!busy"
    @closed="reset"
  >
    <el-form ref="formRef" :model="form" :rules="rules" label-position="top" :disabled="busy">
      <el-form-item label="所属资源组">
        <el-input :model-value="groupName" disabled />
      </el-form-item>
      <el-form-item label="会话名称" prop="name">
        <el-input v-model.trim="form.name" maxlength="63" placeholder="小写字母、数字或中划线" data-test="session-name" />
      </el-form-item>
      <el-form-item label="会话模式" prop="mode">
        <el-radio-group v-model="form.mode" data-test="session-mode">
          <el-radio value="readonly">只读（readonly）</el-radio>
          <el-radio value="sandbox">沙箱（sandbox）</el-radio>
        </el-radio-group>
      </el-form-item>
      <el-form-item v-if="form.mode === 'sandbox'" label="沙箱有效期">
        <el-select v-model="form.ttl" class="full-width">
          <el-option label="30 分钟" value="30m" />
          <el-option label="1 小时" value="1h" />
          <el-option label="2 小时" value="2h" />
        </el-select>
      </el-form-item>
      <el-form-item label="MCP 客户端">
        <el-input v-model.trim="form.client" maxlength="63" placeholder="例如 Claude Desktop" />
      </el-form-item>
    </el-form>

    <el-steps :active="step" finish-status="success" align-center class="create-steps">
      <el-step title="创建会话" :description="step > 0 ? '已创建，等待控制器' : '提交创建请求'" />
      <el-step title="等待 Ready" :description="step > 1 ? '已就绪' : '轮询会话状态'" />
      <el-step title="签发 token" :description="step > 2 ? '已签发' : '就绪后签发'" />
    </el-steps>

    <el-alert v-if="waiting" type="info" :closable="false" show-icon class="create-alert">
      <template #default>
        会话已创建（Pending），正在等待控制器推进到 Ready（等待 {{ waitedSeconds }} 秒）。就绪后会自动签发一次性 token。
      </template>
    </el-alert>
    <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon class="create-alert">
      <template #default>会话已创建但尚未就绪，可稍后在会话列表中重新签发 token。</template>
    </el-alert>

    <template #footer>
      <el-button :disabled="busy" @click="visible = false">{{ busy ? '请稍候' : '取消' }}</el-button>
      <el-button type="primary" :loading="busy && !waiting" :disabled="waiting" data-test="create-session-submit" @click="submit">
        {{ waiting ? '等待会话就绪…' : '创建并等待令牌' }}
      </el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { onBeforeUnmount, reactive, ref, watch } from 'vue'
import { ElMessage, type FormInstance, type FormRules } from 'element-plus'
import { agentApi } from '@/api/agent'
import type { AgentSession, AgentSessionMode } from '@/types/agent'

const props = defineProps<{ modelValue: boolean; namespace: string; groupName: string }>()
const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  issued: [payload: { session: AgentSession; token: string }]
  created: [session: AgentSession]
}>()

const visible = ref(props.modelValue)
watch(
  () => props.modelValue,
  (value) => {
    visible.value = value
    if (value && !form.name) form.name = nextSessionName()
  },
)
watch(visible, (value) => emit('update:modelValue', value))

const formRef = ref<FormInstance>()
const form = reactive({
  name: '',
  mode: 'readonly' as AgentSessionMode,
  client: 'Claude Desktop',
  ttl: '1h',
})
const rules: FormRules = {
  name: [
    { required: true, message: '请输入会话名称', trigger: 'blur' },
    { pattern: /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/, message: '请使用小写字母、数字或中划线', trigger: 'blur' },
  ],
}

const step = ref(0)
const busy = ref(false)
const waiting = ref(false)
const waitedSeconds = ref(0)
const error = ref('')
let cancelled = false

function nextSessionName(): string {
  return `sess-${Date.now().toString(36)}`
}

function sleep(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}

async function submit() {
  const valid = await formRef.value?.validate().catch(() => false)
  if (!valid) return
  cancelled = false
  busy.value = true
  error.value = ''
  step.value = 1
  try {
    const name = form.name
    const session = await agentApi.createSession(props.namespace, props.groupName, {
      name,
      mode: form.mode,
      client: form.client || undefined,
      ...(form.mode === 'sandbox' ? { ttl: form.ttl } : {}),
    })
    emit('created', session)
    ElMessage.success('会话已创建，正在等待控制器推进到 Ready')
    const ready = await waitUntilReady(name)
    if (!ready) return
    step.value = 2
    const issued = await agentApi.issueSessionToken(props.namespace, name)
    step.value = 3
    ElMessage.success('会话已就绪，令牌已签发')
    emit('issued', issued)
    visible.value = false
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '创建会话失败，请稍后重试'
  } finally {
    waiting.value = false
    busy.value = false
  }
}

async function waitUntilReady(name: string): Promise<AgentSession | null> {
  waiting.value = true
  waitedSeconds.value = 0
  const deadline = Date.now() + 60_000
  while (Date.now() < deadline) {
    await sleep(800)
    if (cancelled) return null
    waitedSeconds.value += 1
    const session = await agentApi.getSession(props.namespace, name)
    const phase = session.status?.phase
    if (phase === 'Ready') return session
    if (phase === 'Expired' || phase === 'Revoked') throw new Error(`会话已进入 ${phase}，不能签发 token，请重新创建会话`)
  }
  throw new Error('等待会话就绪超时')
}

function reset() {
  cancelled = true
  waiting.value = false
  busy.value = false
  step.value = 0
  waitedSeconds.value = 0
  error.value = ''
  form.name = ''
  form.mode = 'readonly'
  form.client = 'Claude Desktop'
  form.ttl = '1h'
  formRef.value?.clearValidate()
}

onBeforeUnmount(() => {
  cancelled = true
})
</script>

<style scoped>
.full-width {
  width: 100%;
}
.create-steps {
  margin: 6px 0 16px;
}
.create-alert {
  margin-top: 10px;
}
</style>
