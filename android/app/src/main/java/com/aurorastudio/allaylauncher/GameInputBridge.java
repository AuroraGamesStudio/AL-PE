package com.aurorastudio.allaylauncher;

import android.util.Log;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.webkit.JavascriptInterface;

import org.libsdl.app.SDLActivity;
import org.lwjgl.glfw.CallbackBridge;

/**
 * 游戏内控件层（control.html）的输入桥。
 *
 * 与 JsBridge 不同，这里全部是同步方法：控件层每次触摸/拖动都要立刻
 * 塞进 glfwstub 的输入队列，走 Promise 回调会产生明显延迟。
 *
 * 本对象注册到 controlView 的 JS 接口名 "GameInput"。
 */
public class GameInputBridge {

    private static final String TAG = "GameInput";

    private final GameActivity activity;

    public GameInputBridge(GameActivity activity) {
        this.activity = activity;
    }

    @JavascriptInterface
    public void key(int code, boolean down) {
        try {
            if (PojavLauncher.sdlLaunch) {
                int androidKey = glfwToAndroidKey(code);
                if (androidKey == 0) return;
                if (down) SDLActivity.onNativeKeyDown(androidKey);
                else SDLActivity.onNativeKeyUp(androidKey);
                return;
            }
            CallbackBridge.sendKeyPress(code, 0, 0, down);
        } catch (Throwable t) {
            Log.w(TAG, "key 失败: " + t.getMessage());
        }
    }

    @JavascriptInterface
    public void mouse(int button, boolean down) {
        try {
            if (PojavLauncher.sdlLaunch) {
                int sdlButton = glfwToAndroidButton(button);
                int action = down ? MotionEvent.ACTION_DOWN : MotionEvent.ACTION_UP;
                SDLActivity.onNativeMouse(down ? sdlButton : 0, action,
                        CallbackBridge.mouseX, CallbackBridge.mouseY, false);
                return;
            }
            CallbackBridge.sendMouseButton(button, down);
        } catch (Throwable t) {
            Log.w(TAG, "mouse 失败: " + t.getMessage());
        }
    }

    /** nx / ny 为 0..1 归一化坐标 */
    @JavascriptInterface
    public void cursorTo(float nx, float ny) {
        try {
            int w = CallbackBridge.windowWidth;
            int h = CallbackBridge.windowHeight;
            if (w <= 0 || h <= 0) return;
            if (PojavLauncher.sdlLaunch) {
                float x = nx * w;
                float y = ny * h;
                CallbackBridge.mouseX = Math.round(x);
                CallbackBridge.mouseY = Math.round(y);
                SDLActivity.onNativeMouse(0, MotionEvent.ACTION_MOVE, x, y, false);
                return;
            }
            CallbackBridge.sendCursorTo(nx * w, ny * h);
        } catch (Throwable t) {
            Log.w(TAG, "cursorTo 失败: " + t.getMessage());
        }
    }

    /** 视角相对位移（游戏窗口像素） */
    @JavascriptInterface
    public void look(float dx, float dy) {
        try {
            if (PojavLauncher.sdlLaunch) {
                SDLActivity.onNativeMouse(0, MotionEvent.ACTION_MOVE, dx, dy, true);
                return;
            }
            CallbackBridge.sendCursorPos(dx, dy);
        } catch (Throwable t) {
            Log.w(TAG, "look 失败: " + t.getMessage());
        }
    }

    @JavascriptInterface
    public void scroll(float dy) {
        try {
            if (PojavLauncher.sdlLaunch) {
                SDLActivity.onNativeMouse(0, MotionEvent.ACTION_SCROLL, 0f, dy, false);
                return;
            }
            CallbackBridge.sendScroll(0d, dy);
        } catch (Throwable t) {
            Log.w(TAG, "scroll 失败: " + t.getMessage());
        }
    }

    @JavascriptInterface
    public boolean isGrabbing() {
        try {
            if (PojavLauncher.sdlLaunch) {
                // SDL 路径没有初始化 Pojav 的 glfwstub，CallbackBridge.isGrabbing()
                // 永远是 false；改用 SDL 相对鼠标模式判断是否处于游戏中。
                return SdlBridge.isMouseCaptured();
            }
            return CallbackBridge.isGrabbing();
        } catch (Throwable t) {
            return false;
        }
    }

    /** 文本输入（聊天等），cp 为 Unicode 码点 */
    @JavascriptInterface
    public void charInput(int cp) {
        try {
            if (PojavLauncher.sdlLaunch) {
                SDLActivity.onNativeTextInput(String.valueOf((char) cp));
                return;
            }
            CallbackBridge.sendChar((char) cp, 0);
        } catch (Throwable t) {
            Log.w(TAG, "charInput 失败: " + t.getMessage());
        }
    }

    /** GLFW 鼠标键 → Android MotionEvent 按键位（左 / 右 / 中） */
    private static int glfwToAndroidButton(int glfw) {
        switch (glfw) {
            case 0: return MotionEvent.BUTTON_PRIMARY;
            case 1: return MotionEvent.BUTTON_SECONDARY;
            case 2: return MotionEvent.BUTTON_TERTIARY;
            default: return 0;
        }
    }

    /** 控件层使用 GLFW 键码，SDL 的 Android 后端按 Android KeyEvent 键码接收 */
    private static int glfwToAndroidKey(int glfw) {
        if (glfw >= 65 && glfw <= 90) return KeyEvent.KEYCODE_A + (glfw - 65);
        if (glfw >= 48 && glfw <= 57) return KeyEvent.KEYCODE_0 + (glfw - 48);
        if (glfw >= 290 && glfw <= 301) return KeyEvent.KEYCODE_F1 + (glfw - 290);
        switch (glfw) {
            case 32: return KeyEvent.KEYCODE_SPACE;
            case 257: return KeyEvent.KEYCODE_ENTER;
            case 258: return KeyEvent.KEYCODE_TAB;
            case 259: return KeyEvent.KEYCODE_DEL;
            case 261: return KeyEvent.KEYCODE_FORWARD_DEL;
            case 260: return KeyEvent.KEYCODE_INSERT;
            case 256: return KeyEvent.KEYCODE_ESCAPE;
            case 262: return KeyEvent.KEYCODE_DPAD_RIGHT;
            case 263: return KeyEvent.KEYCODE_DPAD_LEFT;
            case 264: return KeyEvent.KEYCODE_DPAD_DOWN;
            case 265: return KeyEvent.KEYCODE_DPAD_UP;
            case 266: return KeyEvent.KEYCODE_PAGE_UP;
            case 267: return KeyEvent.KEYCODE_PAGE_DOWN;
            case 268: return KeyEvent.KEYCODE_MOVE_HOME;
            case 269: return KeyEvent.KEYCODE_MOVE_END;
            case 340: return KeyEvent.KEYCODE_SHIFT_LEFT;
            case 344: return KeyEvent.KEYCODE_SHIFT_RIGHT;
            case 341: return KeyEvent.KEYCODE_CTRL_LEFT;
            case 345: return KeyEvent.KEYCODE_CTRL_RIGHT;
            case 342: return KeyEvent.KEYCODE_ALT_LEFT;
            case 346: return KeyEvent.KEYCODE_ALT_RIGHT;
            case 44: return KeyEvent.KEYCODE_COMMA;
            case 46: return KeyEvent.KEYCODE_PERIOD;
            case 45: return KeyEvent.KEYCODE_MINUS;
            case 61: return KeyEvent.KEYCODE_EQUALS;
            case 47: return KeyEvent.KEYCODE_SLASH;
            case 92: return KeyEvent.KEYCODE_BACKSLASH;
            case 59: return KeyEvent.KEYCODE_SEMICOLON;
            case 39: return KeyEvent.KEYCODE_APOSTROPHE;
            case 91: return KeyEvent.KEYCODE_LEFT_BRACKET;
            case 93: return KeyEvent.KEYCODE_RIGHT_BRACKET;
            case 96: return KeyEvent.KEYCODE_GRAVE;
            default: return 0;
        }
    }

    @JavascriptInterface
    public void setTextInputMode(boolean on) {
        activity.setTextInputMode(on);
    }

    @JavascriptInterface
    public void showKeyboard(boolean show) {
        activity.runOnUiThread(() -> activity.showOverlayKeyboard(show));
    }

    @JavascriptInterface
    public void exitGame() {
        activity.runOnUiThread(activity::stopGameFromOverlay);
    }

    /** 切回启动器（游戏在后台继续运行）并打开联机面板 */
    @JavascriptInterface
    public void openLauncher() {
        activity.runOnUiThread(activity::openLauncherPanel);
    }
}
