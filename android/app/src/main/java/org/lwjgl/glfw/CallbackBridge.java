package org.lwjgl.glfw;

import android.content.ClipData;
import android.content.ClipDescription;
import android.util.Log;

import androidx.annotation.Keep;

import com.aurorastudio.allaylauncher.GrabListener;
import com.aurorastudio.allaylauncher.MainActivity;

import java.util.ArrayList;

import dalvik.annotation.optimization.CriticalNative;

/**
 * libpojavexec.so 的 Java 侧契约实现（v3 直连输入桥）。
 *
 * 注意：本类必须由 APK dex 提供，绝不能被 assets 中的
 * lwjgl-glfw-classes.jar 覆盖——.so 通过 FindClass("org/lwjgl/glfw/CallbackBridge")
 * 在 ART 侧查找这个类，然后注册/绑定下列 native 方法。
 */
@Keep
public class CallbackBridge {

    private static final String TAG = "CallbackBridge";

    public static final int CLIPBOARD_COPY = 2000;
    public static final int CLIPBOARD_PASTE = 2001;
    public static final int CLIPBOARD_OPEN = 2002;

    private static boolean isGrabbing = false;
    private static final ArrayList<GrabListener> grabListeners = new ArrayList<>();

    public static volatile int windowWidth, windowHeight;

    // ── 供 .so 回调的静态方法 ──────────────────────────────────

    /**
     * 剪贴板 / 外链回调，签名必须为 (ILjava/lang/String;)Ljava/lang/String;
     */
    @Keep
    public static String accessAndroidClipboard(int type, String copy) {
        try {
            if (MainActivity.GLOBAL_CLIPBOARD == null) return "";
            switch (type) {
                case CLIPBOARD_COPY:
                    MainActivity.GLOBAL_CLIPBOARD.setPrimaryClip(
                            ClipData.newPlainText("Copy", copy == null ? "" : copy));
                    return null;
                case CLIPBOARD_PASTE: {
                    if (!MainActivity.GLOBAL_CLIPBOARD.hasPrimaryClip()) return "";
                    ClipDescription desc = MainActivity.GLOBAL_CLIPBOARD.getPrimaryClipDescription();
                    if (desc != null && !desc.hasMimeType(ClipDescription.MIMETYPE_TEXT_PLAIN)) return "";
                    ClipData clip = MainActivity.GLOBAL_CLIPBOARD.getPrimaryClip();
                    if (clip == null || clip.getItemCount() == 0) return "";
                    CharSequence text = clip.getItemAt(0).getText();
                    return text == null ? "" : text.toString();
                }
                case CLIPBOARD_OPEN:
                    MainActivity.openLink(copy);
                    return null;
                default:
                    return null;
            }
        } catch (Throwable t) {
            Log.e(TAG, "accessAndroidClipboard 失败", t);
            return "";
        }
    }

    /**
     * 鼠标锁定状态变化，签名必须为 (Z)V
     */
    @Keep
    public static void onGrabStateChanged(final boolean grabbing) {
        isGrabbing = grabbing;
        synchronized (grabListeners) {
            for (GrabListener g : grabListeners) {
                try {
                    g.onGrabState(grabbing);
                } catch (Throwable ignored) {
                }
            }
        }
    }

    /**
     * 直连输入启用，签名必须为 ()V
     */
    @Keep
    public static void onDirectInputEnable() {
        Log.i(TAG, "onDirectInputEnable");
    }

    // ── 状态 ──────────────────────────────────────────────────

    public static boolean isGrabbing() {
        return isGrabbing;
    }

    public static void addGrabListener(GrabListener listener) {
        synchronized (grabListeners) {
            grabListeners.add(listener);
            try {
                listener.onGrabState(isGrabbing);
            } catch (Throwable ignored) {
            }
        }
    }

    public static void removeGrabListener(GrabListener listener) {
        synchronized (grabListeners) {
            grabListeners.remove(listener);
        }
    }

    // ── 输入下发（供后续软键盘 / 触摸控件调用）──────────────

    /**
     * 鼠标位置。glfwstub 的 nativeSendCursorPos 接收的是**绝对坐标**，
     * 因此先把传入的相对位移累加进来，并收敛到窗口范围内。
     */
    public static volatile int mouseX, mouseY;

    public static void sendCursorPos(float x, float y) {
        int nx = mouseX + Math.round(x);
        int ny = mouseY + Math.round(y);
        if (windowWidth > 0) nx = Math.max(0, Math.min(nx, windowWidth));
        if (windowHeight > 0) ny = Math.max(0, Math.min(ny, windowHeight));
        mouseX = nx;
        mouseY = ny;
        nativeSendCursorPos(mouseX, mouseY);
    }

    /** MC 通过 glfwSetCursorPos 把光标居中时同步内部状态 */
    public static void setCursorPos(int x, int y) {
        mouseX = x;
        mouseY = y;
    }

    /**
     * 把光标直接定位到绝对坐标。
     * Minecraft 的 GUI（非锁定状态）直接用 GLFW 光标绝对位置做命中判定，
     * 所以点击前必须先把光标移到触点，否则会点在旧位置上。
     */
    public static void sendCursorTo(float x, float y) {
        int nx = Math.round(x);
        int ny = Math.round(y);
        if (windowWidth > 0) nx = Math.max(0, Math.min(nx, windowWidth));
        if (windowHeight > 0) ny = Math.max(0, Math.min(ny, windowHeight));
        mouseX = nx;
        mouseY = ny;
        nativeSendCursorPos(mouseX, mouseY);
    }

    public static void sendKeycode(int keycode, char keychar, int scancode, int modifiers, boolean isDown) {
        if (keycode != 0) nativeSendKey(keycode, scancode, isDown ? 1 : 0, modifiers);
        if (isDown && keychar != '\u0000') {
            nativeSendCharMods(keychar, modifiers);
            nativeSendChar(keychar);
        }
    }

    public static void sendChar(char keychar, int modifiers) {
        nativeSendCharMods(keychar, modifiers);
        nativeSendChar(keychar);
    }

    public static void sendKeyPress(int keyCode, int scancode, int modifiers, boolean status) {
        sendKeycode(keyCode, '\u0000', scancode, modifiers, status);
    }

    public static void sendMouseKeycode(int button, int modifiers, boolean isDown) {
        nativeSendMouseButton(button, isDown ? 1 : 0, modifiers);
    }

    public static void sendMouseButton(int button, boolean status) {
        sendMouseKeycode(button, 0, status);
    }

    public static void sendScroll(double xoffset, double yoffset) {
        nativeSendScroll(xoffset, yoffset);
    }

    public static void sendUpdateWindowSize(int w, int h) {
        windowWidth = w;
        windowHeight = h;
        nativeSendScreenSize(w, h);
    }

    // ── native 方法：必须与 libpojavexec.so 的注册表逐一对齐 ──

    @Keep
    @CriticalNative
    public static native void nativeSetUseInputStackQueue(boolean useInputStackQueue);

    @Keep
    @CriticalNative
    public static native boolean nativeSendChar(char codepoint);

    @Keep
    @CriticalNative
    public static native boolean nativeSendCharMods(char codepoint, int mods);

    @Keep
    @CriticalNative
    public static native void nativeSendKey(int key, int scancode, int action, int mods);

    @Keep
    @CriticalNative
    public static native void nativeSendCursorPos(float x, float y);

    @Keep
    @CriticalNative
    public static native void nativeSendMouseButton(int button, int action, int mods);

    @Keep
    @CriticalNative
    public static native void nativeSendScroll(double xoffset, double yoffset);

    @Keep
    @CriticalNative
    public static native void nativeSendScreenSize(int width, int height);

    @Keep
    public static native void nativeSetWindowAttrib(int attrib, int value);

    @Keep
    public static native boolean nativeSetInputReady(boolean inputReady);

    @Keep
    public static native String nativeClipboard(int action, byte[] copySrc);

    @Keep
    public static native void nativeSetGrabbing(boolean grabbing);
}
