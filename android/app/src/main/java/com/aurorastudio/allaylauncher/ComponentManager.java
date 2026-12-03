package com.aurorastudio.allaylauncher;

import android.content.Context;
import android.util.Log;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;

/**
 * 组件管理：负责 Java 运行时（JRE）与 Pojav 支撑库的安装、校验与按需补齐。
 *
 * 安装策略：
 * 1. 优先从 APK 内置的 assets/components 解压（Pojav 官方分发方式，无需联网）
 * 2. 内置资源缺失时，回退到 GitHub Release（统一走 gh-proxy 镜像）
 *
 * 内置 JRE 由两个分片组成，必须合并解压到同一目录：
 *   bin-{abi}.tar.xz  → bin/ 与 lib/{arch}/（含 libjvm.so）
 *   universal.tar.xz  → modules、release、conf、lib/（公共部分）
 */
public class ComponentManager {

    private static final String TAG = "ComponentManager";

    /** GitHub 镜像前缀（用户指定） */
    public static final String GH_PROXY = "https://gh-proxy.org/";

    private static final String JRE_RELEASE_BASE = GH_PROXY
            + "https://github.com/PojavLauncherTeam/android-openjdk-build-multiarch/releases/download/";

    /**
     * Java 25 运行时（Minecraft 1.21.9+ / 26.x 的游戏 jar 编译目标是 class 版本 69，必须 Java 25）。
     * Pojav 官方没有 Java 25 构建，这里使用 MojoLauncher 维护的 Pojav 兼容打包：
     * zip 内同样是 bin-{abi}.tar.xz + universal.tar.xz 分片结构。
     */
    private static final String JRE25_ZIP_URL = GH_PROXY
            + "https://github.com/MojoLauncher/android-openjdk-build-17-25/releases/download/rolling/jre25-pojav.zip";

    private final Context context;

    public interface Progress {
        void onProgress(int percent, String message);
    }

    public ComponentManager(Context context) {
        this.context = context;
    }

    // ── 目录 ──────────────────────────────────────────────────────

    /**
     * 组件根目录（App 私有存储：/data/data/<pkg>/files/Allay-Private/components）。
     *
     * 必须放在私有存储：Android linker 的 classloader-namespace 只允许 dlopen
     * /data/data/<pkg> 下的 .so，外部存储下的 JRE 原生库会全部加载失败。
     */
    public static File getComponentsDir(Context ctx) {
        File f = new File(Paths.getPrivateComponentsDir(ctx));
        if (!f.exists()) f.mkdirs();
        return f;
    }

    /** JRE 安装目录：components/jre-{major} */
    public static File getJreDir(Context ctx, int major) {
        return new File(getComponentsDir(ctx), "jre-" + major);
    }

    /** 运行时支撑 jar 目录（lwjgl-glfw-classes.jar、caciocavallo 等） */
    public static File getSupportDir(Context ctx) {
        File f = new File(getComponentsDir(ctx), "support");
        if (!f.exists()) f.mkdirs();
        return f;
    }

    // ── 运行环境识别 ──────────────────────────────────────────────

    /** Android ABI → 内置 JRE 分片后缀：x86_64 / x86 / arm64 / arm */
    public static String getAbi() {
        String abi = android.os.Build.SUPPORTED_ABIS.length > 0
                ? android.os.Build.SUPPORTED_ABIS[0] : "arm64-v8a";
        switch (abi) {
            case "arm64-v8a": return "arm64";
            case "armeabi-v7a": return "arm";
            case "x86_64": return "x86_64";
            case "x86": return "x86";
            default: return "arm64";
        }
    }

    /** Java 主版本 → assets/components 下的内置目录名 */
    private static String builtinFolder(int major) {
        switch (major) {
            case 8: return "jre";
            case 17: return "jre-new";
            case 21: return "jre-21";
            default: return null;
        }
    }

    /** Java 主版本 → GitHub release tag（内置资源缺失时的兜底） */
    private static String[] remoteArtifact(int major) {
        switch (major) {
            case 8: return new String[]{"jre8-pojav", "jre8-8u"};
            case 17: return new String[]{"jre17-ec28559", "jre17"};
            case 21: return new String[]{"jre21-0", "jre21"};
            default: return null;
        }
    }

    // ── 状态查询 ──────────────────────────────────────────────────

    /** JRE 是否已安装（以 libjvm.so 存在为准） */
    public static boolean isJreInstalled(Context ctx, int major) {
        File jreDir = getJreDir(ctx, major);
        boolean ok = findLibjvm(jreDir) != null;
        Log.d(TAG, "isJreInstalled(" + major + ")=" + ok);
        return ok;
    }

    /** 在 JRE 目录中定位 libjvm.so */
    public static File findLibjvm(File jreDir) {
        String abi = getAbi();
        String[] candidates = {
                "lib/" + abi + "/server/libjvm.so",
                "lib/server/libjvm.so",
                "lib/amd64/server/libjvm.so",
                "lib/aarch64/server/libjvm.so",
                "lib/i386/server/libjvm.so",
                "lib/arm/server/libjvm.so",
                "jre/lib/" + abi + "/server/libjvm.so",
                "jre/lib/server/libjvm.so"
        };
        for (String c : candidates) {
            File f = new File(jreDir, c);
            if (f.exists()) return f;
        }
        return null;
    }

    /** 返回 JRE 原生库所在目录（libjvm.so 的父目录的父目录，即 lib/{arch}） */
    public static String resolveJreLibDir(Context ctx, int major) {
        File jvm = findLibjvm(getJreDir(ctx, major));
        if (jvm == null) return new File(getJreDir(ctx, major), "lib").getAbsolutePath();
        return jvm.getParentFile().getParentFile().getAbsolutePath();
    }

    /** 已安装的 JRE 主版本 */
    public static List<Integer> installedJreMajors(Context ctx) {
        List<Integer> list = new ArrayList<>();
        for (int m : new int[]{8, 17, 21, 25}) {
            if (isJreInstalled(ctx, m)) list.add(m);
        }
        return list;
    }

    /** 原生库是否就位（Pojav 内核库随 APK 打包在 lib/{abi} 下） */
    public static boolean hasNativeLibs(Context ctx) {
        String dir = ctx.getApplicationInfo().nativeLibraryDir;
        String[] need = {"libpojavexec.so", "libpojavexec_awt.so", "libexithook.so"};
        for (String n : need) {
            if (!new File(dir, n).exists()) {
                Log.w(TAG, "缺少原生库: " + n);
                return false;
            }
        }
        return true;
    }

    /** 组件整体是否就绪 */
    public static boolean isReady(Context ctx, int javaMajor) {
        return isJreInstalled(ctx, javaMajor) && hasNativeLibs(ctx);
    }

    /** 组件状态快照（供 JS 读取） */
    public JsonObject getStatus(int javaMajor) {
        JsonObject o = new JsonObject();
        o.addProperty("abi", getAbi());
        o.addProperty("javaMajor", javaMajor);
        o.addProperty("jreInstalled", isJreInstalled(context, javaMajor));
        o.addProperty("nativeReady", hasNativeLibs(context));
        o.addProperty("ready", isReady(context, javaMajor));
        o.addProperty("jreDir", getJreDir(context, javaMajor).getAbsolutePath());
        o.addProperty("supportDir", getSupportDir(context).getAbsolutePath());
        JsonArray arr = new JsonArray();
        for (Integer m : installedJreMajors(context)) arr.add(m);
        o.add("installedJre", arr);
        return o;
    }

    // ── 安装 ──────────────────────────────────────────────────────

    private static volatile boolean sLegacyMigrated = false;

    /**
     * 把旧版本解压在外部存储（/storage/emulated/0/...）的 JRE 复制到 App 私有目录。
     * 外部存储路径无法被 linker 放行，若不迁移会出现
     * "library ... is not accessible for the namespace classloader-namespace"。
     */
    public static synchronized void migrateLegacyJre(Context ctx, Progress progress) {
        if (sLegacyMigrated) return;
        sLegacyMigrated = true;
        File extRoot = Paths.getLegacyExternalRoot(ctx);
        if (extRoot == null) return;
        File extComponents = new File(extRoot, "components");
        if (!extComponents.isDirectory()) return;
        File[] kids = extComponents.listFiles();
        if (kids == null) return;
        for (File kid : kids) {
            if (!kid.isDirectory() || !kid.getName().startsWith("jre-")) continue;
            if (new File(getComponentsDir(ctx), kid.getName()).exists()) continue;
            File dest = new File(getComponentsDir(ctx), kid.getName());
            File tmp = new File(getComponentsDir(ctx), kid.getName() + ".migrating");
            deleteRecursively(tmp);
            Log.i(TAG, "迁移 JRE: " + kid.getAbsolutePath() + " -> " + dest.getAbsolutePath());
            if (progress != null) progress.onProgress(1, "迁移本地 Java 运行环境");
            copyTree(kid, tmp);
            if (!tmp.renameTo(dest)) {
                copyTree(tmp, dest);
                deleteRecursively(tmp);
            }
        }
    }

    static void copyTree(File src, File dst) {
        if (src.isDirectory()) {
            dst.mkdirs();
            File[] kids = src.listFiles();
            if (kids != null) for (File k : kids) copyTree(k, new File(dst, k.getName()));
            return;
        }
        File parent = dst.getParentFile();
        if (parent != null) parent.mkdirs();
        try (InputStream in = new java.io.FileInputStream(src);
             FileOutputStream out = new FileOutputStream(dst)) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
        } catch (Exception e) {
            Log.w(TAG, "复制失败 " + src + ": " + e.getMessage());
        }
        // 复制后的文件默认是 0600，Linux 在 mmap(PROT_EXEC) 时会校验执行位，
        // 缺少 +x 会导致 dlopen .so 失败，因此统一恢复可执行位。
        dst.setReadable(true, false);
        dst.setExecutable(true, false);
    }

    /**
     * 安装 Java 运行时：优先内置 assets，缺失时走 gh-proxy 下载。
     */
    public void installJre(int major, Progress progress) throws Exception {
        migrateLegacyJre(context, progress);

        // 支撑 jar 始终补齐（即使 JRE 已就绪，也可能是旧版本安装遗留的空目录）
        if (isJreInstalled(context, major)) {
            installSupportJars(progress);
            progress.onProgress(100, "Java " + major + " 运行环境已就绪");
            return;
        }

        String folder = builtinFolder(major);
        boolean hasRemote = remoteArtifact(major) != null || major == 25;
        if (folder == null && !hasRemote) {
            throw new Exception("暂不支持的 Java 版本: " + major
                    + "（可选 8 / 17 / 21 / 25）");
        }

        String abi = getAbi();
        File targetDir = getJreDir(context, major);
        if (targetDir.exists()) deleteRecursively(targetDir);
        targetDir.mkdirs();

        boolean builtin = folder != null
                && assetExists("components/" + folder + "/bin-" + abi + ".tar.xz")
                && assetExists("components/" + folder + "/universal.tar.xz");
        Log.d(TAG, "installJre(" + major + ") builtin=" + builtin + " abi=" + abi);

        if (builtin) {
            String binAsset = "components/" + folder + "/bin-" + abi + ".tar.xz";
            String universalAsset = "components/" + folder + "/universal.tar.xz";
            progress.onProgress(3, "解压 Java " + major + " 运行环境");
            extractAssetTarXz(binAsset, targetDir, progress, 5, 55);
            progress.onProgress(56, "补齐 Java 公共组件");
            extractAssetTarXz(universalAsset, targetDir, progress, 58, 97);
        } else if (major == 25) {
            downloadAndExtractZip25(abi, targetDir, progress);
        } else {
            downloadAndExtract(major, abi, targetDir, progress);
        }

        normalizeJreLayout(targetDir);

        if (!isJreInstalled(context, major)) {
            throw new Exception("Java " + major + " 运行环境安装后校验失败（未找到 libjvm.so）");
        }

        installSupportJars(progress);
        progress.onProgress(100, "Java " + major + " 运行环境就绪");
    }

    /** 内置资源缺失时，从 GitHub Release 下载（gh-proxy 镜像） */
    private void downloadAndExtract(int major, String abi, File targetDir, Progress progress)
            throws Exception {
        String[] art = remoteArtifact(major);
        if (art == null) throw new Exception("暂不支持的 Java 版本: " + major);

        String tag = art[0];
        String prefix = art[1];
        String[] names = {
                prefix + "-" + abi + ".tar.xz",
                prefix + "-" + abi + "-release.tar.xz"
        };

        File archive = new File(getComponentsDir(context), "jre-" + major + "-" + abi + ".tar.xz");
        Exception last = null;
        for (String name : names) {
            try {
                String url = JRE_RELEASE_BASE + tag + "/" + name;
                Log.d(TAG, "下载 JRE: " + url);
                downloadFile(url, archive, progress, 3, 80);
                progress.onProgress(82, "解压 Java 运行环境");
                extractFileTarXz(archive, targetDir, progress, 84, 97);
                archive.delete();
                return;
            } catch (Exception e) {
                last = e;
                Log.w(TAG, "下载失败: " + name + " -> " + e.getMessage());
            }
        }
        throw new Exception("Java " + major + " 运行环境下载失败: "
                + (last == null ? "无可用地址" : last.getMessage()));
    }

    /**
     * 下载 Java 25 运行时（zip 内是 Pojav 分片 tar.xz），并解压到目标目录。
     */
    private void downloadAndExtractZip25(String abi, File targetDir, Progress progress)
            throws Exception {
        File zip = new File(getComponentsDir(context), "jre-25-" + abi + ".zip");
        Log.d(TAG, "下载 JRE 25: " + JRE25_ZIP_URL);
        downloadFile(JRE25_ZIP_URL, zip, progress, 2, 70);

        File tmpBin = new File(getComponentsDir(context), "jre-25-bin.tar.xz");
        File tmpUni = new File(getComponentsDir(context), "jre-25-universal.tar.xz");
        try (java.util.zip.ZipFile zf = new java.util.zip.ZipFile(zip)) {
            String binName = "bin-" + abi + ".tar.xz";
            java.util.zip.ZipEntry bin = zf.getEntry(binName);
            if (bin == null) throw new Exception("Java 25 安装包缺少 " + binName);
            copyZipEntry(zf, bin, tmpBin);
            progress.onProgress(72, "解压 Java 25 运行环境");
            extractFileTarXz(tmpBin, targetDir, progress, 74, 88);
            tmpBin.delete();

            java.util.zip.ZipEntry uni = zf.getEntry("universal.tar.xz");
            if (uni != null) {
                progress.onProgress(89, "补齐 Java 25 公共组件");
                copyZipEntry(zf, uni, tmpUni);
                extractFileTarXz(tmpUni, targetDir, progress, 90, 97);
                tmpUni.delete();
            }
        } finally {
            zip.delete();
            tmpBin.delete();
            tmpUni.delete();
        }
    }

    /** 把 zip 中的一个条目写成普通文件 */
    private static void copyZipEntry(java.util.zip.ZipFile zf, java.util.zip.ZipEntry entry,
                                     File dest) throws IOException {
        File parent = dest.getParentFile();
        if (parent != null) parent.mkdirs();
        try (InputStream in = zf.getInputStream(entry);
             FileOutputStream out = new FileOutputStream(dest)) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
        }
    }

    /** 复制内置支撑 jar（LWJGL GLFW 桥接、caciocavallo 等） */
    private void installSupportJars(Progress progress) {
        File supportDir = getSupportDir(context);
        String[][] items = {
                {"components/lwjgl3/lwjgl-glfw-classes.jar", "lwjgl-glfw-classes.jar"},
                {"components/caciocavallo/cacio-shared-1.10-SNAPSHOT.jar", "cacio-shared.jar"},
                {"components/caciocavallo/cacio-androidnw-1.10-SNAPSHOT.jar", "cacio-androidnw.jar"},
                {"components/caciocavallo/ResConfHack.jar", "ResConfHack.jar"},
                {"components/security/pro-grade.jar", "pro-grade.jar"}
        };
        for (String[] item : items) {
            File dest = new File(supportDir, item[1]);
            if (dest.exists() && dest.length() > 0) continue;
            try (InputStream in = context.getAssets().open(item[0]);
                 FileOutputStream out = new FileOutputStream(dest)) {
                byte[] buf = new byte[32768];
                int n;
                while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
            } catch (Exception e) {
                Log.w(TAG, "复制支撑库失败: " + item[0] + " -> " + e.getMessage());
            }
        }
        progress.onProgress(98, "支撑库已就绪");
    }

    /** 若解压后多套了一层目录，把内容提升到根 */
    private static void normalizeJreLayout(File dir) {
        if (findLibjvm(dir) != null) return;
        File[] children = dir.listFiles();
        if (children == null || children.length != 1 || !children[0].isDirectory()) return;
        File inner = children[0];
        if (findLibjvm(inner) == null) return;
        File[] items = inner.listFiles();
        if (items == null) return;
        for (File it : items) {
            it.renameTo(new File(dir, it.getName()));
        }
        inner.delete();
    }

    // ── assets 读取 ───────────────────────────────────────────────

    private boolean assetExists(String path) {
        try (InputStream in = context.getAssets().open(path)) {
            return in != null;
        } catch (IOException e) {
            return false;
        }
    }

    /** 从 assets 读取 tar.xz 并解压 */
    private int extractAssetTarXz(String assetPath, File targetDir, Progress progress,
                                  int percentStart, int percentEnd) throws Exception {
        try (InputStream is = context.getAssets().open(assetPath)) {
            return extractStreamTarXz(is, targetDir, progress, percentStart, percentEnd);
        }
    }

    /** 从本地文件解压 tar.xz */
    private int extractFileTarXz(File archive, File targetDir, Progress progress,
                                 int percentStart, int percentEnd) throws Exception {
        try (InputStream is = new java.io.FileInputStream(archive)) {
            return extractStreamTarXz(is, targetDir, progress, percentStart, percentEnd);
        }
    }

    private int extractStreamTarXz(InputStream raw, File targetDir, Progress progress,
                                   int percentStart, int percentEnd) throws Exception {
        int count = 0;
        String rootPath = targetDir.getCanonicalPath();
        try (org.tukaani.xz.XZInputStream xz = new org.tukaani.xz.XZInputStream(raw);
             org.apache.commons.compress.archivers.tar.TarArchiveInputStream tar =
                     new org.apache.commons.compress.archivers.tar.TarArchiveInputStream(xz, "UTF-8")) {

            byte[] buf = new byte[65536];
            org.apache.commons.compress.archivers.tar.TarArchiveEntry e;
            long written = 0;
            int lastPct = -1;

            while ((e = tar.getNextTarEntry()) != null) {
                File out = new File(targetDir, e.getName());
                if (!out.getCanonicalPath().startsWith(rootPath)) {
                    continue; // 防路径穿越
                }
                if (e.isDirectory()) {
                    out.mkdirs();
                    continue;
                }
                File p = out.getParentFile();
                if (p != null) p.mkdirs();

                try (FileOutputStream fos = new FileOutputStream(out)) {
                    int n;
                    while ((n = tar.read(buf)) != -1) {
                        fos.write(buf, 0, n);
                    }
                }
                if ((e.getMode() & 0111) != 0) {
                    try {
                        out.setExecutable(true, false);
                    } catch (Exception ignored) {
                    }
                }
                written += Math.max(1, e.getSize());
                count++;

                if (count % 20 == 0) {
                    int pct = (int) Math.min(99, written / (1024 * 1024));
                    int mapped = percentStart + (percentEnd - percentStart) * Math.min(100, pct) / 100;
                    if (mapped != lastPct) {
                        lastPct = mapped;
                        progress.onProgress(mapped, "解压中 " + count + " 个文件");
                    }
                }
            }
        }
        return count;
    }

    // ── 网络下载 ──────────────────────────────────────────────────

    private void downloadFile(String urlStr, File dest, Progress progress,
                              int percentStart, int percentEnd) throws Exception {
        File parent = dest.getParentFile();
        if (parent != null) parent.mkdirs();

        long resume = dest.exists() ? dest.length() : 0;
        HttpURLConnection conn = open(urlStr, resume);
        int code = conn.getResponseCode();

        if (code == 416) {
            conn.disconnect();
            return;
        }
        boolean partial = (code == 206 && resume > 0);
        if (code != 200 && !partial) {
            conn.disconnect();
            throw new Exception("HTTP " + code);
        }
        if (!partial && resume > 0) {
            resume = 0;
            dest.delete();
            conn.disconnect();
            conn = open(urlStr, 0);
        }

        long total = conn.getContentLengthLong();
        if (partial) {
            String cr = conn.getHeaderField("Content-Range");
            if (cr != null && cr.contains("/")) {
                try {
                    total = Long.parseLong(cr.substring(cr.lastIndexOf('/') + 1).trim());
                } catch (Exception ignored) {
                }
            }
        }

        long written = resume;
        try (InputStream in = conn.getInputStream();
             FileOutputStream out = new FileOutputStream(dest, resume > 0)) {
            byte[] buf = new byte[65536];
            int n;
            int lastPct = -1;
            while ((n = in.read(buf)) != -1) {
                out.write(buf, 0, n);
                written += n;
                if (total > 0) {
                    int pct = (int) (written * 100 / total);
                    if (pct != lastPct) {
                        lastPct = pct;
                        int mapped = percentStart + (percentEnd - percentStart) * pct / 100;
                        progress.onProgress(mapped, "下载中 " + pct + "%");
                    }
                }
            }
        } finally {
            conn.disconnect();
        }

        if (total > 0 && dest.length() != total) {
            throw new Exception("文件大小不符: " + dest.length() + " != " + total);
        }
    }

    private static HttpURLConnection open(String urlStr, long resumeFrom) throws IOException {
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setConnectTimeout(30000);
        conn.setReadTimeout(60000);
        conn.setRequestProperty("User-Agent", "AllayLauncher/1.0");
        conn.setRequestProperty("Accept-Encoding", "identity");
        conn.setInstanceFollowRedirects(true);
        if (resumeFrom > 0) {
            conn.setRequestProperty("Range", "bytes=" + resumeFrom + "-");
        }
        return conn;
    }

    static void deleteRecursively(File f) {
        if (f == null || !f.exists()) return;
        if (f.isDirectory()) {
            File[] kids = f.listFiles();
            if (kids != null) for (File k : kids) deleteRecursively(k);
        }
        f.delete();
    }
}
