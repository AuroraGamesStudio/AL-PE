package net.kdt.pojavlaunch.utils;

import android.content.Context;
import android.util.Log;

import java.io.File;
import java.util.ArrayList;

/**
 * JRE 加载与桥接工具。
 * native 方法全部由 libpojavexec.so / libpojavexec_awt.so / libexithook.so 提供，
 * 类名与包名必须保持与原生库中的 JNI 符号一致。
 */
public class JREUtils {
    private static final String TAG = "JREUtils";

    public static String LD_LIBRARY_PATH;
    public static String jvmLibraryPath;
    /** JRE 内 lib 子目录，如 lib/amd64、lib/aarch64、lib/i386 */
    public static String DIRNAME_HOME_JRE = "lib";

    private JREUtils() {}

    public static String findInLdLibPath(String libName) {
        String ldPath = System.getenv("LD_LIBRARY_PATH");
        if (ldPath == null) {
            return libName;
        }
        for (String libPath : ldPath.split(":")) {
            File f = new File(libPath, libName);
            if (f.exists() && f.isFile()) {
                return f.getAbsolutePath();
            }
        }
        return libName;
    }

    public static ArrayList<File> locateLibs(File path) {
        ArrayList<File> returnValue = new ArrayList<>();
        File[] list = path.listFiles();
        if (list != null) {
            for (File f : list) {
                if (f.isFile() && f.getName().endsWith(".so")) {
                    returnValue.add(f);
                } else if (f.isDirectory()) {
                    returnValue.addAll(locateLibs(f));
                }
            }
        }
        return returnValue;
    }

    /**
     * 逐项 dlopen，把 JRE 的关键原生库预加载进进程。
     * Pojav 通过这种方式绕过 Android 对 exec 的限制，让 JVM 在进程内启动。
     *
     * 注意：Android 上 {@code System.getenv("LD_LIBRARY_PATH")} 返回 null，
     * 因此这里全部改用 jreHome 下的绝对路径 dlopen；且 jreHome 必须位于
     * App 私有目录（/data/data/<pkg>），否则 linker namespace 会拒绝加载。
     */
    public static void initJavaRuntime(String jreHome) {
        File home = new File(jreHome);
        File libDir = new File(home, "lib");
        File serverDir = new File(libDir, "server");

        // libjli.so 的位置随构建而异（lib/、lib/jli/、bin/）
        dlopenFirst(
                new File(libDir, "libjli.so"),
                new File(libDir, "jli/libjli.so"),
                new File(home, "bin/libjli.so"));
        // libjvm.so 在 lib/server 下
        dlopenFirst(new File(serverDir, "libjvm.so"), new File(libDir, "libjvm.so"));

        for (String name : new String[]{"libverify.so", "libjava.so", "libnet.so", "libnio.so",
                "libawt.so", "libawt_headless.so", "libfreetype.so", "libfontmanager.so",
                "libjawt.so", "liblcms.so", "libjavajpeg.so", "libjimage.so",
                "libzip.so", "libjsig.so"}) {
            dlopenFirst(new File(libDir, name), new File(serverDir, name));
        }

        // 其余 JRE 原生库逐个预加载，失败不阻断（例如 libj2pkcs11 依赖系统 p11-kit）
        int ok = 0, fail = 0;
        for (File f : locateLibs(libDir)) {
            if (dlopen(f.getAbsolutePath())) ok++;
            else fail++;
        }
        Log.i(TAG, "JRE 原生库预加载完成: 成功 " + ok + " 个, 失败 " + fail + " 个");
    }

    /** 依次尝试多个候选路径，第一个 dlopen 成功即返回 */
    private static boolean dlopenFirst(File... candidates) {
        for (File f : candidates) {
            if (f == null || !f.isFile()) continue;
            if (dlopen(f.getAbsolutePath())) {
                Log.i(TAG, "已加载 " + f.getName());
                return true;
            }
            Log.w(TAG, "dlopen 失败: " + f.getAbsolutePath());
        }
        return false;
    }

    /** 删除列表中所有以给定前缀开头的参数 */
    public static void purgeArg(java.util.List<String> argList, String argStart) {
        java.util.Iterator<String> it = argList.iterator();
        while (it.hasNext()) {
            if (it.next().startsWith(argStart)) it.remove();
        }
    }

    public static native int chdir(String path);

    public static native boolean dlopen(String libPath);

    public static native int executeBinary(String[] args, String cwd, String[] envp);

    public static native void setLdLibraryPath(String ldLibraryPath);

    public static native void setupBridgeWindow(Object surface);

    public static native void releaseBridgeWindow();

    public static native void setupBridgeSurfaceAWT(Object surface);

    public static native void setupExitMethod(Context context);

    public static native void initializeHooks();

    public static native int[] renderAWTScreenFrame();

    static {
        System.loadLibrary("exithook");
        System.loadLibrary("pojavexec");
        System.loadLibrary("pojavexec_awt");
    }
}
