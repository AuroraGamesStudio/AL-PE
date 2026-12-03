<template>
  <div
    ref="overlayEl"
    class="overlay"
    @pointerdown="onBgDown"
    @pointermove="onBgMove"
    @pointerup="onBgUp"
    @pointercancel="onBgUp"
    @contextmenu.prevent
  >
    <!-- 快捷物品栏（对齐游戏原生热栏，只画槽位与选中框，物品由游戏渲染） -->
    <div v-if="showHotbar && !guiMode" class="hotbar ctl" @pointerdown.stop.prevent>
      <div
        v-for="i in 9"
        :key="i"
        class="slot"
        :class="{ active: selectedSlot === i - 1 }"
        @pointerdown.stop.prevent="pickSlot(i - 1)"
      >
        <span class="slot-num">{{ i }}</span>
      </div>
    </div>

    <!-- 左下摇杆 -->
    <Joystick v-if="!guiMode" />

    <!-- 左上功能键 -->
    <div v-if="!guiMode" class="top-left">
      <CtrlButton label="Esc" :code="GLFW.ESC" />
      <CtrlButton label="F3" :code="GLFW.F3" />
      <CtrlButton label="F5" :code="GLFW.F5" />
      <CtrlButton label="E" :code="GLFW.E" />
      <CtrlButton label="Tab" :code="GLFW.TAB" />
      <CtrlButton label="T" :code="GLFW.T" />
      <div class="cb ctl" @pointerdown.stop.prevent="openKeyboard"><span>键盘</span></div>
    </div>

    <!-- 左侧修饰键 -->
    <div v-if="!guiMode" class="mods">
      <CtrlButton label="Ctrl" :code="GLFW.CTRL" small />
      <CtrlButton label="Alt" :code="GLFW.ALT" small />
    </div>

    <!-- 右下动作区（ZL2 默认排布：左键/右键 + 潜行/跳跃） -->
    <div v-if="!guiMode" class="actions">
      <CtrlButton label="左键" :mouse-button="0" />
      <CtrlButton label="右键" :mouse-button="1" />
      <CtrlButton label="潜行" :code="GLFW.SHIFT" toggle />
      <CtrlButton label="跳跃" :code="GLFW.SPACE" />
    </div>

    <!-- GUI 开关键 -->
    <div class="gui-btn ctl" :class="{ on: guiMode }" @pointerdown.stop.prevent="toggleGui">
      {{ guiMode ? '退出 GUI' : 'GUI' }}
    </div>

    <!-- 鼠标滚轮（GUI 模式）：上下箭头 / 拖动滑块滚动界面 -->
    <div
      v-if="guiMode"
      class="scroll-wheel ctl"
      @pointerdown.stop.prevent="wheelDown"
      @pointermove.stop.prevent="wheelMove"
      @pointerup.stop.prevent="wheelUp"
      @pointercancel.stop.prevent="wheelUp"
    >
      <div class="wheel-arrow" @pointerdown.stop.prevent="scrollStep(1)">▲</div>
      <div class="wheel-track">
        <div class="wheel-thumb"></div>
      </div>
      <div class="wheel-arrow" @pointerdown.stop.prevent="scrollStep(-1)">▼</div>
    </div>

    <!-- 鼠标指针（GUI 模式） -->
    <svg
      v-if="guiMode && mouseVisible"
      class="mouse-cursor"
      :style="cursorStyle"
      viewBox="0 0 24 24"
      aria-hidden="true"
    >
      <path
        d="M4 2 L4 20 L9.5 15.5 L12.5 22 L15.5 20.8 L12.5 14.5 L19.5 14.5 Z"
        fill="#ffffff"
        stroke="#101014"
        stroke-width="1.4"
        stroke-linejoin="round"
      />
    </svg>

    <!-- 悬浮菜单键 -->
    <div
      class="fab ctl"
      :style="fabStyle"
      @pointerdown.stop.prevent="fabDown"
      @pointermove.stop.prevent="fabMove"
      @pointerup.stop.prevent="fabUp"
      @pointercancel.stop.prevent="fabUp"
    >
      ≡
    </div>

    <div v-if="menuOpen" class="menu-panel ctl" :style="panelStyle" @pointerdown.stop>
      <div class="menu-title">控制菜单</div>
      <div class="menu-item" @pointerdown.stop.prevent="menuAction('keyboard')">键盘 / 聊天</div>
      <div class="menu-item" @pointerdown.stop.prevent="menuAction('hotbar')">
        快捷栏：{{ showHotbar ? '开' : '关' }}
      </div>
      <div class="menu-item" @pointerdown.stop.prevent="menuAction('gui')">
        {{ guiMode ? '退出 GUI 模式' : '进入 GUI 模式' }}
      </div>
      <div class="menu-item" @pointerdown.stop.prevent="menuAction('mouse-mode')">
        鼠标模式：{{ mouseModeLabel }}
      </div>
      <div class="menu-item" @pointerdown.stop.prevent="menuAction('mouse')">
        鼠标指针：{{ mouseVisible ? '显示' : '隐藏' }}
      </div>
      <div class="menu-item" @pointerdown.stop.prevent="menuAction('f3')">F3 调试信息</div>
      <div class="menu-item" @pointerdown.stop.prevent="menuAction('f5')">F5 切换视角</div>
      <div class="menu-item" @pointerdown.stop.prevent="menuAction('terracotta')">陶瓦联机（启动器）</div>
      <div class="menu-item danger" @pointerdown.stop.prevent="menuAction('exit')">退出游戏</div>
    </div>

    <!-- GUI 模式提示 -->
    <div v-if="guiMode && !kbOpen" class="gui-hint">
      GUI 模式（{{ mouseModeLabel }}）：轻点 = 左键，拖动 = {{ mouseMode === 'touchpad' ? '移动光标' : '定位光标' }}
    </div>

    <!-- 聊天输入条 -->
    <div v-if="kbOpen" class="kb-bar ctl" @pointerdown.stop>
      <input
        ref="kbInputEl"
        v-model="kbText"
        class="kb-input"
        type="text"
        autocomplete="off"
        autocorrect="off"
        autocapitalize="off"
        spellcheck="false"
        placeholder="输入聊天内容…"
        @keydown.enter.prevent="sendChat"
      />
      <div class="kb-btn" @pointerdown.stop.prevent="sendChat">发送</div>
      <div class="kb-btn" @pointerdown.stop.prevent="closeKeyboard">关闭</div>
    </div>

    <div v-if="toast" class="toast">{{ toast }}</div>
  </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import CtrlButton from './CtrlButton.vue'
import Joystick from './Joystick.vue'
import { GameInput, GLFW, dpr } from './input'

const overlayEl = ref(null)
const kbInputEl = ref(null)

const guiMode = ref(false)
const showHotbar = ref(true)
const menuOpen = ref(false)
const kbOpen = ref(false)
const kbText = ref('')
const selectedSlot = ref(0)
const toast = ref('')

/* ───────────── 虚拟鼠标 ───────────── */
const mouseMode = ref('touch') // touchpad = 触控板（相对移动） | touch = 触控（直接定位）
const mouseVisible = ref(true)
const cursor = ref({ x: 0, y: 0 })
const mouseModeLabel = computed(() => (mouseMode.value === 'touchpad' ? '触控板' : '触控'))
const cursorStyle = computed(() => ({
  left: `${cursor.value.x}px`,
  top: `${cursor.value.y}px`
}))
/** 触控板模式灵敏度（屏幕像素 / 手指像素） */
const MOUSE_SENS = 1.6

function clampCursor(x, y) {
  return {
    x: Math.max(0, Math.min(window.innerWidth, x)),
    y: Math.max(0, Math.min(window.innerHeight, y))
  }
}
function pushCursor() {
  if (GameInput.isGrabbing()) return
  GameInput.cursorTo(cursor.value.x / window.innerWidth, cursor.value.y / window.innerHeight)
}
function setCursor(x, y) {
  cursor.value = clampCursor(x, y)
  pushCursor()
}
function moveCursor(dx, dy) {
  cursor.value = clampCursor(cursor.value.x + dx, cursor.value.y + dy)
  pushCursor()
}
function centerCursor() {
  cursor.value = { x: window.innerWidth / 2, y: window.innerHeight / 2 }
  pushCursor()
}

/* ───────────── 提示 ───────────── */
let toastTimer = null
function showToast(msg) {
  toast.value = msg
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => (toast.value = ''), 1600)
}

/* ───────────── 快捷栏 ───────────── */
function pickSlot(i) {
  selectedSlot.value = i
  GameInput.tapKey(GLFW.NUM1 + i)
}

function changeSlot(i) {
  const n = Math.max(0, Math.min(8, i))
  if (n === selectedSlot.value) return
  selectedSlot.value = n
  GameInput.tapKey(GLFW.NUM1 + n)
}

/* ───────────── 背景手势（穿透给游戏） ───────────── */
const bg = {
  pointers: new Map(),
  startX: 0,
  startY: 0,
  lastX: 0,
  lastY: 0,
  anchorY: 0,
  moved: false,
  longFired: false,
  rightDown: false,
  timer: null,
  scrollAcc: 0
}

function clearLongPress() {
  if (bg.timer) {
    clearTimeout(bg.timer)
    bg.timer = null
  }
}

function endRightDown() {
  if (bg.rightDown) {
    bg.rightDown = false
    GameInput.mouse(1, false)
  }
}

function onBgDown(e) {
  if (menuOpen.value) {
    menuOpen.value = false
    return
  }
  if (kbOpen.value) return

  try {
    overlayEl.value.setPointerCapture(e.pointerId)
  } catch (err) {
    /* ignore */
  }
  bg.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })

  if (bg.pointers.size === 1) {
    bg.startX = bg.lastX = e.clientX
    bg.startY = bg.lastY = e.clientY
    bg.moved = false
    bg.longFired = false
    bg.rightDown = false
    bg.scrollAcc = 0
    // 触控模式：按下即把鼠标定位到手指处；触控板模式只在拖动时相对移动
    if (!GameInput.isGrabbing() && mouseMode.value === 'touch') {
      setCursor(e.clientX, e.clientY)
    }
    clearLongPress()
    bg.timer = setTimeout(() => {
      if (!bg.moved && bg.pointers.size === 1 && !bg.rightDown) {
        bg.longFired = true
        bg.rightDown = true
        GameInput.mouse(1, true)
      }
    }, 480)
  } else if (bg.pointers.size === 2) {
    clearLongPress()
    bg.moved = true
    endRightDown()
    bg.anchorY = avgY()
  }
}

function avgY() {
  let s = 0
  for (const p of bg.pointers.values()) s += p.y
  return bg.pointers.size ? s / bg.pointers.size : 0
}

function onBgMove(e) {
  const p = bg.pointers.get(e.pointerId)
  if (!p) return
  const dx = e.clientX - p.x
  const dy = e.clientY - p.y
  p.x = e.clientX
  p.y = e.clientY

  if (bg.pointers.size >= 2) {
    const y = avgY()
    const scrollDy = bg.anchorY - y
    bg.anchorY = y
    if (Math.abs(scrollDy) < 0.5) return
    if (GameInput.isGrabbing()) {
      // 游戏内：滚动切换快捷槽，同时发出数字键保证与游戏一致
      bg.scrollAcc += scrollDy
      const step = 42 * dpr()
      while (bg.scrollAcc >= step) {
        bg.scrollAcc -= step
        changeSlot(selectedSlot.value + 1)
      }
      while (bg.scrollAcc <= -step) {
        bg.scrollAcc += step
        changeSlot(selectedSlot.value - 1)
      }
    } else {
      GameInput.scroll(scrollDy / 12)
    }
    return
  }

  const dist = Math.hypot(e.clientX - bg.startX, e.clientY - bg.startY)
  if (!bg.moved && dist > 16 * dpr()) {
    bg.moved = true
    clearLongPress()
  }

  if (GameInput.isGrabbing()) {
    if (dx !== 0 || dy !== 0) GameInput.look(dx * dpr(), dy * dpr())
  } else if (mouseMode.value === 'touch') {
    // 触控模式：光标跟随手指绝对定位
    if (dx !== 0 || dy !== 0) setCursor(e.clientX, e.clientY)
  } else {
    // 触控板模式：按相对位移移动光标
    if (dx !== 0 || dy !== 0) moveCursor(dx * MOUSE_SENS, dy * MOUSE_SENS)
  }
}

function onBgUp(e) {
  if (!bg.pointers.has(e.pointerId)) return
  bg.pointers.delete(e.pointerId)
  clearLongPress()

  if (bg.pointers.size === 0) {
    if (bg.rightDown) {
      endRightDown()
    } else if (!bg.moved && !bg.longFired) {
      // 轻触 = 左键单击（触控板模式点在当前光标处，触控模式已经定位到手指处）
      GameInput.mouse(0, true)
      GameInput.mouse(0, false)
    }
    bg.moved = false
    bg.longFired = false
  } else if (bg.pointers.size === 1) {
    const [first] = bg.pointers.values()
    bg.startX = bg.lastX = first.x
    bg.startY = bg.lastY = first.y
    bg.anchorY = first.y
    bg.moved = true
  }
}

/* ───────────── GUI 模式 ───────────── */
function toggleGui() {
  guiMode.value = !guiMode.value
  menuOpen.value = false
  releaseAll()
  if (guiMode.value) {
    mouseVisible.value = true
    centerCursor()
  }
}

/** 原生回调：游戏光标未锁定（打开背包/菜单/聊天等界面）时自动进入 GUI 模式 */
function setGuiModeFromGame(grabbing) {
  const next = !grabbing
  if (guiMode.value === next) return
  guiMode.value = next
  menuOpen.value = false
  releaseAll()
  if (next) {
    mouseVisible.value = true
    centerCursor()
  }
}

/* ───────────── 鼠标滚轮（GUI 模式） ───────────── */
function scrollStep(dir) {
  GameInput.scroll(dir)
}

let wheelDrag = null
function wheelDown(e) {
  wheelDrag = { id: e.pointerId, lastY: e.clientY, acc: 0 }
  try {
    e.currentTarget.setPointerCapture(e.pointerId)
  } catch (err) {
    /* ignore */
  }
}

function wheelMove(e) {
  if (!wheelDrag || wheelDrag.id !== e.pointerId) return
  wheelDrag.acc += e.clientY - wheelDrag.lastY
  wheelDrag.lastY = e.clientY
  const step = 16 * dpr()
  // 向下拖 = 向下滚动（MC 中负数 yoffset）
  while (wheelDrag.acc >= step) {
    wheelDrag.acc -= step
    GameInput.scroll(-1)
  }
  while (wheelDrag.acc <= -step) {
    wheelDrag.acc += step
    GameInput.scroll(1)
  }
}

function wheelUp(e) {
  if (!wheelDrag || wheelDrag.id !== e.pointerId) return
  wheelDrag = null
}

/* ───────────── 键盘 / 聊天 ───────────── */
function openKeyboard() {
  showKeyboardBar(true)
}

function showKeyboardBar(sendT) {
  kbOpen.value = true
  menuOpen.value = false
  if (sendT) GameInput.tapKey(GLFW.T)
  GameInput.setTextInput(true)
  nextTick(() => {
    try {
      kbInputEl.value && kbInputEl.value.focus()
    } catch (err) {
      /* ignore */
    }
    GameInput.showKeyboard(true)
  })
}

function closeKeyboard() {
  kbOpen.value = false
  kbText.value = ''
  GameInput.setTextInput(false)
  GameInput.showKeyboard(false)
  try {
    kbInputEl.value && kbInputEl.value.blur()
  } catch (err) {
    /* ignore */
  }
}

function sendChat() {
  const text = kbText.value
  for (const ch of text) {
    const cp = ch.codePointAt(0)
    if (cp !== undefined) GameInput.char(cp)
  }
  GameInput.tapKey(GLFW.ENTER)
  kbText.value = ''
  closeKeyboard()
}

/* ───────────── 悬浮菜单 ───────────── */
const fabPos = ref({ x: null, y: null })
const fabStyle = computed(() => {
  if (fabPos.value.x === null) return { right: '1%', top: '12%' }
  return { left: `${fabPos.value.x}px`, top: `${fabPos.value.y}px` }
})

let fabDrag = null
function fabDown(e) {
  try {
    e.currentTarget.setPointerCapture(e.pointerId)
  } catch (err) {
    /* ignore */
  }
  const r = e.currentTarget.getBoundingClientRect()
  fabDrag = {
    id: e.pointerId,
    ox: e.clientX - r.left,
    oy: e.clientY - r.top,
    sx: e.clientX,
    sy: e.clientY,
    moved: false
  }
}

function fabMove(e) {
  if (!fabDrag || fabDrag.id !== e.pointerId) return
  if (!fabDrag.moved && Math.hypot(e.clientX - fabDrag.sx, e.clientY - fabDrag.sy) > 8) {
    fabDrag.moved = true
  }
  if (fabDrag.moved) {
    const size = 56
    fabPos.value = {
      x: Math.max(0, Math.min(window.innerWidth - size, e.clientX - fabDrag.ox)),
      y: Math.max(0, Math.min(window.innerHeight - size, e.clientY - fabDrag.oy))
    }
  }
}

function fabUp(e) {
  if (!fabDrag) return
  const moved = fabDrag.moved
  fabDrag = null
  if (!moved) {
    menuOpen.value = !menuOpen.value
    bgPos.value = e.clientX < window.innerWidth / 2 ? 'left' : 'right'
  }
}

const bgPos = ref('right')
const panelStyle = computed(() => {
  const base = { top: '50%' }
  return bgPos.value === 'left' ? { ...base, left: '2%' } : { ...base, right: '2%' }
})

function menuAction(action) {
  menuOpen.value = false
  if (action === 'keyboard') showKeyboardBar(true)
  else if (action === 'hotbar') {
    showHotbar.value = !showHotbar.value
    showToast(showHotbar.value ? '快捷栏已显示' : '快捷栏已隐藏')
  } else if (action === 'gui') toggleGui()
  else if (action === 'mouse-mode') {
    mouseMode.value = mouseMode.value === 'touchpad' ? 'touch' : 'touchpad'
    if (guiMode.value) pushCursor()
    showToast('鼠标模式：' + mouseModeLabel.value)
  } else if (action === 'mouse') {
    mouseVisible.value = !mouseVisible.value
    showToast(mouseVisible.value ? '鼠标指针已显示' : '鼠标指针已隐藏')
  } else if (action === 'f3') GameInput.tapKey(GLFW.F3)
  else if (action === 'f5') GameInput.tapKey(GLFW.F5)
  else if (action === 'terracotta') GameInput.openLauncher()
  else if (action === 'exit') {
    releaseAll()
    GameInput.exitGame()
  }
}

/* ───────────── 统一释放 ───────────── */
function releaseAll() {
  window.dispatchEvent(new CustomEvent('controls-release'))
  clearLongPress()
  endRightDown()
  bg.pointers.clear()
}

function onVisibility() {
  if (document.hidden) releaseAll()
}

/** 游戏进程重启后由原生调用，恢复默认控件状态 */
function resetAll() {
  releaseAll()
  guiMode.value = false
  menuOpen.value = false
  selectedSlot.value = 0
  mouseMode.value = 'touch'
  mouseVisible.value = true
  cursor.value = { x: window.innerWidth / 2, y: window.innerHeight / 2 }
  if (kbOpen.value) closeKeyboard()
}

onMounted(() => {
  window.__releaseAll = releaseAll
  window.__closeKeyboard = closeKeyboard
  window.__reset = resetAll
  window.__setGuiMode = setGuiModeFromGame
  document.addEventListener('visibilitychange', onVisibility)
})

onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', onVisibility)
  releaseAll()
})
</script>

<style scoped>
.overlay {
  position: fixed;
  inset: 0;
  overflow: hidden;
  touch-action: none;
  font-family: 'Segoe UI', 'Microsoft YaHei', system-ui, sans-serif;
}

/* ── 快捷栏 ── */
.hotbar {
  /* 与 MC 自动 GUI 缩放（2560x1440 → scale 6）的原生热栏对齐：182x22 * 6 */
  position: absolute;
  left: 28.67%;
  bottom: 0;
  width: 42.66%;
  height: 9.17%;
  display: flex;
  border: 1px solid rgba(255, 255, 255, 0.28);
  border-radius: 0.8vh;
  background: rgba(0, 0, 0, 0.16);
}
.slot {
  position: relative;
  flex: 1;
  border-right: 1px solid rgba(255, 255, 255, 0.16);
}
.slot:last-child {
  border-right: none;
}
.slot.active {
  background: rgba(255, 255, 255, 0.14);
  box-shadow: inset 0 0 0 0.35vh #ffffff;
}
.slot-num {
  position: absolute;
  top: 0.4vh;
  left: 0.5vh;
  font-size: 1.3vh;
  color: rgba(255, 255, 255, 0.45);
}

/* ── 左上功能键 ── */
.top-left {
  position: absolute;
  left: 2%;
  top: 2%;
  display: grid;
  grid-template-columns: repeat(4, 10vh);
  gap: 1vh;
}
.top-left .cb {
  min-width: 10vh;
  height: 7vh;
  padding: 0 1.6vh;
  border-radius: 1.6vh;
  background: rgba(18, 18, 22, 0.52);
  border: 1px solid rgba(255, 255, 255, 0.22);
  color: rgba(255, 255, 255, 0.92);
  font-size: 2.1vh;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: center;
}

/* ── 修饰键 ── */
.mods {
  position: absolute;
  left: 2%;
  top: 24%;
  display: flex;
  gap: 1vh;
}

/* ── 动作区 ── */
.actions {
  position: absolute;
  right: 2%;
  bottom: 10%;
  display: grid;
  grid-template-columns: repeat(2, 13vh);
  grid-template-rows: repeat(2, 13vh);
  gap: 1.2vh;
}
.actions :deep(.cb) {
  min-width: 13vh;
  height: 13vh;
  border-radius: 2.4vh;
  font-size: 2.4vh;
}

/* ── GUI 键 ── */
.gui-btn {
  position: absolute;
  right: 2%;
  top: 2%;
  min-width: 13vh;
  height: 7vh;
  padding: 0 2vh;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 1.6vh;
  background: rgba(18, 18, 22, 0.52);
  border: 1px solid rgba(255, 255, 255, 0.22);
  color: rgba(255, 255, 255, 0.92);
  font-size: 2.1vh;
  font-weight: 700;
  letter-spacing: 0.05em;
}
.gui-btn.on {
  background: rgba(255, 255, 255, 0.5);
  color: #101014;
}

/* ── 鼠标滚轮（GUI 模式） ── */
.scroll-wheel {
  position: absolute;
  right: 1%;
  top: 26%;
  width: 6vh;
  height: 40vh;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 0.6vh 0;
  border-radius: 3vh;
  background: rgba(18, 18, 22, 0.52);
  border: 1px solid rgba(255, 255, 255, 0.22);
}
.wheel-arrow {
  width: 100%;
  height: 5vh;
  display: flex;
  align-items: center;
  justify-content: center;
  color: rgba(255, 255, 255, 0.9);
  font-size: 1.9vh;
}
.wheel-track {
  position: relative;
  flex: 1;
  width: 1.4vh;
  margin: 0.4vh 0;
  border-radius: 1vh;
  background: rgba(255, 255, 255, 0.18);
}
.wheel-thumb {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 3.6vh;
  height: 7vh;
  transform: translate(-50%, -50%);
  border-radius: 1.8vh;
  background: rgba(255, 255, 255, 0.82);
}

/* ── 虚拟鼠标指针 ── */
.mouse-cursor {
  position: absolute;
  width: 3.2vh;
  height: 3.2vh;
  transform: translate(-0.5vh, -0.5vh);
  pointer-events: none;
  filter: drop-shadow(0 0.25vh 0.35vh rgba(0, 0, 0, 0.6));
  z-index: 30;
}

/* ── 悬浮菜单键 ── */
.fab {
  position: absolute;
  width: 7vh;
  height: 7vh;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(18, 18, 22, 0.62);
  border: 1px solid rgba(255, 255, 255, 0.32);
  color: #fff;
  font-size: 3.4vh;
  z-index: 30;
}
.menu-panel {
  position: fixed;
  transform: translateY(-50%);
  width: 30vh;
  padding: 1.2vh;
  border-radius: 1.8vh;
  background: rgba(20, 20, 26, 0.92);
  border: 1px solid rgba(255, 255, 255, 0.18);
  box-shadow: 0 1vh 3vh rgba(0, 0, 0, 0.5);
  z-index: 40;
}
.menu-title {
  color: rgba(255, 255, 255, 0.55);
  font-size: 1.7vh;
  padding: 0.4vh 1vh 1vh;
}
.menu-item {
  padding: 1.5vh 1.2vh;
  border-radius: 1.2vh;
  color: #fff;
  font-size: 2vh;
}
.menu-item:active {
  background: rgba(255, 255, 255, 0.18);
}
.menu-item.danger {
  color: #ff8a8a;
}

/* ── GUI 提示 ── */
.gui-hint {
  position: absolute;
  left: 50%;
  top: 3%;
  transform: translateX(-50%);
  padding: 1vh 2vh;
  border-radius: 1.4vh;
  background: rgba(0, 0, 0, 0.55);
  color: rgba(255, 255, 255, 0.85);
  font-size: 1.9vh;
  pointer-events: none;
}

/* ── 聊天输入条 ── */
.kb-bar {
  position: absolute;
  left: 50%;
  top: 12%;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 1vh;
  width: 62%;
  padding: 1vh;
  border-radius: 1.6vh;
  background: rgba(20, 20, 26, 0.92);
  border: 1px solid rgba(255, 255, 255, 0.2);
  z-index: 50;
}
.kb-input {
  flex: 1;
  height: 5.4vh;
  padding: 0 1.4vh;
  border: 1px solid rgba(255, 255, 255, 0.25);
  border-radius: 1.2vh;
  background: rgba(255, 255, 255, 0.08);
  color: #fff;
  font-size: 2.1vh;
  outline: none;
}
.kb-btn {
  min-width: 10vh;
  height: 5.4vh;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 1.2vh;
  background: rgba(255, 255, 255, 0.16);
  color: #fff;
  font-size: 1.9vh;
}
.kb-btn:active {
  background: rgba(255, 255, 255, 0.32);
}

/* ── 提示 ── */
.toast {
  position: absolute;
  left: 50%;
  bottom: 20%;
  transform: translateX(-50%);
  padding: 1vh 2vh;
  border-radius: 1.4vh;
  background: rgba(0, 0, 0, 0.6);
  color: #fff;
  font-size: 1.9vh;
  pointer-events: none;
}
</style>
