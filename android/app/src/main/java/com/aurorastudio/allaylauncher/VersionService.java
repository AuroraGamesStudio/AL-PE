package com.aurorastudio.allaylauncher;

import android.app.ActivityManager;
import android.content.Context;
import android.os.Build;
import android.util.Log;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.google.gson.JsonElement;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;

/**
 * 版本管理服务：从 BMCLAPI 拉取版本清单，管理已安装版本。
 */
public class VersionService {

    private static final String TAG = "VersionService";
    private final Context context;

    public VersionService(Context context) {
        this.context = context;
    }

    public Context getContext() {
        return context;
    }

    /** 获取 Mojang 官方版本清单（通过 BMCLAPI 镜像） */
    public JsonObject getManifest() {
        File cacheFile = new File(Paths.getLauncherRoot(context), "version_manifest_v2.json");
        long age = System.currentTimeMillis() - cacheFile.lastModified();
        if (cacheFile.exists() && age < 3600_000) {
            try {
                return JsonParser.parseReader(new java.io.FileReader(cacheFile)).getAsJsonObject();
            } catch (Exception ignored) {}
        }
        try {
            URL url = new URL("https://bmclapi2.bangbang93.com/mc/game/version_manifest_v2.json");
            HttpURLConnection conn = (HttpURLConnection) url.openConnection();
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(30000);
            conn.setRequestProperty("User-Agent", "AllayLauncher/1.0");
            try (InputStream is = conn.getInputStream()) {
                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int n;
                while ((n = is.read(buf)) != -1) baos.write(buf, 0, n);
                byte[] data = baos.toByteArray();
                JsonObject manifest = JsonParser.parseString(new String(data)).getAsJsonObject();
                try (java.io.FileWriter fw = new java.io.FileWriter(cacheFile)) {
                    fw.write(manifest.toString());
                }
                return manifest;
            }
        } catch (Exception e) {
            Log.e(TAG, "Failed to fetch manifest", e);
            return new JsonObject();
        }
    }

    /** 获取版本详情 */
    public JsonObject getDetail(String versionId) {
        File versionJson = new File(Paths.getVersionDir(context, versionId), versionId + ".json");
        if (versionJson.exists()) {
            try {
                return JsonParser.parseReader(new java.io.FileReader(versionJson)).getAsJsonObject();
            } catch (Exception ignored) {}
        }
        // 候选下载地址：优先 BMCLAPI 直连（国内可达），失败再回退 manifest 中的官方地址
        List<String> candidates = new ArrayList<>();
        candidates.add("https://bmclapi2.bangbang93.com/versions/" + versionId + "/" + versionId + ".json");
        JsonObject manifest = getManifest();
        if (manifest.has("versions")) {
            for (JsonElement el : manifest.getAsJsonArray("versions")) {
                JsonObject ver = el.getAsJsonObject();
                if (!ver.has("id") || !versionId.equals(ver.get("id").getAsString())) continue;
                if (ver.has("url")) candidates.add(ver.get("url").getAsString());
                break;
            }
        }
        for (String urlStr : candidates) {
            try {
                // 官方地址统一走镜像（piston-meta → bmclapi）
                String fetchUrl = DownloadService.resolveMirror(urlStr);
                URL url = new URL(fetchUrl);
                HttpURLConnection conn = (HttpURLConnection) url.openConnection();
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(30000);
                conn.setRequestProperty("User-Agent", "AllayLauncher/1.0");
                try (InputStream is = conn.getInputStream()) {
                    ByteArrayOutputStream baos = new ByteArrayOutputStream();
                    byte[] buf = new byte[8192];
                    int n;
                    while ((n = is.read(buf)) != -1) baos.write(buf, 0, n);
                    String rawJson = new String(baos.toByteArray());
                    String json = rewritePistonDataUrls(rawJson, versionId);
                    JsonObject detail = JsonParser.parseString(json).getAsJsonObject();
                    versionJson.getParentFile().mkdirs();
                    try (java.io.FileWriter fw = new java.io.FileWriter(versionJson)) {
                        fw.write(json);
                    }
                    return detail;
                }
            } catch (Exception e) {
                Log.e(TAG, "Failed to get version detail from " + urlStr, e);
            }
        }
        return new JsonObject();
    }

    /**
     * 将版本 JSON 中的客户端 jar 下载链接替换为 BMCLAPI2。
     * Mojang: https://piston-data.mojang.com/v1/objects/{sha1}/client.jar
     * BMCLAPI2: https://bmclapi2.bangbang93.com/versions/{versionId}/client.jar
     */
    private static String rewritePistonDataUrls(String rawJson, String versionId) {
        String replacement = "https://bmclapi2.bangbang93.com/versions/"
                + versionId
                + "/client.jar";
        return rawJson.replaceAll(
                "https://piston-data\\.mojang\\.com/v1/objects/[^\"]+/client\\.jar",
                replacement);
    }

    /** 扫描已安装版本 */
    public JsonArray getInstalled() {
        JsonArray result = new JsonArray();
        File versionsDir = new File(Paths.getVersionsDir(context));
        File[] dirs = versionsDir.listFiles(File::isDirectory);
        if (dirs != null) {
            for (File dir : dirs) {
                File jar = new File(dir, dir.getName() + ".jar");
                File json = new File(dir, dir.getName() + ".json");
                if (jar.exists()) {
                    addInstalled(result, dir.getName());
                    continue;
                }
                if (!json.exists()) continue;
                // 只有 JSON 的目录有两种情况：
                // 1. 加载器版本（JSON 含 inheritsFrom）——属于真实安装；
                // 2. 安装 Fabric/Quilt 时自动落盘的父版本元数据——没有 jar，不能启动，
                //    不应作为独立版本展示。
                try (java.io.FileReader reader = new java.io.FileReader(json)) {
                    JsonObject meta = JsonParser.parseReader(reader).getAsJsonObject();
                    if (meta.has("inheritsFrom")) addInstalled(result, dir.getName());
                } catch (Exception ignored) {
                }
            }
        }
        return result;
    }

    private void addInstalled(JsonArray result, String id) {
        JsonObject o = new JsonObject();
        o.addProperty("id", id);
        o.addProperty("installed", true);
        result.add(o);
    }

    /**
     * 下载并安装游戏版本。
     * 简化实现：下载 client jar 和版本 json，提取 natives（如果存在）。
     */
    public JsonObject install(String versionId, JsonElement options) {
        JsonObject result = new JsonObject();
        File versionDir = new File(Paths.getVersionDir(context, versionId));
        versionDir.mkdirs();
        File versionJson = new File(versionDir, versionId + ".json");
        File gameJar = new File(versionDir, versionId + ".jar");

        // 检查是否已安装
        if (gameJar.exists()) {
            result.addProperty("success", true);
            result.addProperty("message", "版本已安装：" + versionId);
            return result;
        }

        // 获取版本详情
        JsonObject detail = getDetail(versionId);
        if (detail == null || detail.isEmpty()) {
            result.addProperty("success", false);
            result.addProperty("message", "无法获取版本信息：" + versionId);
            return result;
        }

        // 下载 client jar
        if (detail.has("downloads") && detail.getAsJsonObject("downloads").has("client")) {
            String downloadUrl = detail.getAsJsonObject("downloads")
                    .getAsJsonObject("client").get("url").getAsString();
            try {
                downloadFile(downloadUrl, gameJar.getAbsolutePath(), 600000);
            } catch (Exception e) {
                result.addProperty("success", false);
                result.addProperty("message", "下载客户端失败：" + e.getMessage());
                return result;
            }
        } else {
            result.addProperty("success", false);
            result.addProperty("message", "版本 " + versionId + " 无客户端下载链接");
            return result;
        }

        // 保存版本 json
        try {
            try (java.io.FileWriter fw = new java.io.FileWriter(versionJson)) {
                fw.write(detail.toString());
            }
        } catch (Exception ignored) {}

        result.addProperty("success", true);
        result.addProperty("message", "版本 " + versionId + " 安装完成");
        return result;
    }

    public boolean delete(String versionId) {
        File versionDir = new File(Paths.getVersionDir(context, versionId));
        return deleteRecursive(versionDir);
    }

    private boolean deleteRecursive(File file) {
        if (file.isDirectory()) {
            File[] children = file.listFiles();
            if (children != null) {
                for (File c : children) deleteRecursive(c);
            }
        }
        return file.delete();
    }

    /**
     * 从 URL 下载文件到目标路径。
     * 注意：实际开发中应使用 DownloadService 或进度回调。
     */
    private void downloadFile(String urlStr, String dest, int timeoutMs) throws Exception {
        URL url = new URL(urlStr);
        HttpURLConnection conn = (HttpURLConnection) url.openConnection();
        conn.setConnectTimeout(timeoutMs);
        conn.setReadTimeout(timeoutMs);
        conn.setRequestProperty("User-Agent", "AllayLauncher/1.0");
        try (InputStream is = conn.getInputStream();
             java.io.FileOutputStream fos = new java.io.FileOutputStream(dest)) {
            byte[] buf = new byte[16384];
            int n;
            while ((n = is.read(buf)) != -1) {
                fos.write(buf, 0, n);
            }
        }
    }
}
