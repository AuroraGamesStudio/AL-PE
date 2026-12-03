package com.aurorastudio.allaylauncher;

import android.content.Context;
import android.util.Log;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.zip.Inflater;

/**
 * 头像 / 账户皮肤服务。
 *
 * 数据来源：
 *  - Microsoft 正版：accessToken -> XBL -> XSTS -> Minecraft 服务 -> 档案（uuid / name / 皮肤直链）
 *  - LittleSkin / Yggdrasil：/sessionserver/session/minecraft/profile/{uuid} -> textures -> 皮肤直链
 *  - 离线：直接使用本地皮肤文件
 */
public class AvatarService {

    private static final String TAG = "AvatarService";
    private static final String MC_PROFILE_URL =
            "https://api.minecraftservices.com/minecraft/profile";
    private static final String AUTH_XBL_URL =
            "https://user.auth.xboxlive.com/user/authenticate";
    private static final String AUTH_XSTS_URL =
            "https://xsts.auth.xboxlive.com/xsts/authorize";
    private static final String MC_LOGIN_URL =
            "https://api.minecraftservices.com/authentication/login_with_xbox";

    private final Context context;

    public AvatarService(Context context) {
        this.context = context.getApplicationContext();
    }

    /**
     * 刷新账户头像 / 皮肤。
     *
     * @param source    "microsoft" / "yggdrasil" / "offline"
     * @param accessToken 访问令牌（Microsoft 或 Yggdrasil）
     * @param uuid      玩家 UUID（Yggdrasil 使用）
     * @param apiRoot   Yggdrasil API 根地址（Yggdrasil 使用）
     * @param offlineSkinPath 离线皮肤本地路径（offline 使用）
     * @return JSON：{ source, uuid, name, skinPath, skinUrl, error? }
     */
    public JsonObject refresh(String source, String accessToken, String uuid,
                              String apiRoot, String offlineSkinPath) {
        ensureDirs();
        String safeSource = source != null ? source : "offline";
        JsonObject result = new JsonObject();
        result.addProperty("source", safeSource);
        result.addProperty("uuid", "");
        result.addProperty("name", "");
        result.addProperty("skinPath", "");
        result.addProperty("skinUrl", "");

        if ("microsoft".equals(safeSource)) {
            if (accessToken == null || accessToken.isEmpty()) {
                result.addProperty("error", "缺少 Microsoft 访问令牌");
                return result;
            }
            try {
                MicrosoftProfile profile = resolveMicrosoftProfile(accessToken);
                result.addProperty("uuid", profile.uuid != null ? profile.uuid : "");
                result.addProperty("name", profile.name != null ? profile.name : "");
                result.addProperty("skinUrl", profile.skinUrl != null ? profile.skinUrl : "");
                if (profile.skinUrl != null && !profile.skinUrl.isEmpty()) {
                    String dest = saveSkinToFile(profile.skinUrl,
                            sanitize(profile.name != null ? profile.name : profile.uuid != null ? profile.uuid : "avatar"),
                            "avatar-" + safeSource + "-skin.png");
                    result.addProperty("skinPath", dest);
                }
            } catch (Exception e) {
                Log.w(TAG, "Microsoft 档案解析失败", e);
                result.addProperty("error", e.getMessage());
            }
        } else if ("yggdrasil".equals(safeSource)) {
            if (apiRoot == null || uuid == null || uuid.isEmpty()) {
                result.addProperty("error", "缺少 Yggdrasil apiRoot 或 uuid");
                return result;
            }
            try {
                YggdrasilProfile profile = resolveYggdrasilProfile(apiRoot, uuid, accessToken);
                if (profile != null) {
                    result.addProperty("uuid", profile.uuid != null ? profile.uuid : "");
                    result.addProperty("name", profile.name != null ? profile.name : "");
                    result.addProperty("skinUrl", profile.skinUrl != null ? profile.skinUrl : "");
                    if (profile.skinUrl != null && !profile.skinUrl.isEmpty()) {
                        String dest = saveSkinToFile(profile.skinUrl,
                                sanitize(profile.name != null ? profile.name : profile.uuid != null ? profile.uuid : "avatar"),
                                "avatar-" + safeSource + "-skin.png");
                        result.addProperty("skinPath", dest);
                    }
                } else {
                    result.addProperty("error", "Yggdrasil 档案解析失败");
                }
            } catch (Exception e) {
                Log.w(TAG, "Yggdrasil 档案解析失败", e);
                result.addProperty("error", e.getMessage());
            }
        } else {
            // 离线
            if (offlineSkinPath != null && !offlineSkinPath.isEmpty()) {
                result.addProperty("skinPath", offlineSkinPath);
            }
        }
        return result;
    }

    // ─────────── Microsoft ───────────

    private MicrosoftProfile resolveMicrosoftProfile(String accessToken) throws Exception {
        // 1) Xbox Live 用户认证
        String xblBody = buildXblBody(accessToken);
        JsonObject xbl = postJson(AUTH_XBL_URL, xblBody);
        String xblToken = xbl.has("Token") ? xbl.get("Token").getAsString() : null;
        String uhs = null;
        if (xbl.has("DisplayClaims") && xbl.get("DisplayClaims").isJsonObject()) {
            JsonObject dc = xbl.get("DisplayClaims").getAsJsonObject();
            if (dc.has("xui") && dc.get("xui").isJsonArray()) {
                JsonObject user = dc.get("xui").getAsJsonArray().get(0).getAsJsonObject();
                uhs = user.has("uhs") ? user.get("uhs").getAsString() : null;
            }
        }
        if (xblToken == null || uhs == null) throw new Exception("Xbox Live 认证失败");

        // 2) XSTS 授权
        String xstsBody = buildXstsBody(xblToken);
        JsonObject xsts = postJson(AUTH_XSTS_URL, xstsBody);
        String xstsToken = xsts.has("Token") ? xsts.get("Token").getAsString() : null;
        if (xstsToken == null) throw new Exception("XSTS 授权失败（该账号可能没有 Minecraft 权限）");

        // 3) 用 XSTS 令牌登录 Minecraft 服务
        String mcLoginBody = "{\"identityToken\":\"XBL3.0 x=" + uhs + ";" + xstsToken + "\"}";
        JsonObject mc = postJson(MC_LOGIN_URL, mcLoginBody);
        String mcToken = mc.has("access_token") ? mc.get("access_token").getAsString() : null;
        if (mcToken == null) throw new Exception("Minecraft 登录失败");

        // 4) 拉取档案
        JsonObject profileObj = getMcProfile(mcToken);
        return parseMcProfile(profileObj);
    }

    private MicrosoftProfile parseMcProfile(JsonObject profile) {
        MicrosoftProfile p = new MicrosoftProfile();
        p.uuid = profile.has("id") ? profile.get("id").getAsString() : null;
        p.name = profile.has("name") ? profile.get("name").getAsString() : null;

        if (profile.has("skins") && profile.get("skins").isJsonArray()) {
            for (JsonElement skinElEl : profile.get("skins").getAsJsonArray()) {
                if (!skinElEl.isJsonObject()) continue;
                JsonObject skinEl = skinElEl.getAsJsonObject();
                String state = skinEl.has("state") ? skinEl.get("state").getAsString() : "";
                String url = skinEl.has("url") ? skinEl.get("url").getAsString() : null;
                String variant = skinEl.has("variant") ? skinEl.get("variant").getAsString() : "";
                if (url != null && !url.isEmpty()) {
                    p.skinUrl = url;
                    p.model = "slim".equals(variant) ? "slim" : "classic";
                    if ("ACTIVE".equals(state)) break;
                }
            }
        }
        return p;
    }

    // ─────────── Yggdrasil ───────────

    private YggdrasilProfile resolveYggdrasilProfile(String apiRoot, String uuid,
                                                      String accessToken) throws Exception {
        String root = normalizeRoot(apiRoot);
        if (root == null || uuid == null || uuid.isEmpty()) return null;

        String urlStr = root + "/sessionserver/session/minecraft/profile/" + UriEncode(uuid);
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setRequestProperty("User-Agent", "AllayLauncher/1.0");
        conn.setRequestProperty("Accept", "application/json");
        if (accessToken != null && !accessToken.isEmpty()) {
            conn.setRequestProperty("Authorization", "Bearer " + accessToken);
        }
        conn.setConnectTimeout(15000);
        conn.setReadTimeout(15000);

        int code = conn.getResponseCode();
        if (code != 200) return null;

        InputStream is = conn.getInputStream();
        StringBuilder sb = new StringBuilder();
        byte[] buf = new byte[4096];
        int n;
        while ((n = is.read(buf)) != -1) sb.append(new String(buf, 0, n, StandardCharsets.UTF_8));
        is.close();

        JsonObject json = JsonParser.parseString(sb.toString()).getAsJsonObject();
        YggdrasilProfile p = new YggdrasilProfile();
        p.uuid = json.has("id") ? json.get("id").getAsString() : uuid;
        p.name = json.has("name") ? json.get("name").getAsString() : "";

        if (json.has("properties") && json.get("properties").isJsonArray()) {
            for (JsonElement propElEl : json.get("properties").getAsJsonArray()) {
                if (!propElEl.isJsonObject()) continue;
                JsonObject propEl = propElEl.getAsJsonObject();
                String name = propEl.has("name") ? propEl.get("name").getAsString() : "";
                String value = propEl.has("value") ? propEl.get("value").getAsString() : "";
                if ("textures".equals(name) && !value.isEmpty()) {
                    try {
                        String decoded = new String(
                                Base64.getDecoder().decode(value), StandardCharsets.UTF_8);
                        JsonObject texturesJson = JsonParser.parseString(decoded).getAsJsonObject();
                        if (texturesJson.has("textures")
                                && texturesJson.get("textures").isJsonObject()) {
                            JsonObject textures = texturesJson.get("textures").getAsJsonObject();
                            if (textures.has("SKIN") && textures.get("SKIN").isJsonObject()) {
                                JsonObject skin = textures.get("SKIN").getAsJsonObject();
                                p.skinUrl = skin.has("url") ? skin.get("url").getAsString() : null;
                                if (skin.has("metadata")
                                        && skin.get("metadata").isJsonObject()) {
                                    JsonObject meta = skin.get("metadata").getAsJsonObject();
                                    p.model = "slim".equals(meta.get("model").getAsString())
                                            ? "slim" : "classic";
                                }
                            }
                        }
                    } catch (Exception ignored) {
                        // 纹理解析失败则忽略
                    }
                }
            }
        }
        return p;
    }

    // ─────────── HTTP ───────────

    private JsonObject postJson(String urlStr, String body) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setRequestMethod("POST");
        conn.setRequestProperty("Content-Type", "application/json");
        conn.setRequestProperty("Accept", "application/json");
        conn.setRequestProperty("User-Agent", "AllayLauncher/1.0");
        conn.setDoOutput(true);
        conn.setConnectTimeout(20000);
        conn.setReadTimeout(20000);

        byte[] bodyBytes = body.getBytes(StandardCharsets.UTF_8);
        conn.setRequestProperty("Content-Length", String.valueOf(bodyBytes.length));
        try (OutputStream os = conn.getOutputStream()) {
            os.write(bodyBytes);
        }

        int code = conn.getResponseCode();
        if (code < 200 || code >= 300) {
            String detail = "";
            try {
                InputStream errStream = conn.getErrorStream();
                if (errStream != null) {
                    ByteArrayOutputStream baos = new ByteArrayOutputStream();
                    byte[] buf = new byte[1024];
                    int n;
                    while ((n = errStream.read(buf)) != -1) baos.write(buf, 0, n);
                    errStream.close();
                    detail = baos.toString(StandardCharsets.UTF_8.name()).trim();
                }
            } catch (Exception ignored) {}
            throw new Exception("HTTP " + code + (detail.isEmpty() ? "" : ": " + detail));
        }

        InputStream is = conn.getInputStream();
        StringBuilder sb = new StringBuilder();
        byte[] buf = new byte[4096];
        int n;
        while ((n = is.read(buf)) != -1) sb.append(new String(buf, 0, n, StandardCharsets.UTF_8));
        is.close();
        return JsonParser.parseString(sb.toString()).getAsJsonObject();
    }

    private JsonObject getMcProfile(String accessToken) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(MC_PROFILE_URL).openConnection();
        conn.setRequestProperty("Authorization", "Bearer " + accessToken);
        conn.setRequestProperty("Accept", "application/json");
        conn.setRequestProperty("User-Agent", "AllayLauncher/1.0");
        conn.setConnectTimeout(15000);
        conn.setReadTimeout(15000);

        int code = conn.getResponseCode();
        if (code != 200) throw new Exception("获取 Minecraft 档案失败（HTTP " + code + "）");

        InputStream is = conn.getInputStream();
        StringBuilder sb = new StringBuilder();
        byte[] buf = new byte[4096];
        int n;
        while ((n = is.read(buf)) != -1) sb.append(new String(buf, 0, n, StandardCharsets.UTF_8));
        is.close();
        return JsonParser.parseString(sb.toString()).getAsJsonObject();
    }

    private String saveSkinToFile(String skinUrl, String safeName, String filename) {
        try {
            String destDir = Paths.getAvatarsDir(context);
            File dest = new File(destDir, filename);
            HttpURLConnection conn = (HttpURLConnection) new URL(skinUrl).openConnection();
            conn.setRequestProperty("User-Agent", "AllayLauncher/1.0");
            conn.setConnectTimeout(30000);
            conn.setReadTimeout(30000);
            int code = conn.getResponseCode();
            if (code != 200) return dest.getAbsolutePath();
            byte[] data;
            try (InputStream is = conn.getInputStream()) {
                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int n;
                while ((n = is.read(buf)) != -1) baos.write(buf, 0, n);
                data = baos.toByteArray();
            }
            if (data.length < 64) return dest.getAbsolutePath();
            dest.getParentFile().mkdirs();
            try (FileOutputStream fos = new FileOutputStream(dest)) {
                fos.write(data);
            }
            return dest.getAbsolutePath();
        } catch (Exception e) {
            Log.w(TAG, "皮肤下载失败", e);
            return "";
        }
    }

    // ─────────── 数据类 ───────────

    static class MicrosoftProfile {
        String uuid, name, skinUrl;
        String model = "classic";
    }

    static class YggdrasilProfile {
        String uuid, name, skinUrl;
        String model = "classic";
    }

    // ─────────── 工具 ───────────

    private void ensureDirs() {
        File avatarsDir = new File(Paths.getAvatarsDir(context));
        if (!avatarsDir.exists()) avatarsDir.mkdirs();
    }

    private String normalizeRoot(String root) {
        if (root == null) return null;
        root = root.trim().replaceAll("/+$", "");
        return root.isEmpty() ? null : root;
    }

    private static String sanitize(String name) {
        if (name == null || name.isEmpty()) return "avatar";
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

    private static String buildXblBody(String rpsTicket) {
        JsonObject body = new JsonObject();
        JsonObject props = new JsonObject();
        props.addProperty("AuthMethod", "RPS");
        props.addProperty("SiteName", "user.auth.xboxlive.com");
        props.addProperty("RpsTicket", "d=" + rpsTicket);
        body.add("Properties", props);
        body.addProperty("RelyingParty", "http://auth.xboxlive.com");
        body.addProperty("TokenType", "JWT");
        return body.toString();
    }

    private static String buildXstsBody(String xblToken) {
        JsonObject body = new JsonObject();
        JsonObject props = new JsonObject();
        props.addProperty("SandboxId", "RETAIL");
        com.google.gson.JsonArray tokens = new com.google.gson.JsonArray();
        tokens.add(xblToken);
        props.add("UserTokens", tokens);
        body.add("Properties", props);
        body.addProperty("RelyingParty", "rp://api.minecraftservices.com/");
        body.addProperty("TokenType", "JWT");
        return body.toString();
    }
}
