package com.aurorastudio.allaylauncher;

import android.content.Context;
import android.content.res.AssetManager;
import android.util.Log;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/**
 * LWJGL 3.4.1 运行时（含 SDL 绑定）的资产安装与版本识别。
 *
 * MC 26.x 改用 LWJGL 3.4 + SDL 创建窗口，版本 json 里的 lwjgl 3.4.3 jar
 * 无法直接用在 Android 上（原生库与 Pojav 的 3.3.3 桩不兼容）。这里内置
 * ZL2 编译好的 LWJGL 3.4.1 合并运行时与 Android natives：
 *
 *   assets/lwjgl/3.4.1/*.jar
 *   assets/lwjgl/3.4.1/natives/<abi>/*.so
 *
 * 首次启动时解压到私有目录（linker 只允许 dlopen /data/data/<pkg> 下的 .so），
 * 之后通过 -Dorg.lwjgl.librarypath 指向该目录。
 */
public final class LwjglRuntime {

    private static final String TAG = "LwjglRuntime";

    public static final String VERSION = "3.4.1";
    /** 资产内容版本：内置文件有变化时递增，触发重新解压 */
    private static final String INSTALL_TAG = "3.4.1-allay-9";

    private static final String[] JAR_ORDER = {
            "lwjgl.jar",
            "lwjgl-3.4.1-merged-modules.jar"
    };

    private LwjglRuntime() {
    }

    public static File getRootDir(Context context) {
        return new File(context.getFilesDir(), "lwjgl/" + VERSION);
    }

    public static File getNativesDir(Context context) {
        return new File(getRootDir(context), "natives/" + ComponentManager.getAbi());
    }

    /** 判定版本是否使用 SDL 窗口系统（26.x 起） */
    public static boolean usesSdl(JsonObject version) {
        if (!version.has("libraries") || !version.get("libraries").isJsonArray()) return false;
        for (JsonElement el : version.getAsJsonArray("libraries")) {
            if (!el.isJsonObject()) continue;
            JsonObject lib = el.getAsJsonObject();
            if (!lib.has("name")) continue;
            String name = lib.get("name").getAsString();
            if (name.startsWith("org.lwjgl:lwjgl-sdl:")) return true;
        }
        return false;
    }

    /**
     * 确保运行时已解压到私有目录。可在任意线程调用。
     */
    public static synchronized boolean ensureInstalled(Context context) {
        File root = getRootDir(context);
        File marker = new File(root, ".installed");
        File natives = getNativesDir(context);
        if (marker.isFile() && marker.lastModified() > 0
                && new File(root, "lwjgl.jar").isFile()
                && natives.isDirectory() && listSo(natives).size() > 0) {
            String tag = readText(marker);
            if (INSTALL_TAG.equals(tag)) return true;
        }
        Log.i(TAG, "解压 LWJGL " + VERSION + " 运行时: " + root);
        try {
            // 清理旧内容，避免 ABIs / 旧版本残留
            deleteRecursively(root);
            if (!root.exists() && !root.mkdirs()) {
                Log.e(TAG, "无法创建目录 " + root);
                return false;
            }
            AssetManager assets = context.getAssets();
            copyAssetTree(assets, "lwjgl/" + VERSION, root);
            writeText(marker, INSTALL_TAG);
            File abiNatives = getNativesDir(context);
            int count = listSo(abiNatives).size();
            Log.i(TAG, "LWJGL 运行时安装完成，native 数量=" + count);
            return count > 0;
        } catch (Throwable t) {
            Log.e(TAG, "解压 LWJGL 运行时失败", t);
            return false;
        }
    }

    /** classpath 顺序：核心 jar -> 合并模块 jar -> 其余模块 */
    public static List<String> getJarPaths(Context context) {
        List<String> result = new ArrayList<>();
        File root = getRootDir(context);
        for (String name : JAR_ORDER) {
            File f = new File(root, name);
            if (f.isFile()) result.add(f.getAbsolutePath());
        }
        File[] files = root.listFiles();
        if (files != null) {
            Arrays.sort(files, (a, b) -> a.getName().compareTo(b.getName()));
            for (File f : files) {
                if (!f.isFile() || !f.getName().endsWith(".jar")) continue;
                if (f.getName().startsWith("lwjgl-lwjglx")) continue; // 仅 LWJGL2 桥接需要
                if (result.contains(f.getAbsolutePath())) continue;
                result.add(f.getAbsolutePath());
            }
        }
        return result;
    }

    private static List<File> listSo(File dir) {
        List<File> out = new ArrayList<>();
        File[] files = dir.listFiles();
        if (files == null) return out;
        for (File f : files) {
            if (f.isFile() && f.getName().endsWith(".so")) out.add(f);
        }
        return out;
    }

    private static void copyAssetTree(AssetManager assets, String assetPath, File target)
            throws IOException {
        String[] children = assets.list(assetPath);
        if (children == null || children.length == 0) {
            // 文件：复制
            target.getParentFile().mkdirs();
            try (InputStream in = assets.open(assetPath);
                 OutputStream out = new FileOutputStream(target)) {
                byte[] buf = new byte[65536];
                int n;
                while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
            }
            return;
        }
        if (!target.exists() && !target.mkdirs() && !target.isDirectory()) {
            throw new IOException("无法创建目录 " + target);
        }
        for (String child : children) {
            copyAssetTree(assets, assetPath + "/" + child, new File(target, child));
        }
    }

    private static void deleteRecursively(File file) {
        if (!file.exists()) return;
        if (file.isDirectory()) {
            File[] kids = file.listFiles();
            if (kids != null) {
                for (File kid : kids) deleteRecursively(kid);
            }
        }
        //noinspection ResultOfMethodCallIgnored
        file.delete();
    }

    private static String readText(File file) {
        try (InputStream in = new java.io.FileInputStream(file)) {
            byte[] buf = new byte[(int) Math.min(file.length(), 4096)];
            int n = in.read(buf);
            return n > 0 ? new String(buf, 0, n, "UTF-8") : "";
        } catch (Throwable t) {
            return "";
        }
    }

    private static void writeText(File file, String text) throws IOException {
        try (OutputStream out = new FileOutputStream(file)) {
            out.write(text.getBytes("UTF-8"));
        }
    }
}
