package com.aurorastudio.allaylauncher;

import android.content.Context;
import android.util.Log;

import com.google.gson.JsonObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.spec.PKCS8EncodedKeySpec;
import java.security.spec.X509EncodedKeySpec;
import java.util.Base64;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;

import javax.crypto.Cipher;
import javax.net.ssl.HttpsURLConnection;

/**
 * 本地 Yggdrasil 皮肤服务器（HTTP）。
 *
 * 目的：让启动器里自定义的皮肤（离线皮肤 / 在线皮肤库 / Yggdrasil 账户皮肤）
 * 能在游戏内正常显示。
 *
 * 原理：
 *   authlib-injector 会把游戏进程对 Yggdrasil API 的请求劫持到本服务器，
 *   本服务器返回当前选中皮肤的 textures 属性，游戏据此渲染皮肤。
 *
 * 关键点：
 *   - API 元数据：{ meta, skinDomains, signaturePublickey }
 *   - 纹理属性 value = Base64(JSON)，signature = RSA-SHA1(value) 的 Base64
 *   - 纹理图片响应头必须是 Content-Type: image/png
 *   - 离线 UUID = UUID.nameUUIDFromBytes("OfflinePlayer:<name>")
 */
public class YggdrasilSkinServer {

    private static final String TAG = "YggdrasilSkinServer";

    private final Context context;
    private volatile java.net.ServerSocket serverSocket;
    private volatile int port = 0;
    private volatile Thread serverThread;
    private volatile boolean running = false;

    private String name = "Player";
    private String uuid = "";
    private String skinPath = "";
    private String model = "classic";
    private String capePath = "";
    private String upstream = "";

    // 纹理缓存
    private String skinHash = null;
    private byte[] skinBuffer = null;
    private String capeHash = null;
    private byte[] capeBuffer = null;

    // RSA 密钥
    private PrivateKey privateKey;
    private PublicKey publicKey;
    private String publicKeyPem = "";

    public YggdrasilSkinServer(Context context) {
        this.context = context.getApplicationContext();
    }

    public void configure(String playerName, String playerUuid,
                          String skinPath, String model,
                          String capePath, String upstream) {
        this.name = playerName != null ? playerName : "Player";
        this.uuid = normalizeUuid(playerUuid);
        if (this.uuid.isEmpty()) this.uuid = offlineUuid(this.name);
        this.skinPath = skinPath != null ? skinPath : "";
        this.model = "slim".equals(model) ? "slim" : "classic";
        this.capePath = capePath != null ? capePath : "";
        this.upstream = upstream != null ? upstream.trim().replaceAll("/+$", "") : "";
    }

    /** 启动服务器，返回 http://127.0.0.1:<port> */
    public String start() throws Exception {
        if (running) return apiRoot();
        loadKeys();
        loadSkin();
        loadCape();

        running = true;
        port = findFreePort();

        serverThread = new Thread(this::serveLoop, "YggdrasilSkinServer");
        serverThread.setDaemon(true);
        serverThread.start();

        // 等待端口就绪
        for (int i = 0; i < 50; i++) {
            if (isListening()) break;
            try { Thread.sleep(50); } catch (Exception ignored) {}
        }
        return apiRoot();
    }

    public void stop() {
        running = false;
        if (serverThread != null) {
            serverThread.interrupt();
            try { serverThread.join(1000); } catch (Exception ignored) {}
        }
        port = 0;
    }

    public boolean isRunning() { return running && port > 0; }

    public String apiRoot() {
        return "http://127.0.0.1:" + port;
    }

    // ─────────── 元数据 ───────────

    public String buildPrefetched() {
        return Base64.getEncoder().encodeToString(
                JSON.stringify(buildMetadata()).getBytes(StandardCharsets.UTF_8));
    }

    private JsonObject buildMetadata() {
        JsonObject meta = new JsonObject();
        meta.addProperty("serverName", "Allay Launcher");
        meta.addProperty("implementationName", "Allay Launcher");
        meta.addProperty("implementationVersion", "1.0.0");
        JsonObject feature = new JsonObject();
        feature.addProperty("non_email_login", true);
        meta.add("feature", feature);

        JsonObject metadata = new JsonObject();
        metadata.add("meta", meta);

        com.google.gson.JsonArray domains = new com.google.gson.JsonArray();
        domains.add("127.0.0.1");
        domains.add("localhost");
        metadata.add("skinDomains", domains);
        metadata.addProperty("signaturePublickey", publicKeyPem);
        return metadata;
    }

    // ─────────── 密钥 ───────────

    private void loadKeys() throws Exception {
        String keyDir = Paths.getYggdrasilKeyDir(context);
        File privKeyFile = new File(keyDir, "private.pem");
        File pubKeyFile = new File(keyDir, "public.pem");

        // 尝试读取已有密钥
        if (privKeyFile.exists() && pubKeyFile.exists()) {
            try {
                this.privateKey = readPrivateKey(privKeyFile);
                this.publicKey = readPublicKey(pubKeyFile);
                this.publicKeyPem = readAll(pubKeyFile);
                if (this.privateKey != null && this.publicKey != null) return;
            } catch (Exception ignored) {}
        }

        // 生成新密钥对
        Log.i(TAG, "生成新的 RSA 密钥对…");
        java.security.KeyPairGenerator kpg = java.security.KeyPairGenerator.getInstance("RSA");
        kpg.initialize(2048);
        java.security.KeyPair kp = kpg.generateKeyPair();
        this.privateKey = kp.getPrivate();
        this.publicKey = kp.getPublic();

        // 序列化为 PEM
        this.publicKeyPem = toPem("PUBLIC KEY", publicKey.getEncoded());

        privKeyFile.getParentFile().mkdirs();
        writeAll(privKeyFile, toPem("PRIVATE KEY", privateKey.getEncoded()));
        writeAll(pubKeyFile, this.publicKeyPem);
    }

    private PrivateKey readPrivateKey(File file) throws Exception {
        String pem = readAll(file).trim();
        String base64 = pem.replace("-----BEGIN PRIVATE KEY-----", "")
                .replace("-----END PRIVATE KEY-----", "").trim();
        PKCS8EncodedKeySpec spec = new PKCS8EncodedKeySpec(Base64.getDecoder().decode(base64));
        return KeyFactory.getInstance("RSA").generatePrivate(spec);
    }

    private PublicKey readPublicKey(File file) throws Exception {
        String pem = readAll(file).trim();
        String base64 = pem.replace("-----BEGIN PUBLIC KEY-----", "")
                .replace("-----END PUBLIC KEY-----", "").trim();
        X509EncodedKeySpec spec = new X509EncodedKeySpec(Base64.getDecoder().decode(base64));
        return KeyFactory.getInstance("RSA").generatePublic(spec);
    }

    private static String toPem(String label, byte[] der) {
        String b64 = Base64.getEncoder().encodeToString(der);
        StringBuilder sb = new StringBuilder();
        sb.append("-----BEGIN ").append(label).append("-----\n");
        for (int i = 0; i < b64.length(); i += 64) {
            sb.append(b64, i, Math.min(i + 64, b64.length())).append("\n");
        }
        sb.append("-----END ").append(label).append("-----\n");
        return sb.toString();
    }

    // ─────────── 皮肤缓存 ───────────

    private void loadSkin() {
        skinHash = null;
        skinBuffer = null;
        if (skinPath == null || skinPath.isEmpty()) return;
        File f = new File(skinPath);
        if (!f.exists() || !f.isFile()) return;
        try {
            skinBuffer = readAllBytes(f);
            if (skinBuffer.length > 0) {
                skinHash = sha256Hex(skinBuffer);
            } else {
                skinBuffer = null;
            }
        } catch (Exception ignored) {
            skinBuffer = null;
        }
    }

    private void loadCape() {
        capeHash = null;
        capeBuffer = null;
        if (capePath == null || capePath.isEmpty()) return;
        File f = new File(capePath);
        if (!f.exists() || !f.isFile()) return;
        try {
            capeBuffer = readAllBytes(f);
            if (capeBuffer.length > 0) {
                capeHash = sha256Hex(capeBuffer);
            } else {
                capeBuffer = null;
            }
        } catch (Exception ignored) {
            capeBuffer = null;
        }
    }

    // ─────────── HTTP 服务端（简易）──

    private void serveLoop() {
        try {
            // Android 使用 ServerSocket 监听本地端口
            java.net.ServerSocket ss = new java.net.ServerSocket();
            ss.setReuseAddress(true);
            ss.bind(new java.net.InetSocketAddress("127.0.0.1", port));
            while (running) {
                try {
                    java.net.Socket client = ss.accept();
                    handleClient(client);
                } catch (java.io.IOException e) {
                    if (running) Log.w(TAG, "accept 错误: " + e.getMessage());
                }
            }
            ss.close();
        } catch (Exception e) {
            Log.e(TAG, "服务器启动失败", e);
            running = false;
        }
    }

    private void handleClient(java.net.Socket client) {
        try {
            client.setSoTimeout(10000);
            InputStream is = client.getInputStream();
            ByteArrayOutputStream headersBuf = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            boolean headerDone = false;
            while ((n = is.read(buf)) != -1 && n > 0) {
                headersBuf.write(buf, 0, n);
                byte[] raw = headersBuf.toByteArray();
                // 查找 \r\n\r\n
                int crlfCount = 0;
                for (int i = 0; i < raw.length - 3; i++) {
                    if (raw[i] == '\r' && raw[i+1] == '\n' && raw[i+2] == '\r' && raw[i+3] == '\n') {
                        headerDone = true;
                        break;
                    }
                }
                if (headerDone) break;
            }
            if (!headerDone) { client.close(); return; }

            String headerStr = headersBuf.toString(StandardCharsets.UTF_8.name());
            String[] lines = headerStr.split("\\r?\\n");
            String requestLine = lines.length > 0 ? lines[0] : "";
            String[] parts = requestLine.split(" ");
            String method = parts.length > 0 ? parts[0].toUpperCase() : "GET";
            String rawPath = parts.length > 1 ? parts[1] : "/";
            String fullPath = new URL(new URL("http://127.0.0.1:" + port), rawPath).getPath();

            // 解析 query
            String pathPart = fullPath.contains("?") ? fullPath.substring(0, fullPath.indexOf('?')) : fullPath;
            String queryPart = fullPath.contains("?") ? fullPath.substring(fullPath.indexOf('?') + 1) : "";

            java.io.OutputStream os = client.getOutputStream();

            // 路由
            if (method.equals("GET") && (pathPart.equals("/") || pathPart.isEmpty())) {
                respondJson(os, 200, buildMetadata());
            } else if (method.equals("POST") && pathPart.equals("/authserver/authenticate")) {
                respondJson(os, 200, buildAuthResponse());
            } else if (method.equals("POST") && pathPart.equals("/authserver/refresh")) {
                respondJson(os, 200, buildRefreshResponse());
            } else if (method.equals("POST") &&
                    (pathPart.equals("/authserver/validate") ||
                     pathPart.equals("/authserver/invalidate") ||
                     pathPart.equals("/authserver/signout"))) {
                respondEmpty(os, 204);
            } else if (method.equals("GET") && pathPart.matches("/sessionserver/session/minecraft/profile/[^/]+")) {
                String uuidParam = pathPart.replaceAll("^/sessionserver/session/minecraft/profile/", "");
                String decodedUuid = java.net.URLDecoder.decode(uuidParam, StandardCharsets.UTF_8.name());
                if (normalizeUuid(decodedUuid).equals(this.uuid) || this.uuid.isEmpty()) {
                    respondJson(os, 200, buildProfile(queryPart));
                } else if (!upstream.isEmpty()) {
                    // 转发到上游
                    proxyRequest(is, os, method, fullPath, queryPart);
                } else {
                    respondEmpty(os, 204);
                }
            } else if (method.equals("POST") &&
                    (pathPart.equals("/sessionserver/session/minecraft/join") ||
                     pathPart.equals("/sessionserver/session/minecraft/hasJoined"))) {
                if (!upstream.isEmpty()) {
                    proxyRequest(is, os, method, fullPath, queryPart);
                } else {
                    respondEmpty(os, 204);
                }
            } else if (method.equals("GET") && pathPart.startsWith("/textures/")) {
                String hash = pathPart.substring("/textures/".length());
                respondTexture(os, hash);
            } else if (!upstream.isEmpty()) {
                proxyRequest(is, os, method, fullPath, queryPart);
            } else {
                JsonObject err = new JsonObject();
                err.addProperty("error", "NotFound");
                err.addProperty("errorMessage", "Not Found");
                respondJson(os, 404, err);
            }
            client.close();
        } catch (Exception e) {
            Log.w(TAG, "处理客户端请求失败", e);
            try { client.close(); } catch (Exception ignored) {}
        }
    }

    // ─────────── 响应构建 ───────────

    private JsonObject buildAuthResponse() {
        String clientToken = randomHex(16);
        JsonObject profile = new JsonObject();
        profile.addProperty("id", uuid.isEmpty() ? randomHex(8) + "-" + randomHex(4) + "-" + randomHex(4) + "-" + randomHex(4) + "-" + randomHex(12) : uuid);
        profile.addProperty("name", name);
        JsonObject resp = new JsonObject();
        resp.addProperty("accessToken", randomHex(32));
        resp.addProperty("clientToken", clientToken);
        com.google.gson.JsonArray profiles = new com.google.gson.JsonArray();
        profiles.add(profile);
        resp.add("availableProfiles", profiles);
        resp.add("selectedProfile", profile);
        JsonObject user = new JsonObject();
        user.addProperty("id", randomHex(16));
        user.add("properties", new com.google.gson.JsonArray());
        resp.add("user", user);
        return resp;
    }

    private JsonObject buildRefreshResponse() {
        String clientToken = randomHex(16);
        JsonObject resp = new JsonObject();
        resp.addProperty("accessToken", randomHex(32));
        resp.addProperty("clientToken", clientToken);
        JsonObject profile = new JsonObject();
        profile.addProperty("id", uuid.isEmpty() ? randomHex(8) + "-" + randomHex(4) + "-" + randomHex(4) + "-" + randomHex(4) + "-" + randomHex(12) : uuid);
        profile.addProperty("name", name);
        resp.add("selectedProfile", profile);
        JsonObject user = new JsonObject();
        user.addProperty("id", randomHex(16));
        user.add("properties", new com.google.gson.JsonArray());
        resp.add("user", user);
        return resp;
    }

    private JsonObject buildProfile(String unsignedParam) {
        JsonObject result = new JsonObject();
        result.addProperty("id", uuid.isEmpty() ? randomUuid() : uuid);
        result.addProperty("name", name);
        com.google.gson.JsonArray props = new com.google.gson.JsonArray();
        JsonObject tex = texturesProperty();
        if (tex != null) {
            if ("true".equals(unsignedParam)) {
                JsonObject up = new JsonObject();
                up.addProperty("name", "textures");
                up.addProperty("value", tex.get("value").getAsString());
                props.add(up);
            } else {
                props.add(tex);
            }
        }
        result.add("properties", props);
        return result;
    }

    private JsonObject texturesProperty() {
        if (skinHash == null && capeHash == null) return null;
        JsonObject payload = new JsonObject();
        payload.addProperty("timestamp", System.currentTimeMillis());
        payload.addProperty("profileId", uuid.isEmpty() ? randomUuid() : uuid);
        payload.addProperty("profileName", name);
        JsonObject textures = new JsonObject();
        if (skinHash != null) {
            JsonObject skin = new JsonObject();
            skin.addProperty("url", apiRoot() + "/textures/" + skinHash);
            if ("slim".equals(model)) {
                JsonObject meta = new JsonObject();
                meta.addProperty("model", "slim");
                skin.add("metadata", meta);
            }
            textures.add("SKIN", skin);
        }
        if (capeHash != null) {
            JsonObject cape = new JsonObject();
            cape.addProperty("url", apiRoot() + "/textures/" + capeHash);
            textures.add("CAPE", cape);
        }
        payload.add("textures", textures);
        String value = Base64.getEncoder().encodeToString(
                JSON.stringify(payload).getBytes(StandardCharsets.UTF_8));
        String signature = signRsaSha1(value);

        JsonObject result = new JsonObject();
        result.addProperty("name", "textures");
        result.addProperty("value", value);
        result.addProperty("signature", signature);
        return result;
    }

    private void respondTexture(java.io.OutputStream os, String requestedHash) throws Exception {
        if (capeHash != null && requestedHash.equals(capeHash)) {
            respondBinary(os, 200, "image/png", capeBuffer);
            return;
        }
        if (skinHash == null || !requestedHash.equals(skinHash)) {
            JsonObject err = new JsonObject();
            err.addProperty("error", "NotFound");
            err.addProperty("errorMessage", "Texture not found");
            respondJson(os, 404, err);
            return;
        }
        respondBinary(os, 200, "image/png", skinBuffer);
    }

    private void respondJson(java.io.OutputStream os, int status, JsonObject data) throws Exception {
        String text = JSON.stringify(data);
        byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
        os.write(("HTTP/1.1 " + status + " OK\r\n" +
                "Content-Type: application/json; charset=utf-8\r\n" +
                "Content-Length: " + bytes.length + "\r\n" +
                "Connection: close\r\n" +
                "\r\n").getBytes(StandardCharsets.UTF_8));
        os.write(bytes);
        os.flush();
    }

    private void respondEmpty(java.io.OutputStream os, int status) throws Exception {
        os.write(("HTTP/1.1 " + status + " OK\r\n" +
                "Connection: close\r\n" +
                "\r\n").getBytes(StandardCharsets.UTF_8));
        os.flush();
    }

    private void respondBinary(java.io.OutputStream os, int status, String contentType, byte[] data) throws Exception {
        String header = "HTTP/1.1 " + status + " OK\r\n" +
                "Content-Type: " + contentType + "\r\n" +
                "Content-Length: " + data.length + "\r\n" +
                "Cache-Control: no-store\r\n" +
                "Connection: close\r\n" +
                "\r\n";
        os.write(header.getBytes(StandardCharsets.UTF_8));
        os.write(data);
        os.flush();
    }

    // ─────────── 上游转发 ───────────

    private void proxyRequest(InputStream is, java.io.OutputStream os,
                               String method, String fullPath, String queryPart) {
        try {
            String targetUrl = upstream + fullPath + (queryPart.isEmpty() ? "" : "?" + queryPart);
            HttpURLConnection conn = (HttpURLConnection) new URL(targetUrl).openConnection();
            conn.setRequestMethod(method);
            conn.setRequestProperty("User-Agent", "AllayLauncher/1.0");
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(15000);
            conn.setDoInput(true);
            conn.setDoOutput(false);

            int code = conn.getResponseCode();
            InputStream respIs = code >= 400 ? conn.getErrorStream() : conn.getInputStream();
            if (respIs == null) respIs = new java.io.ByteArrayInputStream(new byte[0]);

            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            while ((n = respIs.read(buf)) != -1) baos.write(buf, 0, n);
            respIs.close();

            byte[] body = baos.toByteArray();
            String respHeader = "HTTP/1.1 " + code + " OK\r\n" +
                    "Content-Type: application/json; charset=utf-8\r\n" +
                    "Content-Length: " + body.length + "\r\n" +
                    "Connection: close\r\n" +
                    "\r\n";
            os.write(respHeader.getBytes(StandardCharsets.UTF_8));
            os.write(body);
            os.flush();
        } catch (Exception e) {
            Log.w(TAG, "上游转发失败: " + e.getMessage());
            try {
                respondEmpty(os, 204);
            } catch (Exception ignored) {}
        }
    }

    // ─────────── 端口检测 ───────────

    private int findFreePort() throws Exception {
        java.net.ServerSocket s = new java.net.ServerSocket(0);
        int p = s.getLocalPort();
        s.close();
        return p;
    }

    private boolean isListening() {
        try {
            java.net.Socket s = new java.net.Socket("127.0.0.1", port);
            s.close();
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    // ─────────── 工具 ───────────

    private String signRsaSha1(String value) {
        if (privateKey == null) return "";
        try {
            java.security.Signature sig = java.security.Signature.getInstance("SHA1withRSA");
            sig.initSign(privateKey);
            sig.update(value.getBytes(StandardCharsets.UTF_8));
            return Base64.getEncoder().encodeToString(sig.sign());
        } catch (Exception e) {
            Log.w(TAG, "RSA-SHA1 签名失败", e);
            return "";
        }
    }

    private static String randomUuid() {
        String hex = randomHex(16) + "-" + randomHex(4) + "-" + randomHex(4) + "-" + randomHex(4) + "-" + randomHex(12);
        return hex;
    }

    private static String randomHex(int bytes) {
        byte[] b = new byte[bytes];
        new java.security.SecureRandom().nextBytes(b);
        StringBuilder sb = new StringBuilder();
        for (byte bb : b) sb.append(String.format("%02x", bb));
        return sb.toString();
    }

    private static String normalizeUuid(String value) {
        if (value == null) return "";
        String hex = value.replaceAll("[^0-9a-fA-F]", "").toLowerCase();
        return hex.length() == 32 ? hex : "";
    }

    private static String offlineUuid(String name) {
        try {
            java.security.MessageDigest md = java.security.MessageDigest.getInstance("MD5");
            byte[] hash = md.digest(("OfflinePlayer:" + (name != null ? name : "Player")).getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder();
            for (byte b : hash) sb.append(String.format("%02x", b));
            String h = sb.toString();
            return h.substring(0, 8) + "-" + h.substring(8, 12) + "-" + h.substring(12, 16) + "-"
                    + h.substring(16, 20) + "-" + h.substring(20);
        } catch (Exception e) {
            return randomUuid();
        }
    }

    private static String sha256Hex(byte[] data) {
        try {
            java.security.MessageDigest md = java.security.MessageDigest.getInstance("SHA-256");
            byte[] hash = md.digest(data);
            StringBuilder sb = new StringBuilder();
            for (byte b : hash) sb.append(String.format("%02x", b));
            return sb.toString();
        } catch (Exception e) {
            return "";
        }
    }

    private static String readAll(File file) throws Exception {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        try (InputStream is = new java.io.FileInputStream(file)) {
            byte[] buf = new byte[4096];
            int n;
            while ((n = is.read(buf)) != -1) baos.write(buf, 0, n);
        }
        return baos.toString(StandardCharsets.UTF_8.name());
    }

    private static byte[] readAllBytes(File file) throws Exception {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        try (InputStream is = new java.io.FileInputStream(file)) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = is.read(buf)) != -1) baos.write(buf, 0, n);
        }
        return baos.toByteArray();
    }

    private static void writeAll(File file, String content) throws Exception {
        file.getParentFile().mkdirs();
        try (java.io.FileOutputStream fos = new java.io.FileOutputStream(file)) {
            fos.write(content.getBytes(StandardCharsets.UTF_8));
        }
    }

    // 极简 JSON 序列化（避免依赖外部库）
    static class JSON {
        static String stringify(JsonObject obj) {
            StringBuilder sb = new StringBuilder("{");
            boolean first = true;
            for (String key : obj.keySet()) {
                if (!first) sb.append(",");
                first = false;
                sb.append("\"").append(escapeJson(key)).append("\":");
                appendValue(sb, obj.get(key));
            }
            sb.append("}");
            return sb.toString();
        }

        private static void appendValue(StringBuilder sb, com.google.gson.JsonElement el) {
            if (el == null || el.isJsonNull()) {
                sb.append("null");
            } else if (el.isJsonPrimitive()) {
                com.google.gson.JsonPrimitive p = el.getAsJsonPrimitive();
                if (p.isString()) {
                    sb.append("\"").append(escapeJson(p.getAsString())).append("\"");
                } else if (p.isBoolean()) {
                    sb.append(p.getAsBoolean());
                } else {
                    sb.append(p.getAsNumber());
                }
            } else if (el.isJsonArray()) {
                com.google.gson.JsonArray arr = el.getAsJsonArray();
                sb.append("[");
                for (int i = 0; i < arr.size(); i++) {
                    if (i > 0) sb.append(",");
                    appendValue(sb, arr.get(i));
                }
                sb.append("]");
            } else if (el.isJsonObject()) {
                sb.append(stringify(el.getAsJsonObject()));
            }
        }

        private static String escapeJson(String s) {
            if (s == null) return "";
            StringBuilder sb = new StringBuilder();
            for (char c : s.toCharArray()) {
                switch (c) {
                    case '"': sb.append("\\\""); break;
                    case '\\': sb.append("\\\\"); break;
                    case '\n': sb.append("\\n"); break;
                    case '\r': sb.append("\\r"); break;
                    case '\t': sb.append("\\t"); break;
                    default: sb.append(c);
                }
            }
            return sb.toString();
        }
    }
}
