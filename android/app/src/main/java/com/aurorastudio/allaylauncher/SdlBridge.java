package com.aurorastudio.allaylauncher;

import android.app.Activity;
import android.util.Log;
import android.view.Surface;
import android.view.ViewGroup;

import org.libsdl.app.SDL;
import org.libsdl.app.SDLActivity;
import org.libsdl.app.SDLSurface;

import java.lang.ref.WeakReference;

/**
 * SDL3 启动器侧集成。
 *
 * MC 26.x（LWJGL 3.4 / SDL）不再使用 GLFW，窗口与 GL 上下文全部由 SDL3 创建。
 * SDL 的 Android 后端要求启动器先把 Activity、Surface 与 JNI 桥接好，
 * 游戏 JVM 里的 SDL_Init 才能正常工作：
 *
 * 1. 在 Android 运行时（Dalvik/ART）中加载 libSDL3.so，使其 JNI_OnLoad 绑定到
 *    启动器 VM，SDL native 回调才能找到 SDLActivity 等 Java 类；
 * 2. 调用 SDL.setupJNI() 注册 SDL 的 Java 桥；
 * 3. 把游戏 SurfaceView 的 Surface 注册给 SDL（渲染到同一个 Surface）。
 *
 * 这些原本由 ZL2 的 CallbackBridge.nativeNotifyLauncher(SDL, INIT) 在游戏调用
 * SDL_Init 时触发；本项目沿用 Pojav 预编译的 libpojavexec，没有该符号，
 * 因此在游戏 JVM 启动前由启动器主动完成同样的初始化。
 */
public final class SdlBridge {

    private static final String TAG = "SdlBridge";

    private static volatile boolean sdlEnabled = false;
    private static volatile boolean jniReady = false;
    private static SDLSurface sdlSurface;
    private static WeakReference<Activity> activityRef;

    static {
        // 必须在加载 SDL3 之前安装 dlsym 钩子：
        // 1) 隔离游戏 JVM 里的 SDL JNI_OnLoad；
        // 2) 接管窗口创建/销毁（Android 单窗口 + RenderPearl 隐藏工具窗口）；
        // 3) 注入 EGL 兼容代理与 glShaderSource 转储。
        try {
            System.loadLibrary("sdlhook");
            nativeInstall();
        } catch (Throwable t) {
            Log.w(TAG, "native hook 初始化失败: " + t.getMessage());
        }
    }

    private SdlBridge() {
    }

    /** 由 libsdlhook.so 提供，幂等 */
    public static native void nativeInstall();

    /** 向 SDL 事件队列推送 SDL_EVENT_QUIT，让 MC 走保存并退出流程 */
    public static native boolean nativeRequestQuit();

    /** 查询 SDL 是否处于相对鼠标模式（MC 进入世界后抓取鼠标时为 true） */
    public static native boolean nativeIsMouseCaptured();

    public static boolean isMouseCaptured() {
        try {
            return nativeIsMouseCaptured();
        } catch (Throwable t) {
            return false;
        }
    }

    /**
     * 请求游戏正常退出（保存世界后关闭）。
     *
     * @return true 表示已投递退出事件，调用方应等待 JVM 自行结束；
     *         false 表示 SDL 尚未就绪，只能强制结束进程。
     */
    public static boolean requestGracefulQuit() {
        try {
            return nativeRequestQuit();
        } catch (Throwable t) {
            Log.w(TAG, "requestGracefulQuit 失败: " + t.getMessage());
            return false;
        }
    }

    /** 触发本类静态初始化，确保 native 钩子在游戏 JVM 启动前装好 */
    public static void ensureHooks() {
    }

    public static boolean isEnabled() {
        return sdlEnabled;
    }

    public static boolean isSdlRenderActive() {
        return sdlEnabled;
    }

    public static synchronized void setupJNI() {
        if (jniReady) return;
        SDL.setupJNI();
        jniReady = true;
        Log.i(TAG, "SDL JNI setup done");
    }

    /**
     * 在 SurfaceView 创建好之后把 Surface 交给 SDL。
     * 必须在游戏 JVM 执行 SDL_Init 之前调用。
     */
    public static synchronized void prepareSurface(Activity activity, Surface surface,
                                                   ViewGroup layout, int width, int height) {
        if (surface == null || !surface.isValid()) {
            Log.w(TAG, "prepareSurface: invalid surface");
            return;
        }
        activityRef = new WeakReference<>(activity);
        try {
            if (!jniReady) {
                System.loadLibrary("SDL3");
                SDL.initialize();
                SDL.setContext(activity);
                setupJNI();
            }
            if (sdlSurface == null) {
                sdlSurface = new SDLSurface(activity);
                sdlEnabled = true;
                SDLActivity.externalInitialize(sdlSurface, layout, surface);
            } else {
                sdlEnabled = true;
                SDLSurface.setNativeSurface(surface);
            }
            sdlSurface.surfaceChanged();
            if (width > 0 && height > 0) {
                sdlSurface.nativeResize(width, height);
            }
            Log.i(TAG, "SDL surface prepared " + width + "x" + height);
        } catch (Throwable t) {
            Log.e(TAG, "prepareSurface 失败", t);
        }
    }

    public static void resize(int width, int height) {
        SDLSurface surface = sdlSurface;
        if (surface != null && width > 0 && height > 0) {
            try {
                surface.nativeResize(width, height);
            } catch (Throwable t) {
                Log.w(TAG, "resize 失败: " + t.getMessage());
            }
        }
    }

    public static synchronized void reset() {
        sdlEnabled = false;
        jniReady = false;
        sdlSurface = null;
        activityRef = null;
        SDLSurface.clearNativeSurface();
        try {
            SDL.initialize();
        } catch (Throwable ignored) {
        }
    }

    // ── SdlImeController 需要的兼容接口 ─────────────────────────

    /** SDL native 文本输入通道由游戏侧控制，这里不强行激活 */
    public static boolean setNativeTextInputActive(boolean active) {
        return false;
    }

    public static boolean isNativeTextInputActive() {
        return false;
    }

    public static boolean getSdlImeAutoShowEnabled() {
        return true;
    }

    /** ZL2 用于让 Compose 控件层重新取得焦点；WebView 覆盖层无需处理 */
    public static void requestComposeFocus() {
    }
}
