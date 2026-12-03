package com.aurorastudio.allaylauncher;

import android.content.Context;
import android.util.Log;

import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

/**
 * 整合包导入与实例管理。
 *
 * 目前支持 Modrinth 的 .mrpack（modrinth.index.json）：
 * 1. 解析游戏版本 / 加载器 / 待下载文件清单；
 * 2. 安装对应 Minecraft 原版与加载器；
 * 3. 生成一个可启动的版本（复制加载器版本的 json/jar）；
 * 4. 把 mod 与 overrides 写入 instances/&lt;实例&gt;，启动时作为 gameDir。
 */
public class ModpackInstaller {

    private static final String TAG = "ModpackInstaller";

    public interface Progress {
        void onProgress(int percent, String message);
    }

    private static final class Pack {
        String format = "modrinth";
        String name;
        String version;
        String gameVersion;
        String loader;
        String loaderVersion;
        JsonArray files = new JsonArray();
        int overrideCount;
        long totalSize;
    }

    // ==================== 解析 ====================

    public static JsonObject inspect(File zipFile) throws Exception {
        Pack pack = readPack(zipFile);
        JsonObject result = new JsonObject();
        result.addProperty("format", pack.format);
        result.addProperty("name", pack.name);
        result.addProperty("version", pack.version);
        result.addProperty("gameVersion", pack.gameVersion);
        if (pack.loader != null) {
            result.addProperty("loader", pack.loader);
            result.addProperty("loaderVersion", pack.loaderVersion);
        }
        JsonArray files = new JsonArray();
        for (JsonElement el : pack.files) {
            if (!el.isJsonObject()) continue;
            JsonObject f = el.getAsJsonObject();
            JsonObject item = new JsonObject();
            item.addProperty("path", f.has("path") ? f.get("path").getAsString() : "");
            item.addProperty("size", f.has("fileSize") ? f.get("fileSize").getAsLong() : 0);
            files.add(item);
        }
        result.add("files", files);
        result.addProperty("overrides", pack.overrideCount);
        result.addProperty("totalSize", pack.totalSize);
        return result;
    }

    private static Pack readPack(File zipFile) throws Exception {
        if (zipFile == null || !zipFile.isFile()) {
            throw new Exception("整合包文件不存在");
        }
        try (ZipFile zip = new ZipFile(zipFile)) {
            ZipEntry indexEntry = zip.getEntry("modrinth.index.json");
            if (indexEntry == null) {
                throw new Exception("不支持的整合包：缺少 modrinth.index.json（目前仅支持 Modrinth .mrpack）");
            }
            JsonObject root = JsonParser.parseString(
                    readString(zip.getInputStream(indexEntry))).getAsJsonObject();

            Pack pack = new Pack();
            pack.name = root.has("name") ? root.get("name").getAsString() : zipFile.getName();
            pack.version = root.has("versionId") ? root.get("versionId").getAsString() : "";
            JsonObject deps = root.has("dependencies")
                    ? root.getAsJsonObject("dependencies") : new JsonObject();
            if (!deps.has("minecraft")) {
                throw new Exception("整合包缺少 minecraft 依赖版本");
            }
            pack.gameVersion = deps.get("minecraft").getAsString();
            if (deps.has("fabric-loader")) {
                pack.loader = "fabric";
                pack.loaderVersion = deps.get("fabric-loader").getAsString();
            } else if (deps.has("quilt-loader")) {
                pack.loader = "quilt";
                pack.loaderVersion = deps.get("quilt-loader").getAsString();
            } else if (deps.has("neoforge")) {
                pack.loader = "neoforge";
                pack.loaderVersion = deps.get("neoforge").getAsString();
            } else if (deps.has("forge")) {
                pack.loader = "forge";
                pack.loaderVersion = deps.get("forge").getAsString();
            }

            if (root.has("files") && root.get("files").isJsonArray()) {
                pack.files = root.getAsJsonArray("files");
            }
            for (JsonElement el : pack.files) {
                if (!el.isJsonObject()) continue;
                JsonObject f = el.getAsJsonObject();
                if (f.has("fileSize")) pack.totalSize += f.get("fileSize").getAsLong();
            }
            for (ZipEntry entry : java.util.Collections.list(zip.entries())) {
                String name = entry.getName();
                if (!entry.isDirectory()
                        && (name.startsWith("overrides/") || name.startsWith("client-overrides/"))) {
                    pack.overrideCount++;
                }
            }
            return pack;
        }
    }

    // ==================== 导入 ====================

    public static JsonObject importPack(Context context, File zipFile, String requestedId,
                                        boolean includeOptional, Progress callback) throws Exception {
        Pack pack = readPack(zipFile);
        String instanceId = sanitizeId(requestedId != null && !requestedId.trim().isEmpty()
                ? requestedId : pack.name);
        if (instanceId.isEmpty()) {
            instanceId = "modpack-" + System.currentTimeMillis();
        }

        VersionService versionService = new VersionService(context);
        DownloadService downloadService = new DownloadService(context, null);
        Progress cb = callback != null ? callback : (p, m) -> {};

        // 1. 基础游戏版本
        File baseJar = new File(Paths.getVersionDir(context, pack.gameVersion),
                pack.gameVersion + ".jar");
        if (!baseJar.isFile()) {
            cb.onProgress(1, "安装 Minecraft " + pack.gameVersion);
            VersionInstaller.install(pack.gameVersion, versionService,
                    (stage, si, percent, message) ->
                            cb.onProgress(Math.min(30, 1 + percent * 29 / 100), message),
                    downloadService);
        }

        // 2. 加载器
        String sourceVersionId = pack.gameVersion;
        if (pack.loader != null) {
            if (pack.loaderVersion == null || pack.loaderVersion.isEmpty()) {
                throw new Exception("整合包未指定 " + pack.loader + " 版本");
            }
            sourceVersionId = LoaderInstaller.buildVersionId(
                    pack.loader, pack.loaderVersion, pack.gameVersion);
            File loaderJar = new File(Paths.getVersionDir(context, sourceVersionId),
                    sourceVersionId + ".jar");
            if (!loaderJar.isFile()) {
                cb.onProgress(31, "安装 " + pack.loader + " " + pack.loaderVersion);
                LoaderInstaller.install(pack.loader, pack.loaderVersion, pack.gameVersion,
                        versionService, downloadService,
                        (stage, si, percent, message) ->
                                cb.onProgress(31 + percent * 24 / 100, message));
            }
        }

        // 3. 生成整合包版本（复制加载器版本的 json / jar，改写 id）
        cb.onProgress(56, "创建实例版本 " + instanceId);
        File sourceDir = new File(Paths.getVersionDir(context, sourceVersionId));
        File targetDir = new File(Paths.getVersionDir(context, instanceId));
        targetDir.mkdirs();
        File sourceJson = new File(sourceDir, sourceVersionId + ".json");
        if (!sourceJson.isFile()) {
            throw new Exception("加载器版本文件缺失: " + sourceVersionId);
        }
        JsonObject versionJson = JsonParser.parseString(readString(sourceJson)).getAsJsonObject();
        versionJson.addProperty("id", instanceId);
        try (FileOutputStream fos = new FileOutputStream(new File(targetDir, instanceId + ".json"))) {
            fos.write(new Gson().toJson(versionJson).getBytes("UTF-8"));
        }
        File sourceJar = new File(sourceDir, sourceVersionId + ".jar");
        if (!sourceJar.isFile()) {
            throw new Exception("游戏本体文件缺失: " + sourceJar.getName());
        }
        copyFile(sourceJar, new File(targetDir, instanceId + ".jar"));

        // 4. 实例目录与 overrides
        File instanceDir = new File(Paths.getInstanceDir(context, instanceId));
        new File(instanceDir, "mods").mkdirs();
        new File(instanceDir, "config").mkdirs();
        cb.onProgress(58, "解压覆盖文件");
        extractOverrides(zipFile, instanceDir);

        // 5. 下载整合包文件
        int total = 0;
        int done = 0;
        for (JsonElement el : pack.files) {
            if (!el.isJsonObject()) continue;
            JsonObject f = el.getAsJsonObject();
            String env = "required";
            if (f.has("env") && f.get("env").isJsonObject()) {
                JsonObject envObj = f.getAsJsonObject("env");
                if (envObj.has("client")) env = envObj.get("client").getAsString();
            }
            if ("unsupported".equals(env)) continue;
            if ("optional".equals(env) && !includeOptional) continue;
            total++;
        }
        int index = 0;
        for (JsonElement el : pack.files) {
            JsonObject f = el.getAsJsonObject();
            String env = "required";
            if (f.has("env") && f.get("env").isJsonObject()) {
                JsonObject envObj = f.getAsJsonObject("env");
                if (envObj.has("client")) env = envObj.get("client").getAsString();
            }
            if ("unsupported".equals(env)) continue;
            if ("optional".equals(env) && !includeOptional) continue;

            String path = f.has("path") ? f.get("path").getAsString() : null;
            if (path == null || !isSafeRelativePath(path)) {
                Log.w(TAG, "跳过非法路径: " + path);
                continue;
            }
            // Crash Assistant 依赖在 Android 上不可用的 app_process64 / GLFW 桩，
            // 会在启动阶段直接崩溃；整合包导入时跳过它。
            String fileName = path.substring(path.lastIndexOf('/') + 1).toLowerCase(Locale.ROOT);
            if (fileName.startsWith("crashassistant") || fileName.startsWith("crash-assistant")) {
                Log.i(TAG, "跳过 Android 不兼容的 Crash Assistant: " + path);
                continue;
            }
            // Controlify 会自行初始化 SDL 并接管鼠标事件，导致启动器注入的点击失效
            if (fileName.startsWith("controlify")) {
                Log.i(TAG, "跳过与触控输入冲突的 Controlify: " + path);
                continue;
            }
            String url = pickDownloadUrl(f);
            if (url == null) {
                Log.w(TAG, "跳过无下载地址的文件: " + path);
                continue;
            }
            long size = f.has("fileSize") ? f.get("fileSize").getAsLong() : 0;
            String sha1 = null;
            if (f.has("hashes") && f.get("hashes").isJsonObject()) {
                JsonObject hashes = f.getAsJsonObject("hashes");
                if (hashes.has("sha1")) sha1 = hashes.get("sha1").getAsString();
            }
            File dest = new File(instanceDir, path);
            if (dest.isFile() && (size <= 0 || dest.length() == size)) {
                done++;
            } else {
                int percent = 60 + (total > 0 ? index * 35 / total : 0);
                cb.onProgress(percent, "下载 " + dest.getName() + " (" + (index + 1) + "/" + total + ")");
                downloadFile(url, dest, sha1, size);
                done++;
            }
            index++;
        }

        // 6. 实例元数据
        JsonObject meta = new JsonObject();
        meta.addProperty("id", instanceId);
        meta.addProperty("name", pack.name);
        meta.addProperty("gameVersion", pack.gameVersion);
        if (pack.loader != null) {
            meta.addProperty("loader", pack.loader);
            meta.addProperty("loaderVersion", pack.loaderVersion);
        }
        JsonObject modpack = new JsonObject();
        modpack.addProperty("format", pack.format);
        modpack.addProperty("version", pack.version);
        meta.add("modpack", modpack);
        meta.addProperty("importedAt", System.currentTimeMillis());
        writeJson(new File(instanceDir, "instance.json"), meta);

        cb.onProgress(100, "整合包导入完成");
        JsonObject result = new JsonObject();
        result.addProperty("success", true);
        result.addProperty("instanceId", instanceId);
        result.addProperty("versionId", instanceId);
        result.addProperty("files", done);
        result.addProperty("totalFiles", total);
        return result;
    }

    private static void extractOverrides(File zipFile, File instanceDir) throws IOException {
        try (ZipFile zip = new ZipFile(zipFile)) {
            for (ZipEntry entry : java.util.Collections.list(zip.entries())) {
                String name = entry.getName();
                String prefix = null;
                if (name.startsWith("overrides/")) prefix = "overrides/";
                else if (name.startsWith("client-overrides/")) prefix = "client-overrides/";
                if (prefix == null) continue;
                String relative = name.substring(prefix.length());
                if (relative.isEmpty() || !isSafeRelativePath(relative)) continue;
                File dest = new File(instanceDir, relative);
                if (entry.isDirectory()) {
                    dest.mkdirs();
                    continue;
                }
                File parent = dest.getParentFile();
                if (parent != null) parent.mkdirs();
                try (InputStream in = zip.getInputStream(entry);
                     OutputStream out = new FileOutputStream(dest)) {
                    copy(in, out);
                }
            }
        }
    }

    // ==================== 实例管理 ====================

    public static JsonArray listInstances(Context context) {
        JsonArray result = new JsonArray();
        File root = new File(Paths.getMinecraftRoot(context), "instances");
        File[] dirs = root.listFiles(File::isDirectory);
        if (dirs == null) return result;
        java.util.Arrays.sort(dirs, (a, b) -> a.getName().compareToIgnoreCase(b.getName()));
        for (File dir : dirs) {
            JsonObject meta = readInstanceMeta(dir);
            meta.addProperty("id", dir.getName());
            result.add(meta);
        }
        return result;
    }

    public static JsonObject instanceInfo(Context context, String instanceId) {
        File dir = new File(Paths.getInstanceDir(context, instanceId));
        JsonObject meta = readInstanceMeta(dir);
        meta.addProperty("id", instanceId);
        meta.addProperty("path", dir.getAbsolutePath());
        return meta;
    }

    public static JsonObject createInstance(Context context, String instanceId, JsonObject options) {
        JsonObject result = new JsonObject();
        String id = sanitizeId(instanceId);
        if (id.isEmpty()) {
            result.addProperty("success", false);
            result.addProperty("error", "实例 ID 不能为空");
            return result;
        }
        File dir = new File(Paths.getInstanceDir(context, id));
        if (dir.exists()) {
            result.addProperty("success", false);
            result.addProperty("error", "实例已存在: " + id);
            return result;
        }
        dir.mkdirs();
        new File(dir, "mods").mkdirs();
        JsonObject meta = new JsonObject();
        meta.addProperty("id", id);
        meta.addProperty("name", options != null && options.has("name")
                ? options.get("name").getAsString() : id);
        if (options != null && options.has("notes")) {
            meta.addProperty("notes", options.get("notes").getAsString());
        }
        writeJson(new File(dir, "instance.json"), meta);
        result.addProperty("success", true);
        result.addProperty("instanceId", id);
        return result;
    }

    public static boolean removeInstance(Context context, String instanceId) {
        File dir = new File(Paths.getInstanceDir(context, instanceId));
        boolean ok = deleteRecursively(dir);
        // 同时清理由整合包生成的版本，避免版本列表残留
        File versionDir = new File(Paths.getVersionsDir(context), instanceId);
        if (versionDir.isDirectory()) deleteRecursively(versionDir);
        return ok;
    }

    public static JsonObject updateInstanceMeta(Context context, String instanceId, JsonObject patch) {
        JsonObject result = new JsonObject();
        File dir = new File(Paths.getInstanceDir(context, instanceId));
        if (!dir.isDirectory()) {
            result.addProperty("success", false);
            result.addProperty("error", "实例不存在: " + instanceId);
            return result;
        }
        JsonObject meta = readInstanceMeta(dir);
        meta.addProperty("id", instanceId);
        if (patch != null) {
            for (String key : patch.keySet()) {
                meta.add(key, patch.get(key));
            }
        }
        writeJson(new File(dir, "instance.json"), meta);
        result.addProperty("success", true);
        return result;
    }

    public static boolean cloneInstance(Context context, String instanceId, String newId) {
        String target = sanitizeId(newId);
        if (target.isEmpty()) return false;
        File source = new File(Paths.getInstanceDir(context, instanceId));
        File dest = new File(Paths.getInstanceDir(context, target));
        if (!source.isDirectory() || dest.exists()) return false;
        try {
            copyTree(source, dest);
            JsonObject meta = readInstanceMeta(dest);
            meta.addProperty("id", target);
            writeJson(new File(dest, "instance.json"), meta);
            return true;
        } catch (IOException e) {
            Log.e(TAG, "复制实例失败", e);
            return false;
        }
    }

    public static JsonArray instanceWorlds(Context context, String instanceId) {
        JsonArray result = new JsonArray();
        File saves = new File(Paths.getInstanceDir(context, instanceId), "saves");
        File[] dirs = saves.listFiles(File::isDirectory);
        if (dirs == null) return result;
        java.util.Arrays.sort(dirs, (a, b) -> Long.compare(b.lastModified(), a.lastModified()));
        for (File dir : dirs) {
            JsonObject world = new JsonObject();
            world.addProperty("name", dir.getName());
            world.addProperty("folder", dir.getName());
            world.addProperty("path", dir.getAbsolutePath());
            world.addProperty("lastPlayed", dir.lastModified());
            result.add(world);
        }
        return result;
    }

    private static JsonObject readInstanceMeta(File dir) {
        File metaFile = new File(dir, "instance.json");
        if (metaFile.isFile()) {
            try {
                return JsonParser.parseString(readString(metaFile)).getAsJsonObject();
            } catch (Throwable ignored) {
            }
        }
        JsonObject meta = new JsonObject();
        meta.addProperty("name", dir.getName());
        return meta;
    }

    // ==================== 下载 ====================

    private static String pickDownloadUrl(JsonObject file) {
        if (!file.has("downloads") || !file.get("downloads").isJsonArray()) return null;
        for (JsonElement el : file.getAsJsonArray("downloads")) {
            String url = el.getAsString();
            if (url.startsWith("https://") || url.startsWith("http://")) return url;
        }
        return null;
    }

    private static void downloadFile(String urlStr, File dest, String sha1, long size)
            throws Exception {
        File parent = dest.getParentFile();
        if (parent != null) parent.mkdirs();
        String resolved = DownloadService.resolveMirror(urlStr);
        Exception last = null;
        for (int attempt = 0; attempt < 3; attempt++) {
            try {
                HttpURLConnection conn = (HttpURLConnection) new URL(resolved).openConnection();
                conn.setConnectTimeout(20000);
                conn.setReadTimeout(120000);
                conn.setInstanceFollowRedirects(true);
                conn.setRequestProperty("User-Agent", "AllayLauncher/1.0");
                int code = conn.getResponseCode();
                if (code != 200) {
                    throw new IOException("HTTP " + code);
                }
                File tmp = new File(dest.getAbsolutePath() + ".part");
                try (InputStream in = conn.getInputStream();
                     FileOutputStream out = new FileOutputStream(tmp)) {
                    copy(in, out);
                }
                if (sha1 != null && !sha1.isEmpty()) {
                    String actual = sha1(tmp);
                    if (!sha1.equalsIgnoreCase(actual)) {
                        tmp.delete();
                        throw new IOException("SHA1 校验失败: " + dest.getName());
                    }
                }
                if (!tmp.renameTo(dest)) {
                    tmp.delete();
                    throw new IOException("无法写入 " + dest.getName());
                }
                return;
            } catch (Exception e) {
                last = e;
                if (!resolved.equals(urlStr)) {
                    resolved = urlStr; // 下一轮改用源站
                }
                Thread.sleep(800L * (attempt + 1));
            }
        }
        throw last != null ? last : new Exception("下载失败: " + urlStr);
    }

    // ==================== 工具 ====================

    public static String sanitizeId(String raw) {
        if (raw == null) return "";
        String id = raw.trim().toLowerCase(Locale.ROOT)
                .replaceAll("[^a-z0-9._-]+", "-")
                .replaceAll("-{2,}", "-")
                .replaceAll("^-+|-+$", "");
        if (id.length() > 64) id = id.substring(0, 64);
        return id;
    }

    private static boolean isSafeRelativePath(String path) {
        if (path == null || path.isEmpty()) return false;
        if (path.startsWith("/") || path.startsWith("\\")) return false;
        String[] parts = path.replace('\\', '/').split("/");
        for (String part : parts) {
            if (part.equals("..") || part.equals(".")) return false;
        }
        return !path.contains(":");
    }

    private static String sha1(File file) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-1");
        try (InputStream in = new FileInputStream(file)) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) != -1) digest.update(buf, 0, n);
        }
        StringBuilder sb = new StringBuilder();
        for (byte b : digest.digest()) sb.append(String.format("%02x", b));
        return sb.toString();
    }

    private static String readString(File file) throws IOException {
        try (InputStream in = new FileInputStream(file)) {
            return readString(in);
        }
    }

    private static String readString(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        copy(in, out);
        return new String(out.toByteArray(), "UTF-8");
    }

    private static void copyFile(File src, File dst) throws IOException {
        File parent = dst.getParentFile();
        if (parent != null) parent.mkdirs();
        try (InputStream in = new FileInputStream(src);
             OutputStream out = new FileOutputStream(dst)) {
            copy(in, out);
        }
    }

    private static void copyTree(File src, File dst) throws IOException {
        if (src.isDirectory()) {
            dst.mkdirs();
            File[] children = src.listFiles();
            if (children != null) {
                for (File child : children) {
                    copyTree(child, new File(dst, child.getName()));
                }
            }
        } else {
            copyFile(src, dst);
        }
    }

    private static void copy(InputStream in, OutputStream out) throws IOException {
        byte[] buf = new byte[65536];
        int n;
        while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
    }

    private static void writeJson(File file, JsonObject json) {
        try (FileOutputStream fos = new FileOutputStream(file)) {
            fos.write(new Gson().toJson(json).getBytes("UTF-8"));
        } catch (IOException e) {
            Log.e(TAG, "写入 " + file.getName() + " 失败", e);
        }
    }

    private static boolean deleteRecursively(File file) {
        if (!file.exists()) return false;
        if (file.isDirectory()) {
            File[] children = file.listFiles();
            if (children != null) {
                for (File child : children) deleteRecursively(child);
            }
        }
        return file.delete();
    }
}
