/**
 * 控件层 → 原生输入桥。
 * 原生侧注册的 JS 接口名为 GameInput（见 GameInputBridge.java），
 * 方法全部同步调用，直接写入 glfwstub 的输入队列。
 */
const B = () => window.GameInput

function safe(fn) {
  try {
    return fn()
  } catch (e) {
    console.warn('[GameInput]', e)
  }
}

export const GameInput = {
  key(code, down) {
    safe(() => B() && B().key(code, !!down))
  },
  tapKey(code) {
    this.key(code, true)
    this.key(code, false)
  },
  mouse(button, down) {
    safe(() => B() && B().mouse(button, !!down))
  },
  /** nx / ny 为 0..1 的归一化坐标，原生换算成游戏窗口像素 */
  cursorTo(nx, ny) {
    safe(() => B() && B().cursorTo(nx, ny))
  },
  /** dx / dy 为游戏窗口像素位移（视角） */
  look(dx, dy) {
    safe(() => B() && B().look(dx, dy))
  },
  scroll(dy) {
    safe(() => B() && B().scroll(dy))
  },
  isGrabbing() {
    try {
      return !!(B() && B().isGrabbing())
    } catch (e) {
      return false
    }
  },
  char(cp) {
    safe(() => B() && B().charInput(cp))
  },
  setTextInput(on) {
    safe(() => B() && B().setTextInputMode(!!on))
  },
  showKeyboard(on) {
    safe(() => B() && B().showKeyboard(!!on))
  },
  exitGame() {
    safe(() => B() && B().exitGame())
  },
  /** 切回启动器并打开指定面板（陶瓦联机等） */
  openLauncher() {
    safe(() => B() && B().openLauncher())
  }
}

/** GLFW 键码（与 CallbackBridge / glfwstub 对齐） */
export const GLFW = {
  ESC: 256,
  ENTER: 257,
  TAB: 258,
  SPACE: 32,
  SHIFT: 340,
  CTRL: 341,
  ALT: 342,
  E: 69,
  T: 84,
  F3: 292,
  F5: 294,
  W: 87,
  A: 65,
  S: 83,
  D: 68,
  NUM1: 49
}

export const dpr = () => window.devicePixelRatio || 1
