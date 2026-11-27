<template>
  <div class="page page-stack">
    <PageHeader
      title="资源组"
      description="把同一空间内的资源声明为一个资源组，AI 会话只在资源组的授权范围内读取或沙箱验证。"
      :breadcrumbs="['应用中心']"
    >
      <template #actions>
        <el-button :icon="Refresh" :loading="loading" @click="load">刷新</el-button>
        <el-button type="primary" :icon="Plus" data-test="create-resource-group" @click="openCreate">新建资源组</el-button>
      </template>
    </PageHeader>

    <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon>
      <template #default><el-button link type="primary" @click="load">重新加载</el-button></template>
    </el-alert>

    <section class="surface surface-padded">
      <el-table v-loading="loading" :data="groups" row-key="metadata.uid" empty-text="暂无资源组">
        <el-table-column label="资源组" min-width="200">
          <template #default="{ row }">
            <el-button link type="primary" class="group-link" @click="openDetail(row)">{{ row.metadata.name }}</el-button>
            <div class="text-tertiary group-description">{{ row.spec.displayName || row.spec.description || '—' }}</div>
          </template>
        </el-table-column>
        <el-table-column label="集群 / 命名空间" min-width="220">
          <template #default="{ row }">
            <span class="mono">{{ row.spec.cluster }}</span>
            <span class="text-tertiary"> / {{ row.metadata.namespace }}</span>
          </template>
        </el-table-column>
        <el-table-column label="阶段" width="120">
          <template #default="{ row }"><StatusTag :status="row.status?.phase" :label="groupPhaseLabel(row.status?.phase)" /></template>
        </el-table-column>
        <el-table-column label="环境" width="100">
          <template #default="{ row }">{{ environmentLabel(row.status?.environment) }}</template>
        </el-table-column>
        <el-table-column label="成员" min-width="180">
          <template #default="{ row }">
            <span>声明 {{ row.status?.members?.declared ?? 0 }}</span>
            <span class="text-tertiary"> · 派生 {{ row.status?.members?.derived ?? 0 }}</span>
            <el-tag v-if="row.status?.members?.unlabelledWarnings" type="warning" size="small" effect="plain" class="member-warning">
              {{ row.status.members.unlabelledWarnings }} 个标签丢失
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="创建时间" width="160">
          <template #default="{ row }">{{ formatDate(row.metadata.creationTimestamp) }}</template>
        </el-table-column>
        <el-table-column label="操作" width="120" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="openDetail(row)">查看详情</el-button>
          </template>
        </el-table-column>
      </el-table>
      <EmptyState
        v-if="!loading && !groups.length && !error"
        title="暂无资源组"
        description="先创建一个资源组，再把空间内已存在的对象声明为成员；一个对象最多属于一个资源组。"
        action-text="新建资源组"
        @action="openCreate"
      />
    </section>

    <el-dialog v-model="createVisible" title="新建资源组" width="560px" :close-on-click-modal="!creating" @closed="resetCreate">
      <el-form ref="createFormRef" :model="createModel" :rules="createRules" label-position="top">
        <div class="form-grid">
          <el-form-item label="命名空间" prop="namespace">
            <el-input v-model.trim="createModel.namespace" maxlength="63" placeholder="资源组所在命名空间" />
          </el-form-item>
          <el-form-item label="集群" prop="cluster">
            <el-select v-model="createModel.cluster" class="full-width" filterable allow-create default-first-option placeholder="选择集群">
              <el-option
                v-for="cluster in clusters"
                :key="cluster.clusterName"
                :label="clusterName(cluster)"
                :value="cluster.clusterName"
              />
            </el-select>
          </el-form-item>
        </div>
        <el-form-item label="资源组名称" prop="name">
          <el-input v-model.trim="createModel.name" maxlength="63" placeholder="小写字母、数字或中划线" data-test="resource-group-name" />
        </el-form-item>
        <el-form-item label="显示名称">
          <el-input v-model.trim="createModel.displayName" maxlength="100" placeholder="便于识别的中文名称" />
        </el-form-item>
        <el-form-item label="描述">
          <el-input v-model.trim="createModel.description" type="textarea" :rows="2" maxlength="200" show-word-limit />
        </el-form-item>
        <el-form-item label="默认会话模式">
          <el-radio-group v-model="createModel.defaultMode">
            <el-radio value="readonly">只读</el-radio>
            <el-radio value="sandbox">沙箱</el-radio>
          </el-radio-group>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button :disabled="creating" @click="createVisible = false">取消</el-button>
        <el-button type="primary" :loading="creating" data-test="create-resource-group-submit" @click="create">创建资源组</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage, type FormInstance, type FormRules } from 'element-plus'
import { Plus, Refresh } from '@element-plus/icons-vue'
import { agentApi } from '@/api/agent'
import { clusterApi } from '@/api/cluster'
import { formatDate } from '@/utils/format'
import PageHeader from '@/components/PageHeader.vue'
import EmptyState from '@/components/EmptyState.vue'
import StatusTag from '@/components/StatusTag.vue'
import type { ResourceGroup } from '@/types/agent'
import type { ClusterInfo } from '@/types/api'

const router = useRouter()
const groups = ref<ResourceGroup[]>([])
const clusters = ref<ClusterInfo[]>([])
const loading = ref(false)
const error = ref('')
const createVisible = ref(false)
const creating = ref(false)
const createFormRef = ref<FormInstance>()

const createModel = reactive({
  namespace: 'online-shop',
  cluster: '',
  name: '',
  displayName: '',
  description: '',
  defaultMode: 'readonly' as 'readonly' | 'sandbox',
})
const createRules: FormRules = {
  namespace: [{ required: true, message: '请输入命名空间', trigger: 'blur' }],
  cluster: [{ required: true, message: '请选择集群', trigger: 'change' }],
  name: [
    { required: true, message: '请输入资源组名称', trigger: 'blur' },
    { pattern: /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/, message: '请使用小写字母、数字或中划线', trigger: 'blur' },
  ],
}

const groupPhaseLabels: Record<string, string> = { Pending: '等待就绪', Ready: '已就绪', Degraded: '降级' }
const environmentLabels: Record<string, string> = { prod: '生产', staging: '预发', dev: '开发' }

function groupPhaseLabel(phase?: string): string {
  return phase ? groupPhaseLabels[phase] || phase : '未知'
}
function environmentLabel(environment?: string): string {
  return environment ? environmentLabels[environment] || environment : '—'
}
function clusterName(cluster: ClusterInfo): string {
  return cluster.clusterDisplayName || String(cluster.clusterName)
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const result = await agentApi.listResourceGroups()
    groups.value = result.items
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '资源组列表加载失败'
  } finally {
    loading.value = false
  }
}

async function loadClusters() {
  try {
    const result = await clusterApi.list({ pageNum: 1, pageSize: 100 })
    clusters.value = result.items || []
    if (!createModel.cluster && clusters.value.length) createModel.cluster = clusters.value[0]?.clusterName || ''
  } catch {
    clusters.value = []
  }
}

function openCreate() {
  Object.assign(createModel, {
    namespace: 'online-shop',
    cluster: clusters.value[0]?.clusterName || '',
    name: '',
    displayName: '',
    description: '',
    defaultMode: 'readonly',
  })
  createVisible.value = true
}

function resetCreate() {
  createFormRef.value?.clearValidate()
}

async function create() {
  const valid = await createFormRef.value?.validate().catch(() => false)
  if (!valid) return
  creating.value = true
  try {
    const group = await agentApi.createResourceGroup({
      namespace: createModel.namespace,
      name: createModel.name,
      displayName: createModel.displayName || undefined,
      description: createModel.description || undefined,
      cluster: createModel.cluster,
      defaultMode: createModel.defaultMode,
    })
    ElMessage.success('资源组已创建')
    createVisible.value = false
    await router.push({
      name: 'control.agent.resourceGroupDetail',
      params: { namespace: group.metadata.namespace || createModel.namespace, name: group.metadata.name },
    })
  } catch {
    // 请求层已提示失败原因。
  } finally {
    creating.value = false
  }
}

function openDetail(group: ResourceGroup) {
  void router.push({
    name: 'control.agent.resourceGroupDetail',
    params: { namespace: group.metadata.namespace || '', name: group.metadata.name },
  })
}

onMounted(() => {
  void load()
  void loadClusters()
})
</script>

<style scoped>
.group-link {
  padding: 0;
  font-weight: 600;
}
.group-description {
  margin-top: 2px;
  font-size: 12px;
}
.member-warning {
  margin-left: 6px;
}
.form-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 16px;
}
.full-width {
  width: 100%;
}
@media (max-width: 768px) {
  .form-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
