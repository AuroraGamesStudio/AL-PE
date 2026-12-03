package net.kdt.pojavlaunch;

import android.content.ClipData;
import android.content.ClipboardManager;
import android.util.Log;

import androidx.annotation.Keep;

/**
 * AWT 桥兼容 shim。
 *
 * <p>{@code libpojavexec_awt.so} 的 JNI_OnLoad 会执行
 * {@code FindClass("net/kdt/pojavlaunch/MainActivity")} 并缓存
 * {@code GetStaticMethodID(..., "SetBounds", "(IIIII)V")}。
 * 本工程的真实 Activity 在 {@code com.aurorastudio.allaylauncher.MainActivity}，
 * 若不提供该 FQN 的类，FindClass 失败会留下 pending exception，
 * 随后的 NewGlobalRef 触发 ART 的 JNI abort（SIGABRT）直接崩溃。
 *
 * <p>本类只作为 JNI 契约占位，不会被启动，也不参与 UI。
 */
@Keep
public final class MainActivity {

    private static final String TAG = "PojavAWT";

    private MainActivity() {
    }

    /** 由 AWT 桥调用，用于同步 AWT 窗口位置与尺寸。 */
    @Keep
    public static void SetBounds(int x, int y, int width, int height, int screen) {
        Log.i(TAG, "SetBounds x=" + x + " y=" + y + " w=" + width + " h=" + height + " screen=" + screen);
    }

    /** AWT 桥在 JNI_OnLoad 里会缓存该静态方法，缺少会导致 JNI abort。 */
    @Keep
    public static void openLink(String url) {
        com.aurorastudio.allaylauncher.MainActivity.openLink(url);
    }

    /** 打开本地路径（AWT 桌面 peer 使用），这里退化为普通链接处理。 */
    @Keep
    public static void openPath(String path) {
        Log.i(TAG, "openPath " + path);
        com.aurorastudio.allaylauncher.MainActivity.openLink(path);
    }

    /** AWT 桥要求：请求同步系统剪贴板内容。 */
    @Keep
    public static void querySystemClipboard() {
        Log.i(TAG, "querySystemClipboard");
    }

    /** AWT 桥要求：把文本写入系统剪贴板（参数为 类型 / 内容）。 */
    @Keep
    public static void putClipboardData(String type, String data) {
        try {
            ClipboardManager cm = com.aurorastudio.allaylauncher.MainActivity.GLOBAL_CLIPBOARD;
            if (cm != null) cm.setPrimaryClip(ClipData.newPlainText(
                    type == null ? "Allay" : type, data == null ? "" : data));
        } catch (Throwable t) {
            Log.w(TAG, "putClipboardData 失败: " + t);
        }
    }
}
