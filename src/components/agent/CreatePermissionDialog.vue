<template>
  <el-dialog v-model="visible" title="新建授权" width="640px" :close-on-click-modal="!submitting" @closed="reset">
    <el-form ref="formRef" :model="form" :rules="rules" label-position="top">
      <div class="form-grid">
        <el-form-item label="授权名称" prop="name">
          <el-input v-model.trim="form.name" maxlength="63" placeholder="小写字母、数字或中划线" data-test="permission-name" />
        </el-form-item>
        <el-form-item label="所属资源组" prop="groupName">
          <el-select v-model="form.groupName" class="full-width" placeholder="选择资源组" data-test="permission-group">
            <el-option
              v-for="group in groups"
              :key="`${group.metadata.namespace}/${group.metadata.name}`"
              :label="groupLabel(group)"
              :value="group.metadata.name"
            />
          </el-select>
        </el-form-item>
      </div>
      <el-form-item label="覆盖命名空间" prop="namespaces">
        <el-input
          v-model.trim="form.namespaces"
          placeholder="多个命名空间用逗号分隔，例如 online-shop, shop-staging"
          data-test="permission-namespaces"
        />
      </el-form-item>
      <el-form-item label="资源类型" prop="kinds">
        <el-input v-model.trim="form.kinds" placeholder="逗号分隔，例如 apps/v1/Deployment, v1/ConfigMap" data-test="permission-kinds" />
      </el-form-item>
      <el-form-item label="标签选择">
        <el-input v-model.trim="form.labels" placeholder="逗号分隔的 key=value，例如 app=shop-web" />
      </el-form-item>
      <el-form-item label="探测工具">
        <el-select v-model="form.tools" multiple class="full-width" placeholder="选择允许的资源读取工具">
          <el-option v-for="tool in agentReadTools" :key="tool" :label="tool" :value="tool" />
        </el-select>
      </el-form-item>
      <div class="form-grid">
        <el-form-item label="效果">
          <el-radio-group v-model="form.effect">
            <el-radio value="Allow">Allow（允许）</el-radio>
            <el-radio value="Deny">Deny（拒绝）</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="有效期">
          <el-select v-model="form.ttl" class="full-width" data-test="permission-ttl">
            <el-option label="永久" value="" />
            <el-option label="1 小时" value="1h" />
            <el-option label="24 小时" value="24h" />
            <el-option label="72 小时" value="72h" />
          </el-select>
        </el-form-item>
      </div>
    </el-form>
    <el-alert type="info" :closable="false" show-icon title="手工创建的是长期授权（source=Manual）">
      <template #default>工具只能从 R 类读取工具中选择；会话控制与沙箱写由会话模式决定，不通过授权授予。</template>
    </el-alert>
    <template #footer>
      <el-button :disabled="submitting" @click="visible = false">取消</el-button>
      <el-button type="primary" :loading="submitting" data-test="create-permission-submit" @click="submit">创建授权</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { ElMessage, type FormInstance, type FormRules } from 'element-plus'
import { agentApi } from '@/api/agent'
import { agentReadTools, type AgentTool, type ResourceGroup } from '@/types/agent'

const props = defineProps<{ modelValue: boolean; groups: ResourceGroup[] }>()
const emit = defineEmits<{ 'update:modelValue': [value: boolean]; created: [] }>()

const visible = ref(props.modelValue)
watch(
  () => props.modelValue,
  (value) => (visible.value = value),
)
watch(visible, (value) => emit('update:modelValue', value))

const formRef = ref<FormInstance>()
const form = reactive({
  name: '',
  groupName: '',
  namespaces: '',
  kinds: 'apps/v1/Deployment',
  labels: 'app=shop-web',
  tools: ['get_resource'] as AgentTool[],
  effect: 'Allow' as 'Allow' | 'Deny',
  ttl: '72h',
})
const rules: FormRules = {
  name: [
    { required: true, message: '请输入授权名称', trigger: 'blur' },
    { pattern: /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/, message: '请使用小写字母、数字或中划线', trigger: 'blur' },
  ],
  groupName: [{ required: true, message: '请选择资源组', trigger: 'change' }],
  namespaces: [{ required: true, message: '请填写至少一个命名空间', trigger: 'blur' }],
  kinds: [{ required: true, message: '请填写至少一种资源类型', trigger: 'blur' }],
}
const submitting = ref(false)
const selectedGroup = computed(() => props.groups.find((group) => group.metadata.name === form.groupName))

watch(selectedGroup, (group) => {
  if (!group) return
  if (!form.namespaces) form.namespaces = group.metadata.namespace || ''
  if (!form.name) form.name = `perm-${group.metadata.name}-${Date.now().toString(36).slice(-4)}`
})

function groupLabel(group: ResourceGroup): string {
  const display = group.spec.displayName || group.metadata.name
  return `${display}（${group.metadata.namespace}/${group.metadata.name} · ${group.spec.cluster}）`
}

function splitList(value: string): string[] {
  return value
    .split(/[,，\s]+/)
    .map((item) => item.trim())
    .filter(Boolean)
}

function parseLabels(value: string): Record<string, string> {
  const labels: Record<string, string> = {}
  splitList(value).forEach((entry) => {
    const index = entry.indexOf('=')
    if (index <= 0) return
    labels[entry.slice(0, index).trim()] = entry.slice(index + 1).trim()
  })
  return labels
}

async function submit() {
  const valid = await formRef.value?.validate().catch(() => false)
  if (!valid) return
  const group = selectedGroup.value
  if (!group) return
  submitting.value = true
  try {
    await agentApi.createAgentPermission({
      name: form.name,
      namespace: group.metadata.namespace || '',
      cluster: group.spec.cluster,
      group: {
        name: group.metadata.name,
        uid: group.status?.groupUID || group.metadata.uid || '',
        cluster: group.spec.cluster,
        namespace: group.metadata.namespace || '',
      },
      namespaces: splitList(form.namespaces),
      kinds: splitList(form.kinds),
      matchLabels: parseLabels(form.labels),
      tools: form.tools,
      effect: form.effect,
      ...(form.ttl ? { ttl: form.ttl } : {}),
    })
    ElMessage.success('授权已创建')
    emit('created')
    visible.value = false
  } catch {
    // 请求层已提示失败原因。
  } finally {
    submitting.value = false
  }
}

function reset() {
  Object.assign(form, {
    name: '',
    groupName: '',
    namespaces: '',
    kinds: 'apps/v1/Deployment',
    labels: 'app=shop-web',
    tools: ['get_resource'],
    effect: 'Allow',
    ttl: '72h',
  })
  formRef.value?.clearValidate()
}
</script>

<style scoped>
.full-width {
  width: 100%;
}
.form-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 16px;
}
@media (max-width: 768px) {
  .form-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
