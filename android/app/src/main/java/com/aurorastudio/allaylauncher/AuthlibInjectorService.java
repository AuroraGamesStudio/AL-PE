package com.aurorastudio.allaylauncher;

import android.content.Context;
import android.util.Log;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.zip.ZipInputStream;

/**
 * authlib-injector 管理：确保 authlib-injector.jar 存在且完好。
 *
 * 第三方（Yggdrasil / LittleSkin）登录要在游戏内生效，
 * 必须通过 -javaagent 把 authlib-injector.jar 注入游戏进程，并传入认证服务器地址。
 */
public class AuthlibInjectorService {

    private static final String TAG = "AuthlibInjectorService";
    private static final String LATEST_JSON_URL =
            "https://authlib-injector.yushi.moe/artifact/latest.json";
    private static final int MIN_JAR_SIZE = 64 * 1024; // 64KB 以下视为损坏

    private final Context context;

    public AuthlibInjectorService(Context context) {
        this.context = context.getApplicationContext();
    }

    /**
     * 校验本地 jar 是否为可用的 ZIP/JAR 文件（ZIP 魔数 PK\x03\x04）。
     */
    public static boolean isValidJar(File file) {
        try {
            if (!file.isFile() || file.length() < MIN_JAR_SIZE) return false;
            java.io.FileInputStream fis = new java.io.FileInputStream(file);
            byte[] magic = new byte[4];
            int n = fis.read(magic);
            fis.close();
            if (n < 4) return false;
            return magic[0] == 0x50 && magic[1] == 0x4b && magic[2] == 0x03 && magic[3] == 0x04;
        } catch (Exception e) {
            return false;
        }
    }

    /**
     * 确保 authlib-injector.jar 存在且完好，返回其绝对路径。
     *
     * @param force 为 true 时忽略本地缓存，强制重新下载最新版
     * @return jar 文件的绝对路径
     * @throws Exception 下载失败且本地无可用 jar 时抛出
     */
    public String ensureJar(boolean force) throws Exception {
        String jarPath = Paths.getAuthlibInjectorJarPath(context);
        File jarFile = new File(jarPath);
        if (!force && isValidJar(jarFile)) return jarPath;

        Log.i(TAG, "正在获取 authlib-injector 下载地址…");
        String downloadUrl = fetchLatestUrl();
        if (downloadUrl.isEmpty()) {
            // 降级：若本地已有可用 jar 则复用
            if (isValidJar(jarFile)) return jarPath;
            throw new Exception("无法获取 authlib-injector 下载地址");
        }

        File tmpFile = new File(jarPath + ".tmp");
        try {
            downloadFile(downloadUrl, tmpFile.getAbsolutePath(), null);
            if (!isValidJar(tmpFile)) {
                throw new Exception("下载的 authlib-injector 文件不完整");
            }
            tmpFile.renameTo(jarFile);
        } catch (Exception e) {
            if (tmpFile.exists()) tmpFile.delete();
            if (isValidJar(jarFile)) return jarPath;
            throw e;
        }
        return jarPath;
    }

    /**
     * 为第三方认证生成需要附加的 JVM 参数：
     *   -javaagent:<jar>=<apiRoot>
     *
     * @param apiRoot Yggdrasil 认证根地址（如 https://littleskin.cn/api）
     */
    public String buildJavaAgentArg(String apiRoot) throws Exception {
        String jar = ensureJar(false);
        String root = (apiRoot != null ? apiRoot.trim().replaceAll("/+$", "") : "").trim();
        return "-javaagent:" + jar + "=" + root;
    }

    // ─────────── 内部实现 ───────────

    private String fetchLatestUrl() throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(LATEST_JSON_URL).openConnection();
        conn.setRequestProperty("User-Agent", "AllayLauncher/1.0");
        conn.setRequestProperty("Accept", "application/json");
        conn.setConnectTimeout(15000);
        conn.setReadTimeout(15000);

        int code = conn.getResponseCode();
        if (code != 200) return "";

        InputStream is = conn.getInputStream();
        StringBuilder sb = new StringBuilder();
        byte[] buf = new byte[4096];
        int n;
        while ((n = is.read(buf)) != -1) sb.append(new String(buf, 0, n, StandardCharsets.UTF_8));
        is.close();

        // 简单 JSON 解析（不依赖 Gson 以减小体积）
        String body = sb.toString();
        String dlKey = "\"download_url\"";
        int idx = body.indexOf(dlKey);
        if (idx < 0) return "";
        int quoteStart = body.indexOf('"', idx + dlKey.length());
        int quoteEnd = body.indexOf('"', quoteStart + 1);
        if (quoteStart < 0 || quoteEnd <= quoteStart) return "";
        return body.substring(quoteStart + 1, quoteEnd);
    }

    /**
     * 下载文件到目标路径。
     *
     * @param urlStr   下载地址
     * @param destPath 目标路径
     * @param progress 可选进度回调（已下载字节数），传 null 表示不报告
     */
    public void downloadFile(String urlStr, String destPath, ProgressCallback progress)
            throws Exception {
        File dest = new File(destPath);
        dest.getParentFile().mkdirs();

        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setRequestProperty("User-Agent", "AllayLauncher/1.0");
        conn.setConnectTimeout(30000);
        conn.setReadTimeout(60000);
        conn.connect();

        long total = conn.getContentLength();
        try (InputStream is = conn.getInputStream();
             FileOutputStream fos = new FileOutputStream(dest)) {
            byte[] buf = new byte[8192];
            int n;
            long downloaded = 0;
            while ((n = is.read(buf)) != -1) {
                fos.write(buf, 0, n);
                downloaded += n;
                if (progress != null) progress.onProgress(downloaded, total);
            }
        }
    }

    /** 进度回调接口 */
    public interface ProgressCallback {
        void onProgress(long downloaded, long total);
    }
}
