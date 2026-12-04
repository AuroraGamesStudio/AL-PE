package com.aurorastudio.allaylauncher;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.util.Log;

import androidx.core.content.FileProvider;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;

/**
 * 启动器更新（Android）。
 *
 * 更新源为仓库根目录的 update.json（与桌面端共用）：
 * { latest: { version, versionCode, notes: [...], downloads: { android: { x86_64: {url,size,sha1}, arm64-v8a: {...} } } } }
 * 读取时先走镜像、最后回退 GitHub 官方；下载后校验 SHA-1 并唤起系统安装程序。
 */
public class UpdateService {

    private static final String TAG = "UpdateService";

    /** 内置更新源（仓库根目录 update.json） */
    private static final String FEED_URL =
            "https://raw.githubusercontent.com/AuroraGamesStudio/Allay-Launcher/main/update.json";

    /** 镜像前缀：先镜像，最后官方（与桌面端保持一致） */
    private static final String[] MIRRORS = {
            "https://gh-proxy.org/",
            "https://gh-proxy.com/",
            "https://ghproxy.net/"
    };

    private final Context context;

    public UpdateService(Context context) {
        this.context = context;
    }

    /** 检查更新：返回前端 update.* 所需的字段 */
    public JsonObject check() {
        JsonObject result = new JsonObject();
        try {
            JsonObject data = readFeed();
            JsonObject latest = data.has("latest") && data.get("latest").isJsonObject()
                    ? data.getAsJsonObject("latest") : data;
            String version = latest.has("version") ? latest.get("version").getAsString() : "";
            if (version.isEmpty()) return error(result, "更新源缺少 version 字段");

            int versionCode = latest.has("versionCode") ? latest.get("versionCode").getAsInt() : 0;
            boolean newer = versionCode > BuildConfig.VERSION_CODE;

            String abi = preferredAbi();
            JsonObject download = null;
            JsonObject downloads = latest.has("downloads") && latest.get("downloads").isJsonObject()
                    ? latest.getAsJsonObject("downloads") : new JsonObject();
            if (downloads.has("android") && downloads.get("android").isJsonObject()) {
                JsonObject android = downloads.getAsJsonObject("android");
                // 严格按 ABI 匹配，避免把 x86_64 包装到 arm64 真机上
                if (android.has(abi) && android.get(abi).isJsonObject()) {
                    download = android.getAsJsonObject(abi);
                }
            }
            boolean platformAvailable = download != null
                    && download.has("url") && !download.get("url").getAsString().isEmpty();

            result.addProperty("success", true);
            result.addProperty("configured", true);
            result.addProperty("currentVersion", BuildConfig.VERSION_NAME);
            result.addProperty("currentVersionCode", BuildConfig.VERSION_CODE);
            result.addProperty("latest", version);
            result.addProperty("latestVersionCode", versionCode);
            result.addProperty("hasUpdate", newer && platformAvailable);
            result.addProperty("platformAvailable", platformAvailable);
            result.addProperty("mandatory", latest.has("mandatory") && latest.get("mandatory").getAsBoolean());
            result.addProperty("notes", joinNotes(latest.get("notes")));
            result.addProperty("url", platformAvailable ? download.get("url").getAsString() : "");
            result.addProperty("sha1", platformAvailable && download.has("sha1")
                    ? download.get("sha1").getAsString() : "");
            result.addProperty("size", platformAvailable && download.has("size")
                    ? download.get("size").getAsLong() : 0L);
            return result;
        } catch (Exception e) {
            Log.w(TAG, "检查更新失败", e);
            return error(result, e.getMessage() == null ? "检查更新失败" : e.getMessage());
        }
    }

    /** 下载更新包到缓存目录：镜像优先、官方兜底，返回本地文件路径 */
    public JsonObject download(JsonObject payload) {
        JsonObject result = new JsonObject();
        String url = payload.has("url") ? payload.get("url").getAsString() : "";
        String sha1 = payload.has("sha1") ? payload.get("sha1").getAsString() : "";
        String version = payload.has("version") ? payload.get("version").getAsString() : "latest";
        if (url.isEmpty()) return error(result, "缺少下载地址");

        File dir = new File(context.getCacheDir(), "updates");
        if (!dir.exists() && !dir.mkdirs()) return error(result, "无法创建更新目录");
        String safeVersion = version.replaceAll("[^\\w.\\-]", "_");
        File dest = new File(dir, "AL-PE-" + safeVersion + ".apk");

        String lastError = null;
        for (String candidate : downloadCandidates(url)) {
            try {
                downloadFrom(candidate, dest, sha1);
                result.addProperty("success", true);
                result.addProperty("file", dest.getAbsolutePath());
                return result;
            } catch (Exception e) {
                Log.w(TAG, "下载失败: " + candidate, e);
                lastError = e.getMessage() == null ? "下载失败" : e.getMessage();
                //noinspection ResultOfMethodCallIgnored
                dest.delete();
            }
        }
        return error(result, lastError == null ? "下载失败" : lastError);
    }

    /** GitHub 地址先走镜像，最后官方兜底 */
    private java.util.List<String> downloadCandidates(String url) {
        java.util.List<String> candidates = new java.util.ArrayList<>();
        boolean github = url.startsWith("https://github.com/")
                || url.startsWith("https://raw.githubusercontent.com/");
        if (github) {
            for (String prefix : MIRRORS) candidates.add(prefix + url);
        }
        candidates.add(url);
        return candidates;
    }

    private void downloadFrom(String url, File dest, String sha1) throws Exception {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(url).openConnection();
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(30000);
            conn.setInstanceFollowRedirects(true);
            conn.setRequestProperty("User-Agent", "AllayLauncher/1.0");
            int code = conn.getResponseCode();
            if (code != HttpURLConnection.HTTP_OK) throw new Exception("下载失败 HTTP " + code);

            long total = conn.getContentLengthLong();
            MessageDigest digest = MessageDigest.getInstance("SHA-1");
            try (InputStream in = new BufferedInputStream(conn.getInputStream());
                 FileOutputStream out = new FileOutputStream(dest)) {
                byte[] buffer = new byte[64 * 1024];
                long done = 0;
                int lastPercent = -1;
                int read;
                while ((read = in.read(buffer)) != -1) {
                    out.write(buffer, 0, read);
                    digest.update(buffer, 0, read);
                    done += read;
                    if (total > 0) {
                        int percent = (int) (done * 100 / total);
                        if (percent != lastPercent) {
                            lastPercent = percent;
                            if (JsBridge.instance != null) {
                                JsonObject evt = new JsonObject();
                                evt.addProperty("message", "正在下载更新 " + percent + "%");
                                JsBridge.instance.emit("installs:progress", evt);
                            }
                        }
                    }
                }
            }
            if (!sha1.isEmpty() && !toHex(digest.digest()).equalsIgnoreCase(sha1)) {
                throw new Exception("更新包校验失败，请重试");
            }
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    /** 唤起系统安装程序 */
    public JsonObject install(String filePath) {
        JsonObject result = new JsonObject();
        try {
            File file = new File(filePath);
            if (!file.exists()) return error(result, "更新包不存在，请重新下载");
            Uri uri = FileProvider.getUriForFile(
                    context, context.getPackageName() + ".fileprovider", file);
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri, "application/vnd.android.package-archive");
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(intent);
            result.addProperty("success", true);
            return result;
        } catch (Exception e) {
            Log.w(TAG, "拉起安装失败", e);
            return error(result, e.getMessage() == null ? "无法拉起安装程序" : e.getMessage());
        }
    }

    /** 读取更新源：镜像优先，官方兜底 */
    private JsonObject readFeed() throws Exception {
        Exception last = null;
        for (String prefix : MIRRORS) {
            try {
                return readJson(prefix + FEED_URL);
            } catch (Exception e) {
                last = e;
            }
        }
        try {
            return readJson(FEED_URL);
        } catch (Exception e) {
            last = e;
        }
        throw last != null ? last : new Exception("检查更新失败");
    }

    private JsonObject readJson(String url) throws Exception {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(url).openConnection();
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(12000);
            conn.setInstanceFollowRedirects(true);
            conn.setRequestProperty("User-Agent", "AllayLauncher/1.0");
            conn.setRequestProperty("Accept", "application/json");
            int code = conn.getResponseCode();
            if (code != HttpURLConnection.HTTP_OK) throw new Exception("更新源返回 HTTP " + code);
            try (InputStream in = conn.getInputStream()) {
                java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
                byte[] buffer = new byte[16 * 1024];
                int read;
                while ((read = in.read(buffer)) != -1) {
                    out.write(buffer, 0, read);
                    if (out.size() > 2 * 1024 * 1024) throw new Exception("更新源内容过大");
                }
                String text = out.toString("UTF-8");
                JsonElement parsed = JsonParser.parseString(text);
                if (!parsed.isJsonObject()) throw new Exception("更新源格式错误");
                return parsed.getAsJsonObject();
            }
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    /** 当前设备优先 ABI（仅接受已发布的 x86_64 / arm64-v8a） */
    private String preferredAbi() {
        for (String abi : Build.SUPPORTED_ABIS) {
            if ("arm64-v8a".equals(abi) || "x86_64".equals(abi)) return abi;
        }
        return Build.SUPPORTED_ABIS.length > 0 ? Build.SUPPORTED_ABIS[0] : "x86_64";
    }

    private String joinNotes(JsonElement notes) {
        if (notes == null || notes.isJsonNull()) return "";
        if (notes.isJsonArray()) {
            JsonArray array = notes.getAsJsonArray();
            StringBuilder builder = new StringBuilder();
            for (int i = 0; i < array.size(); i++) {
                if (i > 0) builder.append('\n');
                builder.append(array.get(i).getAsString());
            }
            return builder.toString();
        }
        return notes.getAsString();
    }

    private String toHex(byte[] bytes) {
        StringBuilder builder = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            builder.append(Character.forDigit((b >> 4) & 0xF, 16));
            builder.append(Character.forDigit(b & 0xF, 16));
        }
        return builder.toString();
    }

    private JsonObject error(JsonObject result, String message) {
        result.addProperty("success", false);
        result.addProperty("error", message);
        return result;
    }
}
