package com.aurorastudio.allaylauncher;

import android.content.Context;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.util.Log;
import android.webkit.WebView;

import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;

import java.io.BufferedReader;
import java.io.DataOutputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

/**
 * Microsoft 正版账号认证服务。
 *
 * 完整认证链路：PKCE → 微软 OAuth → Xbox Live → XSTS → Minecraft Token
 *
 * @author AuroraStudio
 */
public class AuthService {

    private static final String TAG = "AllayLauncher";

    // 临时公用 ClientID（需替换为 Azure 注册的真实 ID）
    private static final String CLIENT_ID = "00000000402b5328";

    // Android 端重定向地址
    private static final String REDIRECT_URI = "allaylauncher://auth/callback";

    // OAuth 端点
    private static final String OAUTH_AUTHORIZE =
            "https://login.live.com/oauth20_authorize.srf";
    private static final String OAUTH_TOKEN =
            "https://login.live.com/oauth20_token.srf";

    // 设备码登录：公开 clientId 在 v2 端点会报 AADSTS700016，必须用 live.com 的老式端点
    private static final String DEVICE_CODE =
            "https://login.live.com/oauth20_connect.srf";
    private static final String DEVICE_TOKEN =
            "https://login.live.com/oauth20_token.srf";
    private static final String DEVICE_SCOPE =
            "service::user.auth.xboxlive.com::MBI_SSL";

    // Xbox Live 端点
    private static final String XBOX_AUTH =
            "https://user.auth.xboxlive.com/user/authenticate";
    private static final String XSTS_AUTH =
            "https://xsts.auth.xboxlive.com/xsts/authorize";

    // Minecraft API
    private static final String MC_AUTH =
            "https://api.minecraftservices.com/authentication/login_with_xbox";
    private static final String MC_PROFILE =
            "https://api.minecraftservices.com/minecraft/profile";
    private static final String MC_ENTITLEMENTS =
            "https://api.minecraftservices.com/entitlements/mcstore";

    private static final String SCOPE = "XboxLive.signin offline_access";

    private final Context context;
    private final AccountManager accountManager;
    private final WebView webView;
    private final ExecutorService executor = Executors.newCachedThreadPool();
    /** 当前登录任务：再次点击登录时取消上一次（避免旧任务占用轮询线程导致一直“生成登录代码”） */
    private volatile Future<?> loginFuture;
    private volatile long loginAttempt = 0;

    public AuthService(Context context, AccountManager accountManager, WebView webView) {
        this.context = context;
        this.accountManager = accountManager;
        this.webView = webView;
    }

    // ==================== 公开接口 ====================

    /**
     * 开始 Microsoft OAuth 登录流程（在后台线程执行）。
     * 通过 WebIntent 打开系统浏览器，用户完成登录后回调到 AuthCallbackActivity。
     */
    public synchronized void startLogin() {
        final long attempt = ++loginAttempt;
        Future<?> previous = loginFuture;
        if (previous != null) previous.cancel(true);
        loginFuture = executor.submit(() -> {
            try {
                if (attempt != loginAttempt) return;
                notifyProgress("正在请求登录代码...");
                JsonObject device = requestDeviceCode();
                String userCode = device.get("user_code").getAsString();
                String verifyUri = device.has("verification_uri")
                        ? device.get("verification_uri").getAsString()
                        : "https://www.microsoft.com/link";
                copyToClipboard(userCode);
                notifyProgress("代码已复制到剪贴板，请在浏览器打开 " + verifyUri + " 并输入：" + userCode);
                Log.i(TAG, "设备码: " + userCode + " 地址: " + verifyUri);

                // 通过 Intent 打开系统浏览器（设备码页面）
                new Handler(Looper.getMainLooper()).post(() -> {
                    android.content.Intent intent = new android.content.Intent(
                            android.content.Intent.ACTION_VIEW,
                            android.net.Uri.parse(verifyUri));
                    intent.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK);
                    context.startActivity(intent);
                });

                JsonObject msToken = pollDeviceToken(device);
                if (attempt != loginAttempt) return;
                finishLogin(msToken);
            } catch (Exception e) {
                // 被新的登录请求取消 / 已被取代时不再回写错误，避免覆盖新任务状态
                if (attempt != loginAttempt || e instanceof InterruptedException
                        || Thread.currentThread().isInterrupted()) {
                    Log.i(TAG, "登录任务已取消");
                    return;
                }
                Log.e(TAG, "设备码登录失败", e);
                notifyError(e.getMessage());
            }
        });
    }

    /**
     * 用授权码换取 Microsoft Access Token，然后完成 Xbox Live → XSTS → Minecraft 链路。
     * 由 AuthCallbackActivity 在收到回调后调用。
     */
    public void completeLogin(String authCode) {
        executor.execute(() -> {
            try {
                String codeVerifier = accountManager.getPkceVerifier();
                if (codeVerifier == null) {
                    notifyError("未找到 PKCE verifier，请重新登录");
                    return;
                }

                JsonObject msToken = requestMsToken(authCode, codeVerifier);
                finishLogin(msToken);
            } catch (Exception e) {
                Log.e(TAG, "登录完成失败", e);
                notifyError(e.getMessage());
            }
        });
    }

    /** 微软 token → Xbox Live → XSTS → Minecraft → 保存账号 */
    private void finishLogin(JsonObject msToken) throws Exception {
        String msAccessToken = msToken.get("access_token").getAsString();

        notifyProgress("正在连接 Xbox Live...");
        JsonObject xboxResp = requestXboxAuth(msAccessToken);
        JsonObject responseData = xboxResp.getAsJsonObject("ResponseData");
        String xboxToken = responseData.get("Token").getAsString();
        JsonArray xui = responseData.getAsJsonObject("DisplayClaims")
                .getAsJsonArray("xui");
        String uhs = xui.get(0).getAsJsonObject().get("uhs").getAsString();

        notifyProgress("正在获取 Minecraft 令牌...");
        JsonObject xstsResp = requestXstsAuth(xboxToken);
        String xstsToken = xstsResp.getAsJsonObject("ResponseData")
                .get("Token").getAsString();

        String identityToken = "XBL3.0 x=" + uhs + ";" + xstsToken;
        JsonObject mcResp = requestMcToken(identityToken);
        String mcAccessToken = mcResp.get("access_token").getAsString();

        notifyProgress("正在获取玩家信息...");
        JsonObject profile = requestMcProfile(mcAccessToken);
        String playerName = profile.get("name").getAsString();
        String playerUuid = profile.get("id").getAsString();

        boolean hasGame = checkOwnership(mcAccessToken);
        if (!hasGame) {
            Log.w(TAG, "账号未拥有 Minecraft 所有权");
        }

        MinecraftAccount account = new MinecraftAccount();
        account.name = playerName;
        account.uuid = playerUuid;
        account.accessToken = mcAccessToken;
        account.msaRefreshToken = msToken.get("refresh_token").getAsString();
        account.clientId = CLIENT_ID;
        account.isMicrosoft = true;
        accountManager.saveAccount(account);

        JsonObject result = new JsonObject();
        result.addProperty("name", playerName);
        result.addProperty("uuid", playerUuid);
        result.addProperty("accessToken", mcAccessToken);
        result.addProperty("isMicrosoft", true);
        notifySuccess(result);

        notifyProgress("登录成功：" + playerName);
        Log.i(TAG, "登录成功: " + playerName + " (" + playerUuid + ")");
    }

    /**
     * 使用保存的 refreshToken 刷新 Minecraft 账号。
     */
    public void refreshAccount() {
        executor.execute(() -> {
            try {
                MinecraftAccount account = accountManager.getAccount();
                if (account == null || account.msaRefreshToken == null) {
                    notifyError("没有可用的刷新令牌");
                    return;
                }

                // 1. 用 refreshToken 直接换新的微软 token
                JsonObject msToken = refreshToken(account.msaRefreshToken);
                String msAccessToken = msToken.get("access_token").getAsString();

                // 2. Xbox Live
                JsonObject xboxResp = requestXboxAuth(msAccessToken);
                JsonObject responseData = xboxResp.getAsJsonObject("ResponseData");
                String xboxToken = responseData.get("Token").getAsString();
                JsonArray xui = responseData.getAsJsonObject("DisplayClaims")
                        .getAsJsonArray("xui");
                String uhs = xui.get(0).getAsJsonObject().get("uhs").getAsString();

                // 3. XSTS
                JsonObject xstsResp = requestXstsAuth(xboxToken);
                String xstsToken = xstsResp.getAsJsonObject("ResponseData")
                        .get("Token").getAsString();

                // 4. Minecraft token
                String identityToken = "XBL3.0 x=" + uhs + ";" + xstsToken;
                JsonObject mcResp = requestMcToken(identityToken);
                String mcAccessToken = mcResp.get("access_token").getAsString();

                // 5. 更新本地存储
                account.accessToken = mcAccessToken;
                account.msaRefreshToken = msToken.get("refresh_token").getAsString();
                accountManager.saveAccount(account);

                JsonObject result = new JsonObject();
                result.addProperty("name", account.name);
                result.addProperty("uuid", account.uuid);
                result.addProperty("accessToken", mcAccessToken);
                result.addProperty("isMicrosoft", true);
                notifySuccess(result);

                Log.i(TAG, "Token 刷新成功: " + account.name);

            } catch (Exception e) {
                Log.e(TAG, "Token 刷新失败", e);
                accountManager.clearAccount();
                notifyError("Token 刷新失败，请重新登录: " + e.getMessage());
            }
        });
    }

    /**
     * 检查账号是否拥有 Minecraft。
     */
    public boolean checkOwnership(String accessToken) {
        try {
            String body = post(MC_ENTITLEMENTS, "", buildAuthHeader(accessToken));
            JsonObject resp = new Gson().fromJson(body, JsonObject.class);
            JsonArray items = resp.getAsJsonArray("items");
            if (items != null) {
                for (int i = 0; i < items.size(); i++) {
                    if ("game_minecraft".equals(items.get(i).getAsString())) {
                        return true;
                    }
                }
            }
            return false;
        } catch (Exception e) {
            Log.w(TAG, "检查所有权失败", e);
            return false;
        }
    }

    // ==================== 内部实现 ====================

    /**
     * 生成 PKCE 的 code_verifier 和 code_challenge。
     */
    private String[] generatePKCE() throws Exception {
        SecureRandom sr = new SecureRandom();
        byte[] bytes = new byte[32];
        sr.nextBytes(bytes);
        String verifier = Base64.encodeToString(bytes, Base64.URL_SAFE | Base64.NO_WRAP)
                .replace("=", "");

        MessageDigest md = MessageDigest.getInstance("SHA-256");
        byte[] hash = md.digest(verifier.getBytes(StandardCharsets.UTF_8));
        String challenge = Base64.encodeToString(hash, Base64.URL_SAFE | Base64.NO_WRAP)
                .replace("=", "");

        return new String[]{verifier, challenge};
    }

    /**
     * 用授权码换取微软 token。
     */
    private JsonObject requestMsToken(String authCode, String codeVerifier) throws Exception {
        String body = joinParams(
                "grant_type", "authorization_code",
                "code", authCode,
                "redirect_uri", REDIRECT_URI,
                "client_id", CLIENT_ID,
                "code_verifier", codeVerifier
        );
        String resp = post(OAUTH_TOKEN, body, null);
        Log.i(TAG, "MS 令牌响应: " + resp.substring(0, Math.min(200, resp.length())));
        return new Gson().fromJson(resp, JsonObject.class);
    }

    /**
     * 使用 refreshToken 换取新的微软 token。
     */
    private JsonObject refreshToken(String refreshToken) throws Exception {
        String body = joinParams(
                "grant_type", "refresh_token",
                "refresh_token", refreshToken,
                "redirect_uri", REDIRECT_URI,
                "client_id", CLIENT_ID
        );
        String resp = post(OAUTH_TOKEN, body, null);
        return new Gson().fromJson(resp, JsonObject.class);
    }

    /** 请求设备码（无需注册回调地址） */
    private JsonObject requestDeviceCode() throws Exception {
        String body = "client_id=" + Uri.encode(CLIENT_ID)
                + "&scope=" + Uri.encode(DEVICE_SCOPE)
                + "&response_type=device_code";
        String resp = postForm(DEVICE_CODE, body);
        Log.i(TAG, "设备码响应: " + (resp != null ? resp.substring(0, Math.min(200, resp.length())) : "null"));
        JsonObject data = new Gson().fromJson(resp, JsonObject.class);
        if (data == null || !data.has("device_code")) {
            throw new Exception(data != null && data.has("error_description")
                    ? data.get("error_description").getAsString() : "无法获取登录代码");
        }
        return data;
    }

    /** 轮询设备码 token，直到用户完成授权 / 过期 */
    private JsonObject pollDeviceToken(JsonObject device) throws Exception {
        long expiresIn = device.has("expires_in") ? device.get("expires_in").getAsLong() : 900;
        int interval = device.has("interval") ? device.get("interval").getAsInt() : 5;
        long deadline = System.currentTimeMillis() + Math.min(expiresIn, 900) * 1000;
        String deviceCode = device.get("device_code").getAsString();
        while (System.currentTimeMillis() < deadline) {
            try {
                Thread.sleep(Math.max(3, interval) * 1000L);
            } catch (InterruptedException ie) {
                Thread.currentThread().interrupt();
                throw ie;
            }
            String body = "grant_type=" + Uri.encode("urn:ietf:params:oauth:grant-type:device_code")
                    + "&client_id=" + Uri.encode(CLIENT_ID)
                    + "&device_code=" + Uri.encode(deviceCode);
            JsonObject data = new Gson().fromJson(postForm(DEVICE_TOKEN, body), JsonObject.class);
            if (data == null) continue;
            if (data.has("access_token")) return data;
            String error = data.has("error") ? data.get("error").getAsString() : "";
            if ("authorization_pending".equals(error)) continue;
            if ("slow_down".equals(error)) {
                interval += 5;
                continue;
            }
            if ("expired_token".equals(error)) throw new Exception("登录代码已过期，请重试");
            if ("authorization_declined".equals(error)) throw new Exception("登录被取消");
            throw new Exception(data.has("error_description")
                    ? data.get("error_description").getAsString() : ("登录失败: " + error));
        }
        throw new Exception("登录超时，请重试");
    }

    /** POST 表单并返回响应体（4xx 也返回 body，供设备码轮询解析错误码） */
    private String postForm(String urlStr, String body) throws Exception {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(urlStr).openConnection();
            conn.setRequestMethod("POST");
            conn.setDoOutput(true);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(15000);
            conn.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
            try (DataOutputStream os = new DataOutputStream(conn.getOutputStream())) {
                os.write(body.getBytes(StandardCharsets.UTF_8));
            }
            int code = conn.getResponseCode();
            BufferedReader br = new BufferedReader(new InputStreamReader(
                    code >= 400 ? conn.getErrorStream() : conn.getInputStream(),
                    StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = br.readLine()) != null) sb.append(line);
            br.close();
            return sb.toString();
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    /**
     * Xbox Live 认证。
     */
    private JsonObject requestXboxAuth(String msAccessToken) throws Exception {
        JsonObject payload = new JsonObject();
        JsonObject properties = new JsonObject();
        properties.addProperty("AuthMethod", "RPS");
        properties.addProperty("SiteName", "user.auth.xboxlive.com");
        properties.addProperty("RpsTicket", "d=" + msAccessToken);
        payload.add("Properties", properties);
        payload.addProperty("RelyingParty", "http://auth.xboxlive.com");
        payload.addProperty("TokenType", "JWT");

        String resp = post(XBOX_AUTH, payload.toString(), null);
        return new Gson().fromJson(resp, JsonObject.class);
    }

    /**
     * XSTS 认证。
     */
    private JsonObject requestXstsAuth(String xboxToken) throws Exception {
        JsonObject payload = new JsonObject();
        JsonObject properties = new JsonObject();
        properties.addProperty("SandboxId", "RETAIL");
        JsonArray userTokens = new JsonArray();
        userTokens.add(xboxToken);
        properties.add("UserTokens", userTokens);
        payload.add("Properties", properties);
        payload.addProperty("RelyingParty", "rp://api.minecraftservices.com/");
        payload.addProperty("TokenType", "JWT");

        String resp = post(XSTS_AUTH, payload.toString(), null);
        return new Gson().fromJson(resp, JsonObject.class);
    }

    /**
     * 用 Xbox token 换取 Minecraft access_token。
     */
    private JsonObject requestMcToken(String identityToken) throws Exception {
        JsonObject payload = new JsonObject();
        payload.addProperty("identityToken", identityToken);
        String resp = post(MC_AUTH, payload.toString(), null);
        return new Gson().fromJson(resp, JsonObject.class);
    }

    /**
     * 获取 Minecraft 玩家 profile（名称和 UUID）。
     */
    private JsonObject requestMcProfile(String accessToken) throws Exception {
        String resp = get(MC_PROFILE, buildAuthHeader(accessToken));
        return new Gson().fromJson(resp, JsonObject.class);
    }

    // ==================== HTTP 工具方法 ====================

    private String get(String urlStr, String authHeader) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setRequestMethod("GET");
        conn.setConnectTimeout(15000);
        conn.setReadTimeout(15000);
        if (authHeader != null) conn.setRequestProperty("Authorization", authHeader);
        return readResponse(conn);
    }

    private String post(String urlStr, String body, String authHeader) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setRequestMethod("POST");
        conn.setDoOutput(true);
        conn.setConnectTimeout(15000);
        conn.setReadTimeout(15000);
        if (authHeader != null) conn.setRequestProperty("Authorization", authHeader);
        conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
        conn.setRequestProperty("Content-Length", String.valueOf(body.getBytes(StandardCharsets.UTF_8).length));
        try (DataOutputStream os = new DataOutputStream(conn.getOutputStream())) {
            os.write(body.getBytes(StandardCharsets.UTF_8));
        }
        return readResponse(conn);
    }

    private String readResponse(HttpURLConnection conn) throws Exception {
        int code = conn.getResponseCode();
        BufferedReader br = new BufferedReader(new InputStreamReader(
                code >= 400 ? conn.getErrorStream() : conn.getInputStream(),
                StandardCharsets.UTF_8));
        StringBuilder sb = new StringBuilder();
        String line;
        while ((line = br.readLine()) != null) sb.append(line);
        br.close();
        if (code >= 400) {
            throw new Exception("HTTP " + code + ": " + sb.toString());
        }
        return sb.toString();
    }

    private String buildAuthHeader(String accessToken) {
        return "Bearer " + accessToken;
    }

    private String joinParams(String... pairs) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < pairs.length; i += 2) {
            if (i > 0) sb.append('&');
            sb.append(pairs[i]).append('=').append(pairs[i + 1]);
        }
        return sb.toString();
    }

    // ==================== 回调通知 ====================

    private void notifySuccess(JsonObject account) {
        new Handler(Looper.getMainLooper()).post(() -> {
            if (webView != null) {
                String json = new Gson().toJson(account);
                webView.evaluateJavascript(
                        "window.onAuthSuccess && window.onAuthSuccess(" + json + ")",
                        null);
            }
        });
    }

    private void notifyError(String error) {
        notifyProgress("登录失败：" + (error == null ? "未知错误" : error));
        new Handler(Looper.getMainLooper()).post(() -> {
            if (webView != null) {
                webView.evaluateJavascript(
                        "window.onAuthError && window.onAuthError("
                                + new Gson().toJson(error) + ")",
                        null);
            }
        });
    }

    /** 设备码写入系统剪贴板，方便直接粘贴 */
    private void copyToClipboard(String text) {
        try {
            android.content.ClipboardManager cm = (android.content.ClipboardManager)
                    context.getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm != null) {
                cm.setPrimaryClip(android.content.ClipData.newPlainText("Microsoft 登录代码", text));
            }
        } catch (Throwable t) {
            Log.w(TAG, "复制设备码失败", t);
        }
    }

    /** 登录进度（设备码 / 链路阶段）推送到前端账户页 */
    private void notifyProgress(String message) {
        JsonObject evt = new JsonObject();
        evt.addProperty("stage", "login");
        evt.addProperty("message", message);
        if (JsBridge.instance != null) {
            JsBridge.instance.emit("launch:progress", evt);
        }
    }

    // ==================== 数据模型 ====================

    public static class MinecraftAccount {
        public String name;
        public String uuid;
        public String accessToken;
        public String msaRefreshToken;
        public String clientId;
        public boolean isMicrosoft;
    }
}
