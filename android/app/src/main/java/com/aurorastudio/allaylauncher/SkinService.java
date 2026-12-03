package com.aurorastudio.allaylauncher;

import android.content.Context;
import android.util.Log;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.FileInputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/**
 * 皮肤服务：
 *  - LittleSkin / Blessing Skin 协议在线皮肤库
 *  - 离线皮肤导入、随机 Steve / Alex
 *  - 本地皮肤库管理
 */
public class SkinService {

    private static final String TAG = "SkinService";
    private static final String LITTLESKIN_HOST = "https://littleskin.cn";

    // 离线兜底皮肤源
    private static final String[] OFFLINE_CLASSIC = {
            "https://mc-heads.net/skin/Steve",
            "https://minotar.net/skin/Steve",
            "https://crafatar.com/skins/8667ba71b85a4004af54457a9734eed7"
    };
    private static final String[] OFFLINE_SLIM = {
            "https://mc-heads.net/skin/Alex",
            "https://minotar.net/skin/Alex",
            "https://crafatar.com/skins/ec561538f3fd461daff5086b22154bce"
    };

    private final Context context;

    public SkinService(Context context) {
        this.context = context.getApplicationContext();
    }

    // ─────────── 目录 ───────────

    public String getSkinsDir() {
        return Paths.getSkinsDir(context);
    }

    public String getOfflineDir() {
        return Paths.getSkinsOfflineDir(context);
    }

    public String getLibraryDir() {
        return Paths.getSkinsLibraryDir(context);
    }

    public String getCapeDir() {
        return Paths.getCapeDir(context);
    }

    private void ensureDirs() {
        for (String dir : new String[]{getSkinsDir(), getOfflineDir(), getLibraryDir(), getCapeDir()}) {
            new File(dir).mkdirs();
        }
    }

    // ─────────── HTTP 头 ───────────

    private java.util.Map<String, String> headers() {
        java.util.Map<String, String> h = new java.util.HashMap<>();
        h.put("User-Agent", "AllayLauncher/1.0 (+https://littleskin.cn)");
        h.put("Accept", "application/json, text/plain, */*");
        h.put("Referer", "https://littleskin.cn/skinlib");
        return h;
    }

    // ─────────── 在线皮肤库 ───────────

    /**
     * 搜索皮肤库列表。
     * @param filter   "skin" / "cape" / ...
     * @param sort     "time" / "likes" / "views"
     * @param page     页码（从 1 开始）
     * @param perPage  每页数量
     * @param keyword  关键词（可为空）
     */
    public JsonObject listSkins(String filter, String sort, int page, int perPage, String keyword) {
        StringBuilder params = new StringBuilder();
        params.append("filter=").append(UriEncode(filter != null ? filter : "skin"));
        params.append("&sort=").append(UriEncode(sort != null ? sort : "time"));
        params.append("&page=").append(Math.max(1, page));
        params.append("&perPage=").append(Math.min(50, Math.max(4, perPage)));
        if (keyword != null && !keyword.isEmpty()) {
            params.append("&keyword=").append(UriEncode(keyword.trim()));
        }

        String lastError = "";
        try {
            String urlStr = LITTLESKIN_HOST + "/skinlib/list?" + params;
            String body = httpGet(urlStr, headers());
            if (body == null) throw new Exception("HTTP 请求失败");
            JsonObject json = JsonParser.parseString(body).getAsJsonObject();
            JsonArray items = json.has("data") ? json.get("data").getAsJsonArray() : new JsonArray();
            JsonArray result = new JsonArray();
            for (JsonElement it : items) {
                if (!it.isJsonObject()) continue;
                JsonObject item = it.getAsJsonObject();
                JsonObject hit = new JsonObject();
                hit.addProperty("tid", item.has("tid") ? item.get("tid").getAsString() : "");
                hit.addProperty("name", item.has("name") ? item.get("name").getAsString() : (item.has("tid") ? "#"+item.get("tid").getAsString() : ""));
                hit.addProperty("model", "alex".equals(item.has("type") ? item.get("type").getAsString() : "") ? "slim" : "classic");
                hit.addProperty("type", item.has("type") ? item.get("type").getAsString() : "skin");
                hit.addProperty("source", "littleskin");
                hit.addProperty("uploader", item.has("uploader") ? item.get("uploader").getAsString() : "");
                hit.addProperty("nickname", item.has("nickname") ? item.get("nickname").getAsString() : "");
                hit.addProperty("likes", item.has("likes") ? item.get("likes").getAsInt() : 0);
                hit.addProperty("hd", item.has("hd") && item.get("hd").getAsBoolean());
                hit.addProperty("public", !item.has("public") || item.get("public").getAsBoolean());
                result.add(hit);
            }
            JsonObject resp = new JsonObject();
            resp.addProperty("page", json.has("current_page") ? json.get("current_page").getAsInt() : page);
            resp.addProperty("perPage", json.has("per_page") ? json.get("per_page").getAsInt() : perPage);
            resp.addProperty("total", json.has("to") ? json.get("to").getAsInt() : result.size());
            resp.addProperty("hasNext", json.has("next_page_url") && json.get("next_page_url").getAsString().length() > 0);
            resp.addProperty("hasPrev", json.has("prev_page_url") && json.get("prev_page_url").getAsString().length() > 0);
            resp.add("items", result);
            return resp;
        } catch (Exception e) {
            Log.w(TAG, "皮肤库列表加载失败", e);
            JsonObject err = new JsonObject();
            err.addProperty("error", e.getMessage());
            err.add("items", new JsonArray());
            return err;
        }
    }

    /** 获取纹理元数据（含 hash，用于拼出原图地址） */
    public JsonObject getTextureMeta(String tid) {
        try {
            String urlStr = LITTLESKIN_HOST + "/texture/" + UriEncode(tid);
            String body = httpGet(urlStr, headers());
            if (body == null) throw new Exception("HTTP 请求失败");
            JsonObject json = JsonParser.parseString(body).getAsJsonObject();
            JsonObject result = new JsonObject();
            result.addProperty("tid", json.has("tid") ? json.get("tid").getAsString() : "");
            result.addProperty("name", json.has("name") ? json.get("name").getAsString() : "");
            result.addProperty("model", "alex".equals(json.has("type") ? json.get("type").getAsString() : "") ? "slim" : "classic");
            result.addProperty("type", json.has("type") ? json.get("type").getAsString() : "skin");
            result.addProperty("hash", json.has("hash") ? json.get("hash").getAsString() : "");
            result.addProperty("size", json.has("size") ? json.get("size").getAsLong() : 0);
            result.addProperty("hd", json.has("hd") && json.get("hd").getAsBoolean());
            result.addProperty("likes", json.has("likes") ? json.get("likes").getAsInt() : 0);
            result.addProperty("uploader", json.has("uploader") ? json.get("uploader").getAsString() : "");
            result.addProperty("uploadAt", json.has("upload_at") ? json.get("upload_at").getAsString() : "");
            result.addProperty("protected", json.has("protected") && json.get("protected").getAsBoolean());
            result.addProperty("url", json.has("hash") && !json.get("hash").getAsString().isEmpty()
                    ? LITTLESKIN_HOST + "/textures/" + json.get("hash").getAsString() : "");
            return result;
        } catch (Exception e) {
            Log.w(TAG, "获取皮肤信息失败", e);
            JsonObject err = new JsonObject();
            err.addProperty("error", e.getMessage());
            return err;
        }
    }

    /** 把在线皮肤下载到本地皮肤库 */
    public JsonObject downloadSkin(String tid, String name, String explicitUrl, String explicitModel) {
        ensureDirs();
        JsonObject meta = new JsonObject();
        if (explicitUrl != null && !explicitUrl.isEmpty()) {
            meta.addProperty("url", explicitUrl);
            meta.addProperty("name", name != null ? name : tid);
            meta.addProperty("model", explicitModel != null ? explicitModel : "classic");
        } else {
            meta = getTextureMeta(tid);
        }
        if (meta.has("error")) {
            return meta; // 透传错误
        }
        String url = meta.has("url") ? meta.get("url").getAsString() : "";
        if (url.isEmpty()) {
            JsonObject err = new JsonObject();
            err.addProperty("error", "该皮肤未提供可用的纹理地址");
            return err;
        }
        String safeName = sanitize(meta.has("name") ? meta.get("name").getAsString() : tid);
        String model = meta.has("model") ? meta.get("model").getAsString() : "classic";
        String destPath = getLibraryDir() + File.separator + safeName + "-" + tid + ".png";
        try {
            downloadTo(url, destPath, headers());
            JsonObject result = new JsonObject();
            result.addProperty("path", destPath);
            result.addProperty("name", meta.has("name") ? meta.get("name").getAsString() : safeName);
            result.addProperty("model", model);
            result.addProperty("tid", tid);
            result.addProperty("url", url);
            return result;
        } catch (Exception e) {
            JsonObject err = new JsonObject();
            err.addProperty("error", e.getMessage());
            return err;
        }
    }

    /** 把在线披风下载到本地披风目录 */
    public JsonObject downloadCape(String tid, String name, String explicitUrl) {
        ensureDirs();
        JsonObject meta = new JsonObject();
        if (explicitUrl != null && !explicitUrl.isEmpty()) {
            meta.addProperty("url", explicitUrl);
            meta.addProperty("name", name != null ? name : tid);
        } else {
            meta = getTextureMeta(tid);
        }
        if (meta.has("error")) return meta;
        String url = meta.has("url") ? meta.get("url").getAsString() : "";
        if (url.isEmpty()) {
            JsonObject err = new JsonObject();
            err.addProperty("error", "披风未提供可用的纹理地址");
            return err;
        }
        String safeName = sanitize(meta.has("name") ? meta.get("name").getAsString() : "cape-" + tid);
        String destPath = getCapeDir() + File.separator + safeName + "-" + tid + ".png";
        try {
            downloadTo(url, destPath, headers());
            JsonObject result = new JsonObject();
            result.addProperty("path", destPath);
            result.addProperty("name", meta.has("name") ? meta.get("name").getAsString() : safeName);
            result.addProperty("tid", tid);
            result.addProperty("url", url);
            return result;
        } catch (Exception e) {
            JsonObject err = new JsonObject();
            err.addProperty("error", e.getMessage());
            return err;
        }
    }

    // ─────────── 离线皮肤 ───────────

    /** 随机 Steve / Alex 皮肤（下载到本地） */
    public JsonObject randomOfflineSkin(String model) {
        ensureDirs();
        String key = "slim".equals(model) ? "slim" : "classic";
        String[] sources = "slim".equals(key) ? OFFLINE_SLIM : OFFLINE_CLASSIC;
        String lastError = "";
        for (String src : sources) {
            try {
                String dest = getOfflineDir() + File.separator + "random-" + key + ".png";
                downloadTo(src, dest, new java.util.HashMap<>());
                JsonObject result = new JsonObject();
                result.addProperty("path", dest);
                result.addProperty("model", key);
                result.addProperty("name", "slim".equals(key) ? "Alex" : "Steve");
                result.addProperty("url", src);
                return result;
            } catch (Exception e) {
                lastError = e.getMessage();
            }
        }
        JsonObject err = new JsonObject();
        err.addProperty("error", "随机皮肤下载失败，请检查网络：" + lastError);
        return err;
    }

    /** 导入本地皮肤文件 */
    public JsonObject importSkin(String filePath, String model) {
        ensureDirs();
        String src = filePath != null ? filePath.trim() : "";
        if (src.isEmpty()) {
            JsonObject err = new JsonObject();
            err.addProperty("error", "皮肤文件不存在");
            return err;
        }
        File srcFile = new File(src);
        if (!srcFile.exists()) {
            JsonObject err = new JsonObject();
            err.addProperty("error", "皮肤文件不存在: " + src);
            return err;
        }
        String ext = getFileExtension(src).toLowerCase();
        if (!ext.equals(".png") && !ext.equals(".jpg") && !ext.equals(".jpeg")) {
            JsonObject err = new JsonObject();
            err.addProperty("error", "仅支持 PNG / JPG 格式的皮肤文件");
            return err;
        }
        String base = srcFile.getName();
        if (ext.length() < base.length()) base = base.substring(0, base.length() - ext.length());
        base = sanitize(base);
        String destPath = getLibraryDir() + File.separator + base + "-" + System.currentTimeMillis() + ext;
        try {
            copyFile(srcFile.getAbsolutePath(), destPath);
            JsonObject result = new JsonObject();
            result.addProperty("path", destPath);
            result.addProperty("model", "slim".equals(model) ? "slim" : "classic");
            result.addProperty("name", srcFile.getName());
            return result;
        } catch (Exception e) {
            JsonObject err = new JsonObject();
            err.addProperty("error", e.getMessage());
            return err;
        }
    }

    /** 列出本地皮肤库 */
    public JsonArray listLocalSkins() {
        ensureDirs();
        JsonArray result = new JsonArray();
        for (String dir : new String[]{getLibraryDir(), getOfflineDir()}) {
            File d = new File(dir);
            if (!d.exists() || !d.isDirectory()) continue;
            File[] entries = d.listFiles();
            if (entries == null) continue;
            for (File entry : entries) {
                if (!entry.isFile()) continue;
                String ext = getFileExtension(entry.getName()).toLowerCase();
                if (!ext.equals(".png") && !ext.equals(".jpg") && !ext.equals(".jpeg")) continue;
                JsonObject item = new JsonObject();
                item.addProperty("path", entry.getAbsolutePath());
                String name = entry.getName();
                if (ext.length() < name.length()) name = name.substring(0, name.length() - ext.length());
                item.addProperty("name", name);
                item.addProperty("size", entry.length());
                item.addProperty("mtime", entry.lastModified());
                item.addProperty("model", name.toLowerCase().contains("alex") || name.toLowerCase().contains("slim") ? "slim" : "classic");
                item.addProperty("cape", false);
                result.add(item);
            }
        }
        // 披风单独列出
        File capeDir = new File(getCapeDir());
        if (capeDir.exists() && capeDir.isDirectory()) {
            File[] capeEntries = capeDir.listFiles();
            if (capeEntries != null) {
                for (File entry : capeEntries) {
                    if (!entry.isFile()) continue;
                    String ext = getFileExtension(entry.getName()).toLowerCase();
                    if (!ext.equals(".png") && !ext.equals(".jpg") && !ext.equals(".jpeg")) continue;
                    JsonObject item = new JsonObject();
                    item.addProperty("path", entry.getAbsolutePath());
                    String name = entry.getName();
                    if (ext.length() < name.length()) name = name.substring(0, name.length() - ext.length());
                    item.addProperty("name", name);
                    item.addProperty("size", entry.length());
                    item.addProperty("mtime", entry.lastModified());
                    item.addProperty("model", "classic");
                    item.addProperty("cape", true);
                    result.add(item);
                }
            }
        }
        // 按 mtime 倒序
        JsonArray sorted = new JsonArray();
        List<JsonObject> list = new ArrayList<>();
        for (int i = 0; i < result.size(); i++) list.add(result.get(i).getAsJsonObject());
        list.sort((a, b) -> Long.compare(b.get("mtime").getAsLong(), a.get("mtime").getAsLong()));
        for (JsonObject o : list) sorted.add(o);
        return sorted;
    }

    /** 删除本地皮肤 */
    public boolean removeLocalSkin(String filePath) {
        String full = filePath != null ? filePath.trim() : "";
        if (full.isEmpty()) return false;
        String skinsDir = getSkinsDir();
        if (!full.startsWith(skinsDir)) return false;
        File f = new File(full);
        return f.delete();
    }

    // ─────────── HTTP 工具 ───────────

    private String httpGet(String urlStr, java.util.Map<String, String> extraHeaders) {
        try {
            HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
            conn.setRequestProperty("User-Agent", "AllayLauncher/1.0");
            conn.setRequestProperty("Accept", "application/json");
            if (extraHeaders != null) {
                for (java.util.Map.Entry<String, String> e : extraHeaders.entrySet()) {
                    conn.setRequestProperty(e.getKey(), e.getValue());
                }
            }
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(15000);
            int code = conn.getResponseCode();
            if (code != 200) return null;
            InputStream is = conn.getInputStream();
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            while ((n = is.read(buf)) != -1) baos.write(buf, 0, n);
            is.close();
            return baos.toString(StandardCharsets.UTF_8.name());
        } catch (Exception e) {
            Log.w(TAG, "HTTP GET 失败: " + urlStr, e);
            return null;
        }
    }

    private void downloadTo(String urlStr, String destPath,
                            java.util.Map<String, String> extraHeaders) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setRequestProperty("User-Agent", "AllayLauncher/1.0");
        if (extraHeaders != null) {
            for (java.util.Map.Entry<String, String> e : extraHeaders.entrySet()) {
                conn.setRequestProperty(e.getKey(), e.getValue());
            }
        }
        conn.setConnectTimeout(30000);
        conn.setReadTimeout(30000);
        int code = conn.getResponseCode();
        if (code != 200) throw new Exception("HTTP " + code + ": " + urlStr);
        File dest = new File(destPath);
        dest.getParentFile().mkdirs();
        try (InputStream is = conn.getInputStream();
             FileOutputStream fos = new FileOutputStream(dest)) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = is.read(buf)) != -1) fos.write(buf, 0, n);
        }
        if (new File(destPath).length() < 64) {
            new File(destPath).delete();
            throw new Exception("下载到的皮肤文件无效");
        }
    }

    private void copyFile(String srcPath, String destPath) throws Exception {
        File src = new File(srcPath);
        File dest = new File(destPath);
        dest.getParentFile().mkdirs();
        try (InputStream is = new FileInputStream(src);
             FileOutputStream fos = new FileOutputStream(dest)) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = is.read(buf)) != -1) fos.write(buf, 0, n);
        }
    }

    // ─────────── 工具 ───────────

    private static String sanitize(String name) {
        if (name == null || name.isEmpty()) return "skin";
        return name.replaceAll("[\\\\/:*?\"<>|\\s]+", "_")
                .replaceAll("_+", "_")
                .substring(0, Math.min(60, name.length()));
    }

    private static String UriEncode(String s) {
        try {
            return java.net.URLEncoder.encode(s, StandardCharsets.UTF_8.name());
        } catch (Exception e) {
            return s;
        }
    }

    private static String getFileExtension(String filename) {
        int dot = filename.lastIndexOf('.');
        return dot >= 0 ? filename.substring(dot) : "";
    }
}
