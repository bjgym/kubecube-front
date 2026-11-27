<template>
  <el-tooltip :content="hint" placement="top" :show-after="200">
    <el-tag type="warning" effect="plain" size="small" class="absorbed-badge">被吸收</el-tag>
  </el-tooltip>
</template>

<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{ absorbedBy?: string }>()
const hint = computed(() =>
  props.absorbedBy ? `已被更宽的授权 ${props.absorbedBy} 吸收，判定结果不变；删除父授权后恢复为生效授权` : '已被更宽的授权吸收',
)
</script>

<style scoped>
.absorbed-badge {
  cursor: help;
}
</style>
