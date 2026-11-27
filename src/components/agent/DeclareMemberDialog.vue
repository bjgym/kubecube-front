<template>
  <el-dialog v-model="visible" title="声明成员" width="500px" :close-on-click-modal="!submitting" @closed="reset">
    <el-alert type="info" :closable="false" show-icon class="declare-alert">
      <template #default>声明只会给已存在的对象打上资源组标签，不会创建对象；一个对象最多属于一个资源组。</template>
    </el-alert>
    <el-form ref="formRef" :model="form" :rules="rules" label-position="top">
      <el-form-item label="API 版本" prop="apiVersion">
        <el-select v-model="form.apiVersion" allow-create filterable default-first-option class="full-width">
          <el-option label="apps/v1" value="apps/v1" />
          <el-option label="v1" value="v1" />
          <el-option label="batch/v1" value="batch/v1" />
          <el-option label="networking.k8s.io/v1" value="networking.k8s.io/v1" />
        </el-select>
      </el-form-item>
      <el-form-item label="资源类型" prop="kind">
        <el-select v-model="form.kind" allow-create filterable default-first-option class="full-width">
          <el-option label="Deployment" value="Deployment" />
          <el-option label="StatefulSet" value="StatefulSet" />
          <el-option label="ConfigMap" value="ConfigMap" />
          <el-option label="Service" value="Service" />
        </el-select>
      </el-form-item>
      <el-form-item label="对象名称" prop="name">
        <el-input v-model.trim="form.name" maxlength="253" placeholder="已存在于资源组命名空间的对象" data-test="declare-member-name" />
      </el-form-item>
    </el-form>
    <template #footer>
      <el-button :disabled="submitting" @click="visible = false">取消</el-button>
      <el-button type="primary" :loading="submitting" data-test="declare-member-submit" @click="submit">声明成员</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { reactive, ref, watch } from 'vue'
import { ElMessage, type FormInstance, type FormRules } from 'element-plus'
import { agentApi } from '@/api/agent'

const props = defineProps<{ modelValue: boolean; namespace: string; groupName: string }>()
const emit = defineEmits<{ 'update:modelValue': [value: boolean]; declared: [] }>()

const visible = ref(props.modelValue)
watch(
  () => props.modelValue,
  (value) => (visible.value = value),
)
watch(visible, (value) => emit('update:modelValue', value))

const formRef = ref<FormInstance>()
const form = reactive({ apiVersion: 'apps/v1', kind: 'Deployment', name: '' })
const rules: FormRules = {
  apiVersion: [{ required: true, message: '请选择 API 版本', trigger: 'change' }],
  kind: [{ required: true, message: '请选择资源类型', trigger: 'change' }],
  name: [{ required: true, message: '请输入对象名称', trigger: 'blur' }],
}
const submitting = ref(false)

async function submit() {
  const valid = await formRef.value?.validate().catch(() => false)
  if (!valid) return
  submitting.value = true
  try {
    await agentApi.declareMember(props.namespace, props.groupName, {
      apiVersion: form.apiVersion,
      kind: form.kind,
      name: form.name,
    })
    ElMessage.success(`已声明成员 ${form.kind}/${form.name}`)
    emit('declared')
    visible.value = false
  } catch {
    // 请求层已提示失败原因，保留表单便于修正。
  } finally {
    submitting.value = false
  }
}

function reset() {
  form.name = ''
  form.apiVersion = 'apps/v1'
  form.kind = 'Deployment'
  formRef.value?.clearValidate()
}
</script>

<style scoped>
.full-width {
  width: 100%;
}
.declare-alert {
  margin-bottom: 16px;
}
</style>
