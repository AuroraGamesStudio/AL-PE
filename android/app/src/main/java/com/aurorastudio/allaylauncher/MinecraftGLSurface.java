package com.aurorastudio.allaylauncher;

import android.content.Context;
import android.util.AttributeSet;
import android.util.Log;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.SurfaceHolder;
import android.view.SurfaceView;

import net.kdt.pojavlaunch.utils.JREUtils;

import org.lwjgl.glfw.CallbackBridge;
import org.libsdl.app.SDLActivity;

/**
 * 承载 Minecraft 渲染输出并转发输入事件的 SurfaceView。
 *
 * 渲染：Pojav 的 glfwstub 通过 JREUtils.setupBridgeWindow(surface) 拿到原生窗口。
 * 输入：Android 的触摸/按键事件映射为 GLFW 事件，经 CallbackBridge 的 native 方法
 * 塞进 glfwstub 的事件队列，MC 的 GLFW 回调才能收到。
 */
public class MinecraftGLSurface extends SurfaceView implements SurfaceHolder.Callback {

    private static final String TAG = "MinecraftGLSurface";

    private static final int GLFW_MOUSE_BUTTON_LEFT = 0;
    private static final int GLFW_MOUSE_BUTTON_RIGHT = 1;
    private static final int GLFW_MOUSE_BUTTON_MIDDLE = 2;

    /** 判定「点击」而非「拖动」的位移阈值（像素） */
    private static final float TAP_SLOP = 16f;
    /** 长按判定时长（毫秒），触发鼠标右键 */
    private static final long LONG_PRESS_MS = 480L;

    private boolean surfaceReady = false;

    private float lastX, lastY;
    private float downX, downY;
    private boolean moved;
    private boolean longPressFired;
    private boolean rightButtonDown;
    private boolean multiTouch;
    private float scrollAnchorY;

    private final Runnable longPressRunnable = new Runnable() {
        @Override
        public void run() {
            if (surfaceReady && !moved && !multiTouch) {
                longPressFired = true;
                rightButtonDown = true;
                CallbackBridge.sendMouseButton(GLFW_MOUSE_BUTTON_RIGHT, true);
            }
        }
    };

    public MinecraftGLSurface(Context context) {
        super(context);
        init();
    }

    public MinecraftGLSurface(Context context, AttributeSet attrs) {
        super(context, attrs);
        init();
    }

    private void init() {
        getHolder().addCallback(this);
        setFocusable(true);
        setFocusableInTouchMode(true);
        setClickable(true);
    }

    // ==================== Surface ====================

    @Override
    public void surfaceCreated(SurfaceHolder holder) {
        Log.i(TAG, "surfaceCreated");
        surfaceReady = true;
        if (PojavLauncher.sdlLaunch) {
            // SDL 路径：不初始化 Pojav 的 EGL 桥，把 Surface 交给 SDL 创建窗口与 GL 上下文
            CallbackBridge.windowWidth = getWidth();
            CallbackBridge.windowHeight = getHeight();
            CallbackBridge.mouseX = getWidth() / 2;
            CallbackBridge.mouseY = getHeight() / 2;
            if (getContext() instanceof GameActivity) {
                ((GameActivity) getContext()).prepareSdlSurface(
                        holder.getSurface(), getWidth(), getHeight());
            }
            return;
        }
        try {
            JREUtils.setupBridgeWindow(holder.getSurface());
            Log.i(TAG, "setupBridgeWindow OK");
        } catch (Throwable t) {
            Log.e(TAG, "setupBridgeWindow 失败", t);
        }
        // glfwstub 在输入就绪前会阻塞事件轮询，必须显式开启
        try {
            CallbackBridge.nativeSetInputReady(true);
            Log.i(TAG, "nativeSetInputReady(true) OK");
        } catch (Throwable t) {
            Log.e(TAG, "nativeSetInputReady 失败", t);
        }
        // 探针：验证 CriticalNative 是否真的被 .so 注册
        try {
            CallbackBridge.nativeSendCursorPos(0, 0);
            Log.i(TAG, "nativeSendCursorPos 探针 OK");
        } catch (Throwable t) {
            Log.e(TAG, "nativeSendCursorPos 探针失败", t);
        }
    }

    @Override
    public void surfaceChanged(SurfaceHolder holder, int format, int width, int height) {
        Log.i(TAG, "surfaceChanged " + width + "x" + height);
        if (PojavLauncher.sdlLaunch) {
            CallbackBridge.windowWidth = width;
            CallbackBridge.windowHeight = height;
            SdlBridge.resize(width, height);
            return;
        }
        try {
            CallbackBridge.sendUpdateWindowSize(width, height);
        } catch (Throwable t) {
            Log.w(TAG, "sendUpdateWindowSize 失败: " + t.getMessage());
        }
    }

    @Override
    public void surfaceDestroyed(SurfaceHolder holder) {
        Log.i(TAG, "surfaceDestroyed");
        surfaceReady = false;
        removeCallbacks(longPressRunnable);
        if (PojavLauncher.sdlLaunch) return;
        try {
            JREUtils.releaseBridgeWindow();
        } catch (Throwable ignored) {
        }
    }

    public boolean isSurfaceReady() {
        return surfaceReady;
    }

    // ==================== 触摸 → 鼠标 ====================

    @Override
    public boolean onTouchEvent(MotionEvent e) {
        if (!surfaceReady) return false;
        if (PojavLauncher.sdlLaunch) return handleSdlTouch(e);

        switch (e.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                lastX = e.getX();
                lastY = e.getY();
                downX = lastX;
                downY = lastY;
                moved = false;
                longPressFired = false;
                rightButtonDown = false;
                multiTouch = false;
                removeCallbacks(longPressRunnable);
                // GUI 状态下 MC 用绝对光标位置做命中判定，先把光标移到触点
                if (!CallbackBridge.isGrabbing()) moveCursorTo(lastX, lastY);
                postDelayed(longPressRunnable, LONG_PRESS_MS);
                return true;

            case MotionEvent.ACTION_POINTER_DOWN:
                // 第二根手指按下：改判为滚动，取消点击与长按
                multiTouch = true;
                removeCallbacks(longPressRunnable);
                if (rightButtonDown) {
                    CallbackBridge.sendMouseButton(GLFW_MOUSE_BUTTON_RIGHT, false);
                    rightButtonDown = false;
                }
                scrollAnchorY = e.getY();
                return true;

            case MotionEvent.ACTION_MOVE:
                if (multiTouch) {
                    // 双指上下滑动 → 滚轮
                    float dyScroll = scrollAnchorY - e.getY();
                    scrollAnchorY = e.getY();
                    if (Math.abs(dyScroll) >= 1f) {
                        CallbackBridge.sendScroll(0d, dyScroll / 12d);
                    }
                    return true;
                }
                float x = e.getX();
                float y = e.getY();
                float dx = x - lastX;
                float dy = y - lastY;
                lastX = x;
                lastY = y;
                if (!moved && (Math.abs(x - downX) > TAP_SLOP || Math.abs(y - downY) > TAP_SLOP)) {
                    moved = true;
                    removeCallbacks(longPressRunnable);
                }
                if (CallbackBridge.isGrabbing()) {
                    // 游戏内（鼠标锁定）：相对位移转动视角
                    if (dx != 0f || dy != 0f) CallbackBridge.sendCursorPos(dx, dy);
                } else {
                    // GUI：绝对定位，模拟真实鼠标移动
                    moveCursorTo(x, y);
                }
                return true;

            case MotionEvent.ACTION_UP:
                removeCallbacks(longPressRunnable);
                if (rightButtonDown) {
                    CallbackBridge.sendMouseButton(GLFW_MOUSE_BUTTON_RIGHT, false);
                    rightButtonDown = false;
                } else if (!moved && !longPressFired && !multiTouch) {
                    // 轻触 = 鼠标左键单击
                    CallbackBridge.sendMouseButton(GLFW_MOUSE_BUTTON_LEFT, true);
                    CallbackBridge.sendMouseButton(GLFW_MOUSE_BUTTON_LEFT, false);
                }
                multiTouch = false;
                return true;

            case MotionEvent.ACTION_POINTER_UP:
                // 抬起一指后重新以剩余手指为基准，避免跳变
                int remain = e.getActionIndex() == 0 ? 1 : 0;
                lastX = e.getX(remain);
                lastY = e.getY(remain);
                scrollAnchorY = lastY;
                return true;

            case MotionEvent.ACTION_CANCEL:
                removeCallbacks(longPressRunnable);
                if (rightButtonDown) {
                    CallbackBridge.sendMouseButton(GLFW_MOUSE_BUTTON_RIGHT, false);
                    rightButtonDown = false;
                }
                multiTouch = false;
                return true;

            default:
                return super.onTouchEvent(e);
        }
    }

    /**
     * SDL 渲染路径的触摸处理：26.x 的输入由 SDL 事件队列驱动，
     * 不能再走 glfwstub 的 CallbackBridge 输入队列。
     */
    private boolean handleSdlTouch(MotionEvent e) {
        switch (e.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                lastX = e.getX();
                lastY = e.getY();
                downX = lastX;
                downY = lastY;
                moved = false;
                longPressFired = false;
                rightButtonDown = false;
                multiTouch = false;
                removeCallbacks(longPressRunnable);
                CallbackBridge.mouseX = Math.round(lastX);
                CallbackBridge.mouseY = Math.round(lastY);
                if (!sdlGrabbing()) {
                    SDLActivity.onNativeMouse(0, MotionEvent.ACTION_MOVE, lastX, lastY, false);
                }
                postDelayed(longPressRunnable, LONG_PRESS_MS);
                return true;

            case MotionEvent.ACTION_POINTER_DOWN:
                multiTouch = true;
                removeCallbacks(longPressRunnable);
                if (rightButtonDown) {
                    SDLActivity.onNativeMouse(0, MotionEvent.ACTION_UP, lastX, lastY, sdlGrabbing());
                    rightButtonDown = false;
                }
                scrollAnchorY = e.getY();
                return true;

            case MotionEvent.ACTION_MOVE:
                if (multiTouch) {
                    float dyScroll = scrollAnchorY - e.getY();
                    scrollAnchorY = e.getY();
                    if (Math.abs(dyScroll) >= 1f) {
                        SDLActivity.onNativeMouse(0, MotionEvent.ACTION_SCROLL, 0f, dyScroll / 12f, false);
                    }
                    return true;
                }
                float x = e.getX();
                float y = e.getY();
                float dx = x - lastX;
                float dy = y - lastY;
                lastX = x;
                lastY = y;
                if (!moved && (Math.abs(x - downX) > TAP_SLOP || Math.abs(y - downY) > TAP_SLOP)) {
                    moved = true;
                    removeCallbacks(longPressRunnable);
                }
                if (sdlGrabbing()) {
                    if (dx != 0f || dy != 0f) {
                        SDLActivity.onNativeMouse(0, MotionEvent.ACTION_MOVE, dx, dy, true);
                    }
                } else {
                    CallbackBridge.mouseX = Math.round(x);
                    CallbackBridge.mouseY = Math.round(y);
                    SDLActivity.onNativeMouse(0, MotionEvent.ACTION_MOVE, x, y, false);
                }
                return true;

            case MotionEvent.ACTION_UP:
                removeCallbacks(longPressRunnable);
                if (rightButtonDown) {
                    SDLActivity.onNativeMouse(0, MotionEvent.ACTION_UP, e.getX(), e.getY(), sdlGrabbing());
                    rightButtonDown = false;
                } else if (!moved && !longPressFired && !multiTouch) {
                    SDLActivity.onNativeMouse(MotionEvent.BUTTON_PRIMARY,
                            MotionEvent.ACTION_DOWN, e.getX(), e.getY(), sdlGrabbing());
                    SDLActivity.onNativeMouse(0, MotionEvent.ACTION_UP, e.getX(), e.getY(), sdlGrabbing());
                }
                multiTouch = false;
                return true;

            case MotionEvent.ACTION_POINTER_UP:
                int remain = e.getActionIndex() == 0 ? 1 : 0;
                lastX = e.getX(remain);
                lastY = e.getY(remain);
                scrollAnchorY = lastY;
                return true;

            case MotionEvent.ACTION_CANCEL:
                removeCallbacks(longPressRunnable);
                if (rightButtonDown) {
                    SDLActivity.onNativeMouse(0, MotionEvent.ACTION_UP, lastX, lastY, sdlGrabbing());
                    rightButtonDown = false;
                }
                multiTouch = false;
                return true;

            default:
                return super.onTouchEvent(e);
        }
    }

    /**
     * SDL 相对鼠标模式无法从预编译的 libpojavexec 读取（26.x 不再走 GLFW 桥），
     * 物理触摸统一按 GUI 绝对定位处理；视角旋转由覆盖层的 look() 走相对事件。
     */
    private static boolean sdlGrabbing() {
        return false;
    }

    private void moveCursorTo(float viewX, float viewY) {
        int vw = getWidth();
        int vh = getHeight();
        float sx = (CallbackBridge.windowWidth > 0 && vw > 0)
                ? (float) CallbackBridge.windowWidth / vw : 1f;
        float sy = (CallbackBridge.windowHeight > 0 && vh > 0)
                ? (float) CallbackBridge.windowHeight / vh : 1f;
        CallbackBridge.sendCursorTo(viewX * sx, viewY * sy);
    }

    /**
     * 鼠标滚轮 / 手柄摇杆（部分设备会走 GenericMotionEvent）
     */
    @Override
    public boolean onGenericMotionEvent(MotionEvent event) {
        if (!surfaceReady) return super.onGenericMotionEvent(event);
        if (event.getSource() == InputSourceHelper.MOUSE_SOURCE
                && event.getActionMasked() == MotionEvent.ACTION_SCROLL) {
            float v = event.getAxisValue(MotionEvent.AXIS_VSCROLL);
            if (v != 0f) {
                if (PojavLauncher.sdlLaunch) {
                    SDLActivity.onNativeMouse(0, MotionEvent.ACTION_SCROLL, 0f, v, false);
                } else {
                    CallbackBridge.sendScroll(0d, v);
                }
                return true;
            }
        }
        return super.onGenericMotionEvent(event);
    }

    // ==================== 键盘 → GLFW ====================

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (!surfaceReady) return super.dispatchKeyEvent(event);
        int action = event.getAction();
        if (action != KeyEvent.ACTION_DOWN && action != KeyEvent.ACTION_UP) {
            return super.dispatchKeyEvent(event);
        }
        if (PojavLauncher.sdlLaunch) {
            boolean down = action == KeyEvent.ACTION_DOWN;
            if (down && event.getRepeatCount() > 0) return true;
            try {
                if (down) {
                    SDLActivity.onNativeKeyDown(event.getKeyCode());
                } else {
                    SDLActivity.onNativeKeyUp(event.getKeyCode());
                }
            } catch (Throwable t) {
                Log.w(TAG, "SDL 按键下发失败: " + t.getMessage());
            }
            return true;
        }
        int glfwKey = toGlfwKey(event.getKeyCode());
        if (glfwKey == 0) {
            return super.dispatchKeyEvent(event);
        }
        boolean down = action == KeyEvent.ACTION_DOWN;
        int mods = toGlfwMods(event);
        // 忽略系统自动重复，MC 自己处理长按
        if (down && event.getRepeatCount() > 0) return true;
        char ch = down ? (char) event.getUnicodeChar() : '\u0000';
        // Ctrl/Shift/Alt 组合键不产生字符输入
        if (down && (event.isCtrlPressed() || event.isAltPressed())) ch = '\u0000';
        CallbackBridge.sendKeycode(glfwKey, ch, 0, mods, down);
        return true;
    }

    private static int toGlfwMods(KeyEvent e) {
        int mods = 0;
        if (e.isShiftPressed()) mods |= 0x1;   // GLFW_MOD_SHIFT
        if (e.isCtrlPressed()) mods |= 0x2;    // GLFW_MOD_CONTROL
        if (e.isAltPressed()) mods |= 0x4;     // GLFW_MOD_ALT
        if (e.isMetaPressed()) mods |= 0x8;    // GLFW_MOD_SUPER
        return mods;
    }

    /**
     * Android KeyEvent 键码 → GLFW 键码。
     * 只覆盖 Minecraft 常用键，未列出的返回 0（不转发）。
     */
    private static int toGlfwKey(int keyCode) {
        switch (keyCode) {
            // 字母
            case KeyEvent.KEYCODE_A: return 65;
            case KeyEvent.KEYCODE_B: return 66;
            case KeyEvent.KEYCODE_C: return 67;
            case KeyEvent.KEYCODE_D: return 68;
            case KeyEvent.KEYCODE_E: return 69;
            case KeyEvent.KEYCODE_F: return 70;
            case KeyEvent.KEYCODE_G: return 71;
            case KeyEvent.KEYCODE_H: return 72;
            case KeyEvent.KEYCODE_I: return 73;
            case KeyEvent.KEYCODE_J: return 74;
            case KeyEvent.KEYCODE_K: return 75;
            case KeyEvent.KEYCODE_L: return 76;
            case KeyEvent.KEYCODE_M: return 77;
            case KeyEvent.KEYCODE_N: return 78;
            case KeyEvent.KEYCODE_O: return 79;
            case KeyEvent.KEYCODE_P: return 80;
            case KeyEvent.KEYCODE_Q: return 81;
            case KeyEvent.KEYCODE_R: return 82;
            case KeyEvent.KEYCODE_S: return 83;
            case KeyEvent.KEYCODE_T: return 84;
            case KeyEvent.KEYCODE_U: return 85;
            case KeyEvent.KEYCODE_V: return 86;
            case KeyEvent.KEYCODE_W: return 87;
            case KeyEvent.KEYCODE_X: return 88;
            case KeyEvent.KEYCODE_Y: return 89;
            case KeyEvent.KEYCODE_Z: return 90;
            // 数字
            case KeyEvent.KEYCODE_0: return 48;
            case KeyEvent.KEYCODE_1: return 49;
            case KeyEvent.KEYCODE_2: return 50;
            case KeyEvent.KEYCODE_3: return 51;
            case KeyEvent.KEYCODE_4: return 52;
            case KeyEvent.KEYCODE_5: return 53;
            case KeyEvent.KEYCODE_6: return 54;
            case KeyEvent.KEYCODE_7: return 55;
            case KeyEvent.KEYCODE_8: return 56;
            case KeyEvent.KEYCODE_9: return 57;
            // 符号
            case KeyEvent.KEYCODE_COMMA: return 44;
            case KeyEvent.KEYCODE_PERIOD: return 46;
            case KeyEvent.KEYCODE_MINUS: return 45;
            case KeyEvent.KEYCODE_EQUALS: return 61;
            case KeyEvent.KEYCODE_SLASH: return 47;
            case KeyEvent.KEYCODE_BACKSLASH: return 92;
            case KeyEvent.KEYCODE_SEMICOLON: return 59;
            case KeyEvent.KEYCODE_APOSTROPHE: return 39;
            case KeyEvent.KEYCODE_LEFT_BRACKET: return 91;
            case KeyEvent.KEYCODE_RIGHT_BRACKET: return 93;
            case KeyEvent.KEYCODE_GRAVE: return 96;
            // 功能键
            case KeyEvent.KEYCODE_SPACE: return 32;
            case KeyEvent.KEYCODE_ENTER: return 257;
            case KeyEvent.KEYCODE_TAB: return 258;
            case KeyEvent.KEYCODE_DEL: return 259;
            case KeyEvent.KEYCODE_ESCAPE: return 256;
            case KeyEvent.KEYCODE_FORWARD_DEL: return 261;
            case KeyEvent.KEYCODE_INSERT: return 260;
            case KeyEvent.KEYCODE_MOVE_HOME: return 268;
            case KeyEvent.KEYCODE_MOVE_END: return 269;
            case KeyEvent.KEYCODE_PAGE_UP: return 266;
            case KeyEvent.KEYCODE_PAGE_DOWN: return 267;
            // 方向键
            case KeyEvent.KEYCODE_DPAD_UP: return 265;
            case KeyEvent.KEYCODE_DPAD_DOWN: return 264;
            case KeyEvent.KEYCODE_DPAD_LEFT: return 263;
            case KeyEvent.KEYCODE_DPAD_RIGHT: return 262;
            // 修饰键
            case KeyEvent.KEYCODE_SHIFT_LEFT: return 340;
            case KeyEvent.KEYCODE_SHIFT_RIGHT: return 344;
            case KeyEvent.KEYCODE_CTRL_LEFT: return 341;
            case KeyEvent.KEYCODE_CTRL_RIGHT: return 345;
            case KeyEvent.KEYCODE_ALT_LEFT: return 342;
            case KeyEvent.KEYCODE_ALT_RIGHT: return 346;
            // F1-F12
            case KeyEvent.KEYCODE_F1: return 290;
            case KeyEvent.KEYCODE_F2: return 291;
            case KeyEvent.KEYCODE_F3: return 292;
            case KeyEvent.KEYCODE_F4: return 293;
            case KeyEvent.KEYCODE_F5: return 294;
            case KeyEvent.KEYCODE_F6: return 295;
            case KeyEvent.KEYCODE_F7: return 296;
            case KeyEvent.KEYCODE_F8: return 297;
            case KeyEvent.KEYCODE_F9: return 298;
            case KeyEvent.KEYCODE_F10: return 299;
            case KeyEvent.KEYCODE_F11: return 300;
            case KeyEvent.KEYCODE_F12: return 301;
            default: return 0;
        }
    }

    /** InputDevice.SOURCE_MOUSE 的常量副本，避免额外 import */
    private static final class InputSourceHelper {
        static final int MOUSE_SOURCE = 0x00002000; // InputDevice.SOURCE_MOUSE
    }
}