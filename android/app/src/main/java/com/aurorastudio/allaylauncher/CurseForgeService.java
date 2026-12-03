package com.aurorastudio.allaylauncher;

import android.content.Context;
import android.util.Log;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * CurseForge v1 API 客户端。
 *
 * - 基址为官方 https://api.curseforge.com/v1；未配置 API Key 时自动切换到免密钥镜像
 *   https://mod.mcimirror.top/curseforge/v1
 * - 支持搜索项目、获取项目详情、获取文件列表等基础操作。
 */
public class CurseForgeService {

    private static final String TAG = "CurseForgeService";

    // 官方基址
    private static final String OFFICIAL_BASE = "https://api.curseforge.com/v1";
    // 免密钥镜像
    private static final String MIRROR_BASE = "https://mod.mcimirror.top/curseforge/v1";
    private static final String USER_AGENT = "AllayLauncher/1.0";

    /** Minecraft 在 CurseForge 中的游戏 ID */
    public static final int GAME_ID = 432;

    /** modLoaderType 映射 */
    public static final int MOD_LOADER_FORGE = 1;
    public static final int MOD_LOADER_FABRIC = 4;
    public static final int MOD_LOADER_QUILT = 5;
    public static final int MOD_LOADER_NEOFORGE = 6;

    /** classId 映射 */
    public static final int CLASS_MOD = 6;
    public static final int CLASS_MODPACK = 4471;
    public static final int CLASS_RESOURCEPACK = 12;
    public static final int CLASS_SHADER = 6552;
    public static final int CLASS_DATAPACK = 6945;

    // 内存缓存（TTL 30 分钟，单位毫秒）
    private static final long CACHE_TTL = 30 * 60 * 1000;
    private static final Map<String, CacheEntry> memoryCache = new java.util.HashMap<>();

    private static class CacheEntry {
        long time;
        Object value;
        CacheEntry(long time, Object value) { this.time = time; this.value = value; }
    }

    private final Context context;
    private String apiKey;

    public CurseForgeService(Context context) {
        this.context = context.getApplicationContext();
    }

    public void setApiKey(String key) {
        this.apiKey = key != null ? key.trim() : "";
    }

    // ─────────── 基址解析 ───────────

    private String resolveBase() {
        if (apiKey != null && !apiKey.isEmpty()) return OFFICIAL_BASE;
        return MIRROR_BASE;
    }

    // ─────────── HTTP ───────────

    private String httpGet(String path, java.util.Map<String, String> params) throws Exception {
        String base = resolveBase();
        StringBuilder urlBuilder = new StringBuilder(base);
        urlBuilder.append(path);
        if (params != null && !params.isEmpty()) {
            boolean first = true;
            for (java.util.Map.Entry<String, String> e : params.entrySet()) {
                if (e.getValue() == null || e.getValue().isEmpty()) continue;
                urlBuilder.append(first ? "?" : "&");
                urlBuilder.append(java.net.URLEncoder.encode(e.getKey(), "UTF-8"));
                urlBuilder.append("=");
                urlBuilder.append(java.net.URLEncoder.encode(e.getValue(), "UTF-8"));
                first = false;
            }
        }
        String urlStr = urlBuilder.toString();

        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setRequestProperty("User-Agent", USER_AGENT);
        conn.setRequestProperty("Accept", "application/json");
        if (apiKey != null && !apiKey.isEmpty()) {
            conn.setRequestProperty("x-api-key", apiKey);
        }
        conn.setConnectTimeout(20000);
        conn.setReadTimeout(30000);
        int code = conn.getResponseCode();
        if (code == 204) return null;
        if (code < 200 || code >= 300) {
            String detail = "";
            try {
                InputStream errIs = conn.getErrorStream();
                if (errIs != null) {
                    ByteArrayOutputStream baos = new ByteArrayOutputStream();
                    byte[] buf = new byte[1024];
                    int n;
                    while ((n = errIs.read(buf)) != -1) baos.write(buf, 0, n);
                    errIs.close();
                    detail = baos.toString(StandardCharsets.UTF_8.name()).trim();
                }
            } catch (Exception ignored) {}
            throw new Exception("CurseForge HTTP " + code + (detail.isEmpty() ? "" : ": " + detail));
        }
        InputStream is = conn.getInputStream();
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = is.read(buf)) != -1) baos.write(buf, 0, n);
        is.close();
        return baos.toString(StandardCharsets.UTF_8.name());
    }

    // ─────────── 带缓存的请求 ───────────

    private String cachedGet(String cacheKey, java.util.Map<String, String> params) throws Exception {
        long now = System.currentTimeMillis();
        CacheEntry hit = memoryCache.get(cacheKey);
        if (hit != null && now - hit.time < CACHE_TTL) {
            return (String) hit.value;
        }
        String result = httpGet("/" + cacheKey, params);
        memoryCache.put(cacheKey, new CacheEntry(now, result));
        return result;
    }

    // ─────────── 搜索项目 ───────────

    /**
     * 搜索模组项目。
     *
     * @param searchFilter  关键词搜索
     * @param classId       项目类型（6=mod, 4471=modpack 等）
     * @param gameVersion   游戏版本过滤
     * @param modLoaderType 加载器类型
     * @param sortField     排序字段
     * @param index         页码（从 0 开始）
     * @param pageSize      每页数量
     */
    public JsonObject searchMods(String searchFilter, Integer classId, String gameVersion,
                                  Integer modLoaderType, Integer sortField,
                                  int index, int pageSize) {
        try {
            java.util.Map<String, String> params = new java.util.HashMap<>();
            params.put("gameId", String.valueOf(GAME_ID));
            if (searchFilter != null && !searchFilter.isEmpty())
                params.put("searchFilter", searchFilter.trim());
            if (classId != null) params.put("classId", String.valueOf(classId));
            if (gameVersion != null && !gameVersion.isEmpty())
                params.put("gameVersion", gameVersion);
            if (modLoaderType != null) params.put("modLoaderType", String.valueOf(modLoaderType));
            if (sortField != null) params.put("sortField", String.valueOf(sortField));
            params.put("index", String.valueOf(index));
            params.put("pageSize", String.valueOf(Math.min(50, Math.max(1, pageSize))));

            String body = httpGet("/mods/search", params);
            if (body == null) return emptySearchResult();
            JsonObject json = JsonParser.parseString(body).getAsJsonObject();
            JsonArray data = json.has("data") ? json.get("data").getAsJsonArray() : new JsonArray();
            JsonObject pagination = json.has("pagination") ? json.get("pagination").getAsJsonObject() : null;

            JsonArray hits = new JsonArray();
            for (JsonElement itemEl : data) {
                if (!itemEl.isJsonObject()) continue;
                hits.add(normalizeMod(itemEl.getAsJsonObject()));
            }
            JsonObject result = new JsonObject();
            result.add("hits", hits);
            if (pagination != null) {
                result.addProperty("offset", pagination.has("index") ? pagination.get("index").getAsInt() : index);
                result.addProperty("limit", pagination.has("pageSize") ? pagination.get("pageSize").getAsInt() : pageSize);
                result.addProperty("total", pagination.has("totalCount") ? pagination.get("totalCount").getAsInt() : hits.size());
            } else {
                result.addProperty("offset", index);
                result.addProperty("limit", hits.size());
                result.addProperty("total", hits.size());
            }
            return result;
        } catch (Exception e) {
            Log.w(TAG, "CurseForge 搜索失败", e);
            JsonObject err = new JsonObject();
            err.addProperty("error", e.getMessage());
            err.add("hits", new JsonArray());
            return err;
        }
    }

    /** 获取单个项目详情 */
    public JsonObject getMod(String modId) {
        try {
            String body = httpGet("/mods/" + java.net.URLEncoder.encode(modId, "UTF-8"), null);
            if (body == null) return null;
            JsonObject json = JsonParser.parseString(body).getAsJsonObject();
            if (json.has("data") && json.get("data").isJsonObject()) {
                return normalizeMod(json.get("data").getAsJsonObject());
            }
            return null;
        } catch (Exception e) {
            Log.w(TAG, "获取项目详情失败: " + modId, e);
            return null;
        }
    }

    /** 获取项目的文件列表 */
    public JsonObject getModFiles(String modId, String gameVersion, Integer modLoaderType,
                                   int index, int pageSize) {
        try {
            java.util.Map<String, String> params = new java.util.HashMap<>();
            if (gameVersion != null && !gameVersion.isEmpty()) params.put("gameVersion", gameVersion);
            if (modLoaderType != null) params.put("modLoaderType", String.valueOf(modLoaderType));
            params.put("index", String.valueOf(index));
            params.put("pageSize", String.valueOf(Math.min(50, Math.max(1, pageSize))));

            String path = "/mods/" + java.net.URLEncoder.encode(modId, "UTF-8") + "/files";
            String body = httpGet(path, params);
            if (body == null) return emptyFileResult();
            JsonObject json = JsonParser.parseString(body).getAsJsonObject();
            JsonArray data = json.has("data") ? json.get("data").getAsJsonArray() : new JsonArray();
            JsonArray files = new JsonArray();
            for (JsonElement itemEl : data) {
                if (!itemEl.isJsonObject()) continue;
                files.add(normalizeFile(itemEl.getAsJsonObject()));
            }
            JsonObject result = new JsonObject();
            result.add("files", files);
            JsonObject pagination = new JsonObject();
            pagination.addProperty("index", index);
            pagination.addProperty("pageSize", files.size());
            pagination.addProperty("resultCount", files.size());
            pagination.addProperty("totalCount", files.size());
            result.add("pagination", pagination);
            return result;
        } catch (Exception e) {
            Log.w(TAG, "获取文件列表失败: " + modId, e);
            return emptyFileResult();
        }
    }

    /** 获取分类列表（带缓存） */
    public JsonArray getCategories() {
        try {
            String body = cachedGet("categories", new java.util.HashMap<String, String>() {{
                put("gameId", String.valueOf(GAME_ID));
            }});
            if (body == null) return new JsonArray();
            JsonObject json = JsonParser.parseString(body).getAsJsonObject();
            return json.has("data") ? json.get("data").getAsJsonArray() : new JsonArray();
        } catch (Exception e) {
            Log.w(TAG, "获取分类失败", e);
            return new JsonArray();
        }
    }

    // ─────────── 归一化 ───────────

    private JsonObject normalizeMod(JsonObject mod) {
        JsonObject result = new JsonObject();
        result.addProperty("id", String.valueOf(mod.has("id") ? mod.get("id").getAsInt() : 0));
        result.addProperty("title", mod.has("name") ? mod.get("name").getAsString() : "");
        result.addProperty("description", mod.has("summary") ? mod.get("summary").getAsString() : "");

        // 图标
        String iconUrl = "";
        if (mod.has("logo") && mod.get("logo").isJsonObject()) {
            JsonObject logo = mod.get("logo").getAsJsonObject();
            iconUrl = logo.has("thumbnailUrl") ? logo.get("thumbnailUrl").getAsString() : "";
            if (iconUrl.isEmpty() && logo.has("url")) iconUrl = logo.get("url").getAsString();
        }
        result.addProperty("icon", iconUrl);

        result.addProperty("downloads", mod.has("downloadCount") ? mod.get("downloadCount").getAsInt() : 0);

        // 项目类型
        int classId = mod.has("classId") ? mod.get("classId").getAsInt() : 0;
        result.addProperty("projectType", classIdToType(classId));

        // loaders
        JsonArray loaders = new JsonArray();
        if (mod.has("latestFilesIndexes") && mod.get("latestFilesIndexes").isJsonArray()) {
            Set<String> loaderSet = new HashSet<>();
            for (JsonElement idx : mod.get("latestFilesIndexes").getAsJsonArray()) {
                if (!idx.isJsonObject()) continue;
                int mlType = idx.getAsJsonObject().has("modLoader") ? idx.getAsJsonObject().get("modLoader").getAsInt() : 0;
                String slug = loaderTypeToSlug(mlType);
                if (!slug.isEmpty()) loaderSet.add(slug);
            }
            loaders.addAll(loaderSet.stream().collect(com.google.gson.JsonArray::new, com.google.gson.JsonArray::add, com.google.gson.JsonArray::addAll));
        }
        result.add("loaders", loaders);

        // gameVersions
        JsonArray gameVersions = new JsonArray();
        if (mod.has("latestFilesIndexes") && mod.get("latestFilesIndexes").isJsonArray()) {
            Set<String> verSet = new HashSet<>();
            for (JsonElement idx : mod.get("latestFilesIndexes").getAsJsonArray()) {
                if (!idx.isJsonObject()) continue;
                if (idx.getAsJsonObject().has("gameVersion") && !idx.getAsJsonObject().get("gameVersion").toString().equals("null")) {
                    verSet.add(idx.getAsJsonObject().get("gameVersion").getAsString());
                }
            }
            gameVersions.addAll(verSet.stream().collect(com.google.gson.JsonArray::new, com.google.gson.JsonArray::add, com.google.gson.JsonArray::addAll));
        }
        result.add("gameVersions", gameVersions);

        // author
        String author = "";
        if (mod.has("authors") && mod.get("authors").isJsonArray()
                && mod.get("authors").getAsJsonArray().size() > 0) {
            JsonObject firstAuthor = mod.get("authors").getAsJsonArray().get(0).getAsJsonObject();
            author = firstAuthor.has("name") ? firstAuthor.get("name").getAsString() : "";
        }
        result.addProperty("author", author);

        result.addProperty("provider", "curseforge");
        result.addProperty("slug", mod.has("slug") ? mod.get("slug").getAsString() : "");
        result.addProperty("dateModified", mod.has("dateModified") ? mod.get("dateModified").getAsString() : "");
        result.addProperty("websiteUrl", mod.has("links") && mod.get("links").isJsonObject()
                && mod.get("links").getAsJsonObject().has("websiteUrl")
                ? mod.get("links").getAsJsonObject().get("websiteUrl").getAsString() : "");

        return result;
    }

    private JsonObject normalizeFile(JsonObject file) {
        JsonObject result = new JsonObject();
        result.addProperty("id", String.valueOf(file.has("id") ? file.get("id").getAsInt() : 0));
        result.addProperty("modId", String.valueOf(file.has("modId") ? file.get("modId").getAsInt() : 0));
        result.addProperty("displayName", file.has("displayName") ? file.get("displayName").getAsString() :
                (file.has("fileName") ? file.get("fileName").getAsString() : ""));
        result.addProperty("fileName", file.has("fileName") ? file.get("fileName").getAsString() : "");
        int releaseType = file.has("releaseType") ? file.get("releaseType").getAsInt() : 1;
        result.addProperty("releaseType", releaseTypeToString(releaseType));
        result.addProperty("fileDate", file.has("fileDate") ? file.get("fileDate").getAsString() : "");
        result.addProperty("fileLength", file.has("fileLength") ? file.get("fileLength").getAsLong() : 0);
        result.addProperty("downloadUrl", file.has("downloadUrl") ? file.get("downloadUrl").getAsString() : "");

        // hashes
        JsonArray hashes = new JsonArray();
        if (file.has("hashes") && file.get("hashes").isJsonArray()) {
            for (JsonElement h : file.get("hashes").getAsJsonArray()) {
                if (h.isJsonObject()) hashes.add(h);
            }
        }
        result.add("hashes", hashes);

        // gameVersions
        JsonArray gvs = new JsonArray();
        if (file.has("gameVersions") && file.get("gameVersions").isJsonArray()) {
            for (JsonElement gv : file.get("gameVersions").getAsJsonArray()) {
                if (gv.isJsonPrimitive()) gvs.add(gv);
            }
        }
        result.add("gameVersions", gvs);

        // dependencies
        JsonArray deps = new JsonArray();
        if (file.has("dependencies") && file.get("dependencies").isJsonArray()) {
            for (JsonElement dep : file.get("dependencies").getAsJsonArray()) {
                if (!dep.isJsonObject()) continue;
                JsonObject d = new JsonObject();
                d.addProperty("modId", String.valueOf(dep.getAsJsonObject().has("modId") ? dep.getAsJsonObject().get("modId").getAsInt() : 0));
                int relType = dep.getAsJsonObject().has("relationType") ? dep.getAsJsonObject().get("relationType").getAsInt() : 3;
                d.addProperty("relationType", relationTypeToString(relType));
                deps.add(d);
            }
        }
        result.add("dependencies", deps);

        return result;
    }

    // ─────────── 类型映射 ───────────

    private String classIdToType(int classId) {
        switch (classId) {
            case 6: return "mod";
            case 4471: return "modpack";
            case 12: return "resourcepack";
            case 6552: return "shader";
            case 6945: return "datapack";
            default: return "";
        }
    }

    private String loaderTypeToSlug(int modLoaderType) {
        switch (modLoaderType) {
            case 1: return "forge";
            case 2: return "cauldron";
            case 3: return "liteloader";
            case 4: return "fabric";
            case 5: return "quilt";
            case 6: return "neoforge";
            default: return "";
        }
    }

    private String releaseTypeToString(int t) {
        switch (t) {
            case 1: return "release";
            case 2: return "beta";
            case 3: return "alpha";
            default: return "release";
        }
    }

    private String relationTypeToString(int t) {
        switch (t) {
            case 3: return "required";
            case 2: return "optional";
            case 5: return "incompatible";
            case 6: return "include";
            default: return "required";
        }
    }

    // ─────────── 工具 ───────────

    private JsonObject emptySearchResult() {
        JsonObject r = new JsonObject();
        r.add("hits", new JsonArray());
        r.addProperty("offset", 0);
        r.addProperty("limit", 0);
        r.addProperty("total", 0);
        return r;
    }

    private JsonObject emptyFileResult() {
        JsonObject r = new JsonObject();
        r.add("files", new JsonArray());
        JsonObject pagination = new JsonObject();
        pagination.addProperty("index", 0);
        pagination.addProperty("pageSize", 0);
        pagination.addProperty("resultCount", 0);
        pagination.addProperty("totalCount", 0);
        r.add("pagination", pagination);
        return r;
    }
}
