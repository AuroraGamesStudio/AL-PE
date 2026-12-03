package com.aurorastudio.allaylauncher;

import android.util.Log;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.io.File;
import java.io.FileWriter;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * 模组加载器安装器（Fabric / Quilt / Forge / NeoForge）。
 *
 * Android 限制：不能使用 ProcessBuilder 运行 Forge installer jar，
 * 因此 Fabric/Quilt 通过 profile JSON 直接安装；
 * Forge/NeoForge 需要用户手动下载 installer jar 运行一次（仅首次）。
 */
public class LoaderInstaller {

    private static final String TAG = "LoaderInstaller";

    public interface InstallProgress {
        void onProgress(int stage, int stageIndex, int percent, String message);
    }

    // ─────────── 公开接口 ───────────

    /**
     * @param loader   "fabric" / "quilt" / "forge" / "neoforge"
     * @param loaderVersion 如 "0.15.0"、"14.23.5.2860"
     * @param gameVersion 如 "1.20.1"
     */
    public static void install(String loader, String loaderVersion, String gameVersion,
                                VersionService versionService, DownloadService downloadService,
                                VersionInstaller.InstallProgress report) throws Exception {
        String id = buildVersionId(loader, loaderVersion, gameVersion);
        report.onProgress(0, 0, 2, "准备安装 " + loader);

        if ("fabric".equals(loader) || "quilt".equals(loader)) {
            installViaProfileJson(loader, loaderVersion, gameVersion, id, versionService, downloadService, report);
        } else if ("forge".equals(loader) || "neoforge".equals(loader)) {
            installViaDownloadedJson(loader, loaderVersion, gameVersion, id, versionService, downloadService, report);
        } else {
            throw new Exception("暂不支持的加载器: " + loader);
        }

        // 调用 VersionInstaller 补全依赖库和资源
        report.onProgress(0, 0, 85, "补全加载器依赖…");
        VersionInstaller.install(id, versionService, report, downloadService);

        report.onProgress(0, 0, 100, loader + " 安装完成: " + id);
    }

    public static String buildVersionId(String loader, String loaderVersion, String gameVersion) {
        switch (loader) {
            case "fabric":   return "fabric-loader-" + loaderVersion + "-" + gameVersion;
            case "quilt":    return "quilt-loader-" + loaderVersion + "-" + gameVersion;
            case "forge":    return gameVersion + "-forge-" + loaderVersion;
            case "neoforge": return "neoforge-" + loaderVersion;
            default:         return loader + "-" + loaderVersion;
        }
    }

    // ─────────── Fabric / Quilt：profile JSON ───────────

    private static void installViaProfileJson(String loader, String loaderVersion,
                                               String gameVersion, String versionId,
                                               VersionService versionService, DownloadService downloadService,
                                               VersionInstaller.InstallProgress report) throws Exception {
        String metaUrl = loader.equals("fabric")
                ? "https://meta.fabricmc.net/v2/versions/loader/" + gameVersion + "/" + loaderVersion + "/profile/json"
                : "https://meta.quiltmc.org/v3/versions/loader/" + gameVersion + "/" + loaderVersion + "/profile/json";

        report.onProgress(0, 0, 3, "获取 " + loader + " 版本信息…");
        JsonObject profileJson = fetchJson(metaUrl);
        if (!profileJson.has("inheritsFrom")) {
            throw new Exception(loader + " " + loaderVersion + " 不支持游戏版本 " + gameVersion);
        }

        // 合并父版本信息
        String inheritsFrom = profileJson.get("inheritsFrom").getAsString();
        JsonObject parentJson = versionService.getDetail(inheritsFrom);
        if (parentJson == null || parentJson.isJsonNull()) {
            // 尝试从 BMCLAPI 下载
            parentJson = downloadVersionJson(inheritsFrom, versionService, downloadService);
        }

        // 合并 parent + profile
        JsonObject merged = new JsonObject();
        merged.add("id", JsonParser.parseString(versionId));
        merged.add("arguments", mergeArgs(parentJson, profileJson));
        merged.add("libraries", mergeLibraries(parentJson, profileJson));
        merged.add("mainClass", profileJson.has("mainClass") ? profileJson.get("mainClass") : parentJson.get("mainClass"));
        merged.add("javaVersion", profileJson.has("javaVersion") ? profileJson.get("javaVersion") : parentJson.get("javaVersion"));
        merged.add("assetIndex", profileJson.has("assetIndex") ? profileJson.get("assetIndex") : parentJson.get("assetIndex"));
        merged.add("assets", profileJson.has("assets") ? profileJson.get("assets") : parentJson.get("assets"));
        merged.add("downloads", profileJson.has("downloads") ? profileJson.get("downloads") : parentJson.get("downloads"));
        merged.add("type", profileJson.has("type") ? profileJson.get("type") : parentJson.get("type"));
        merged.add("inheritsFrom", JsonParser.parseString(inheritsFrom));

        // 写版本 JSON
        File versionDir = new File(Paths.getVersionDir(versionService.getContext(), versionId));
        versionDir.mkdirs();
        File versionJson = new File(versionDir, versionId + ".json");
        try (FileWriter fw = new FileWriter(versionJson)) {
            fw.write(new com.google.gson.Gson().toJson(merged));
        }
        report.onProgress(0, 0, 10, loader + " 版本 JSON 已写入");
    }

    // ─────────── Forge / NeoForge：下载 installer jar（无法自动运行） ───────────

    /**
     * 尝试下载已预编译的版本 JSON（如果可用），否则提示用户手动运行 installer。
     */
    private static void installViaDownloadedJson(String loader, String loaderVersion,
                                                  String gameVersion, String versionId,
                                                  VersionService versionService, DownloadService downloadService,
                                                  VersionInstaller.InstallProgress report) throws Exception {
        // Forge 1.13+ 提供预编译的 version.json（maven 仓库）
        String mavenUrl = loader.equals("forge")
                ? "https://maven.minecraftforge.net/net/minecraftforge/forge/" + gameVersion + "-" + loaderVersion
                        + "/forge-" + gameVersion + "-" + loaderVersion + ".json"
                : "https://maven.neoforged.net/releases/net/neoforged/neoforge/" + loaderVersion
                        + "/neoforge-" + loaderVersion + ".json";

        try {
            report.onProgress(0, 0, 5, "尝试获取预编译版本信息…");
            JsonObject versionJson = fetchJson(mavenUrl);
            if (versionJson != null) {
                File versionDir = new File(Paths.getVersionDir(versionService.getContext(), versionId));
                versionDir.mkdirs();
                try (FileWriter fw = new FileWriter(new File(versionDir, versionId + ".json"))) {
                    fw.write(versionJson.toString());
                }
                report.onProgress(0, 0, 10, "版本信息已获取");
                return;
            }
        } catch (Exception ignored) {}

        // 降级：提示用户下载 installer jar 并手动运行
        String installerUrl = loader.equals("forge")
                ? "https://maven.minecraftforge.net/net/minecraftforge/forge/" + gameVersion + "-" + loaderVersion
                        + "/forge-" + gameVersion + "-" + loaderVersion + "-installer.jar"
                : "https://maven.neoforged.net/releases/net/neoforged/neoforge/" + loaderVersion
                        + "/neoforge-" + loaderVersion + "-installer.jar";

        report.onProgress(0, 0, 10, "需要手动安装 " + loader + "（Android 不支持自动运行 installer）");
        report.onProgress(0, 0, 15, "下载地址: " + installerUrl);
        Log.w(TAG, "Forge/NeoForge installer jar 需手动运行: " + installerUrl);

        // 仍然下载 installer jar 备用
        File installerDir = new File(Paths.getLauncherRoot(versionService.getContext()), "runtime");
        installerDir.mkdirs();
        File installerJar = new File(installerDir, "installer-" + loader + "-" + loaderVersion + ".jar");
        try {
            downloadFileQuietly(installerUrl, installerJar.getAbsolutePath());
            report.onProgress(0, 0, 20, "installer.jar 已下载到: " + installerJar.getAbsolutePath());
        } catch (Exception ignored) {}
    }

    // ─────────── 工具方法 ───────────

    private static JsonObject fetchJson(String urlStr) throws Exception {
        String mirrorUrl = DownloadService.resolveMirror(urlStr);
        URL url = new URL(mirrorUrl);
        HttpURLConnection conn = (HttpURLConnection) url.openConnection();
        conn.setConnectTimeout(20000);
        conn.setReadTimeout(30000);
        conn.setRequestProperty("User-Agent", "AllayLauncher/1.0");
        try (InputStream is = conn.getInputStream()) {
            byte[] buf = new byte[16384];
            java.io.ByteArrayOutputStream baos = new java.io.ByteArrayOutputStream();
            int n;
            while ((n = is.read(buf)) != -1) baos.write(buf, 0, n);
            byte[] data = baos.toByteArray();
            return JsonParser.parseString(new String(data)).getAsJsonObject();
        }
    }

    private static JsonObject downloadVersionJson(String versionId, VersionService vs, DownloadService ds) throws Exception {
        // 复用 VersionService.getDetail 逻辑
        return vs.getDetail(versionId);
    }

    private static JsonObject mergeArgs(JsonObject parent, JsonObject child) {
        JsonObject merged = new JsonObject();
        JsonElement parentGame = parent.has("arguments") ? parent.getAsJsonObject("arguments").get("game") : null;
        JsonElement childGame = child.has("arguments") ? child.getAsJsonObject("arguments").get("game") : null;
        merged.add("game", mergeJsonArray(parentGame, childGame));

        JsonElement parentJvm = parent.has("arguments") ? parent.getAsJsonObject("arguments").get("jvm") : null;
        JsonElement childJvm = child.has("arguments") ? child.getAsJsonObject("arguments").get("jvm") : null;
        merged.add("jvm", mergeJsonArray(parentJvm, childJvm));
        return merged;
    }

    private static JsonElement mergeJsonArray(JsonElement a, JsonElement b) {
        if (a == null) return b;
        if (b == null) return a;
        com.google.gson.Gson g = new com.google.gson.Gson();
        com.google.gson.reflect.TypeToken<java.util.ArrayList<JsonElement>> type = new com.google.gson.reflect.TypeToken<java.util.ArrayList<JsonElement>>() {};
        java.util.List<JsonElement> list = g.fromJson(a.toString(), type.getType());
        java.util.List<JsonElement> childList = g.fromJson(b.toString(), type.getType());
        list.addAll(childList);
        return JsonParser.parseString(g.toJson(list));
    }

    private static JsonElement mergeLibraries(JsonObject parent, JsonObject child) {
        com.google.gson.Gson g = new com.google.gson.Gson();
        com.google.gson.reflect.TypeToken<java.util.ArrayList<JsonObject>> type =
                new com.google.gson.reflect.TypeToken<java.util.ArrayList<JsonObject>>() {};
        java.util.List<JsonObject> list = g.fromJson(
                parent.has("libraries") ? parent.get("libraries").toString() : g.toJson(new java.util.ArrayList<JsonObject>()), type.getType());
        java.util.List<JsonObject> childList = g.fromJson(
                child.has("libraries") ? child.get("libraries").toString() : g.toJson(new java.util.ArrayList<JsonObject>()), type.getType());
        list.addAll(childList);
        return JsonParser.parseString(g.toJson(list));
    }

    private static void downloadFileQuietly(String urlStr, String dest) throws Exception {
        String mirrorUrl = DownloadService.resolveMirror(urlStr);
        URL url = new URL(mirrorUrl);
        HttpURLConnection conn = (HttpURLConnection) url.openConnection();
        conn.setConnectTimeout(30000);
        conn.setReadTimeout(120000);
        conn.setRequestProperty("User-Agent", "AllayLauncher/1.0");
        File destFile = new File(dest);
        destFile.getParentFile().mkdirs();
        try (InputStream is = conn.getInputStream();
             java.io.FileOutputStream fos = new java.io.FileOutputStream(destFile)) {
            byte[] buf = new byte[16384];
            int n;
            while ((n = is.read(buf)) != -1) fos.write(buf, 0, n);
        }
    }
}
