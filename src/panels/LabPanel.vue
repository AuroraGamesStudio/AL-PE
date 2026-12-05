<template>
  <div class="panel-lab">
    <div class="lb-head">
      <div>
        <div class="title-xl">{{ t('lab.title') }}</div>
        <div class="muted sub">{{ t('lab.subtitle') }}</div>
      </div>
    </div>

    <!-- 标签页 -->
    <SelectorBar class="tabs" @SelectionChanged="onBarSel" @update:SelectedItem="onSelNode">
      <SelectorBarItem
        v-for="tab in TABS"
        :key="tab.id"
        :Text="t(tab.key)"
        :Tag="tab.id"
        :IsSelected="active === tab.id"
      />
    </SelectorBar>

    <div class="lb-body">
      <!-- ================= 渐变文字 ================= -->
      <section v-if="active === 'gradient'">
        <GradientTool />
      </section>

      <!-- ================= 种子地图 ================= -->
      <section v-else-if="active === 'seed'">
        <SeedMapTool />
      </section>

      <!-- ================= 3D 世界探索 ================= -->
      <section v-else-if="active === 'explorer'" class="lb-explorer">
        <WorldExplorer />
      </section>

      <!-- ================= 3D 投影工坊 ================= -->
      <section v-else-if="active === 'schematic'">
        <SchematicTool />
      </section>

      <!-- ================= 配方生成器 ================= -->
      <section v-else-if="active === 'recipe'">
        <RecipeTool />
      </section>

      <!-- ================= 模组翻译 ================= -->
      <section v-else-if="active === 'translate'">
        <TranslateTool />
      </section>

      <!-- ================= 一键联机（陶瓦） ================= -->
      <section v-else-if="active === 'mp'">
        <MultiplayerTool />
      </section>
    </div>
  </div>
</template>

<script setup>
/**
 * LabPanel —— 实验室容器
 *
 * 六个工具页各自独立成组件（src/components/lab/*），本容器只负责标签切换：
 *  - 渐变文字     GradientTool
 *  - 种子地图     SeedMapTool（启动器内可交互 canvas 地图）
 *  - 世界探索     WorldExplorer（3D 种子世界查看器）
 *  - 3D 投影工坊  SchematicTool（投影文件预览）
 *  - 配方生成器   RecipeTool
 *  - 模组翻译     TranslateTool
 *  - 一键联机     MultiplayerTool（陶瓦 Terracotta）
 */
import { ref, watch } from 'vue'
import { t } from '../i18n.js'
import { store } from '../store/index.js'
import GradientTool from '../components/lab/GradientTool.vue'
import SeedMapTool from '../components/lab/SeedMapTool.vue'
import WorldExplorer from '../components/lab/WorldExplorer.vue'
import SchematicTool from '../components/lab/SchematicTool.vue'
import RecipeTool from '../components/lab/RecipeTool.vue'
import TranslateTool from '../components/lab/TranslateTool.vue'
import MultiplayerTool from '../components/lab/MultiplayerTool.vue'

const TABS = [
  { id: 'gradient', key: 'lab.tab.gradient' },
  { id: 'seed', key: 'lab.tab.seed' },
  { id: 'explorer', key: 'lab.tab.explorer' },
  { id: 'schematic', key: 'lab.tab.schematic' },
  { id: 'recipe', key: 'lab.tab.recipe' },
  { id: 'translate', key: 'lab.tab.translate' },
  { id: 'mp', key: 'lab.tab.mp' }
]

const active = ref(store.labTab || 'gradient')

/* 游戏内悬浮菜单跳转指定标签（如陶瓦联机 mp） */
watch(
  () => store.labTab,
  (v) => {
    if (!v) return
    if (TABS.some((tb) => tb.id === v)) active.value = v
    store.labTab = ''
  },
  { immediate: true }
)

/** SelectorBar 选中项载荷兼容：优先 Tag，其次用 Text 反查 */
function pickTab(node) {
  if (!node) return
  const tag = node.Tag ?? node.props?.Tag
  if (tag) {
    active.value = String(tag)
    return
  }
  const text = String(node.Text ?? node.props?.Text ?? '')
  const hit = TABS.find((tb) => t(tb.key) === text)
  if (hit) active.value = hit.id
}

function onBarSel(sel) {
  pickTab(sel?.SelectedItem ?? sel)
}

function onSelNode(node) {
  pickTab(node)
}
</script>

<style scoped>
.panel-lab {
  height: 100%;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding-bottom: 24px;
}
.lb-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}
.sub {
  font-size: 12px;
  margin-top: 2px;
}
.tabs {
  align-self: flex-start;
  flex-wrap: wrap;
  height: auto !important;
  min-height: 47px !important;
}
.lb-body {
  display: flex;
  flex-direction: column;
}
</style>
