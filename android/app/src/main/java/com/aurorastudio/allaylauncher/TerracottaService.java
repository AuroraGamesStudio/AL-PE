package com.aurorastudio.allaylauncher;

import android.content.Context;
import android.content.Intent;
import android.net.VpnService;
import android.os.Build;
import android.util.Log;

import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import net.burningtnt.terracotta.TerracottaAndroidAPI;

import java.io.File;
import java.util.HashMap;
import java.util.Map;

/**
 * 陶瓦一键联机服务（Android）。
 *
 * 与桌面端不同，Android 不允许执行应用数据目录中的二进制，官方提供了
 * libterracotta.so（JNI 库）+ TerracottaAndroidAPI。这里直接加载该库，
 * 由它驱动 EasyTier；需要 TUN 设备时通过 TerracottaVpnService 建立 VPN。
 *
 * 状态由 TerracottaAndroidAPI.getState() 返回的 JSON 轮询得到，
 * 字段与桌面端 /state 接口一致（state/room/profiles/url）。
 */
public class TerracottaService {

    private static final String TAG = "Terracotta";
    /** 随 APK 打包的组件版本（jniLibs/.../libterracotta.so） */
    public static final String VERSION = "0.4.2";

    private static final int POLL_INTERVAL = 500;
    private static final int MAX_POLL_FAILURES = 6;

    private static final Map<String, String> STATUS_FROM_API = new HashMap<>();
    static {
        STATUS_FROM_API.put("idle", "idle");
        STATUS_FROM_API.put("starting", "starting");
        STATUS_FROM_API.put("waiting", "waiting");
        STATUS_FROM_API.put("host-scanning", "host_scanning");
        STATUS_FROM_API.put("host-starting", "host_starting");
        STATUS_FROM_API.put("host-ok", "host_ready");
        STATUS_FROM_API.put("guest-connecting", "guest_connecting");
        STATUS_FROM_API.put("guest-starting", "guest_starting");
        STATUS_FROM_API.put("guest-ok", "guest_ready");
        STATUS_FROM_API.put("exception", "error");
        STATUS_FROM_API.put("fatal", "fatal");
    }

    private static TerracottaService sInstance;

    public static synchronized TerracottaService get(Context context) {
        if (sInstance == null) {
            sInstance = new TerracottaService(context.getApplicationContext());
        }
        return sInstance;
    }

    private final Context context;
    private final Gson gson = new Gson();
    private final JsonObject state = new JsonObject();

    private volatile boolean nativeReady = false;
    private volatile boolean polling = false;
    private int pollFailures = 0;
    private Thread pollThread;

    private String playerName = "";
    private String roomCode = "";
    private JsonArray players = new JsonArray();
    private int serverPort = 0;
    private String lastError = "";
    /** 等待 VPN 授权后自动重试的动作（start / host / join） */
    private volatile String pendingAction = null;
    private volatile JsonObject pendingPayload = null;

    private TerracottaService(Context context) {
        this.context = context;
        resetStateFields();
    }

    // ==================== 状态 ====================

    private void resetStateFields() {
        state.addProperty("status", "idle");
        state.addProperty("roomCode", "");
        state.add("players", new JsonArray());
        state.addProperty("httpPort", 0);
        state.addProperty("serverPort", 0);
        state.addProperty("downloadProgress", 0);
        state.addProperty("downloadStage", "");
        state.addProperty("binaryInstalled", isInstalled());
        state.addProperty("installedVersion", isInstalled() ? VERSION : "");
        state.addProperty("errorType", "");
        state.addProperty("errorMessage", "");
    }

    private void emit() {
        state.addProperty("binaryInstalled", isInstalled());
        state.addProperty("installedVersion", isInstalled() ? VERSION : "");
        JsBridge bridge = JsBridge.instance;
        if (bridge != null) {
            bridge.emit("terracotta:state", gson.fromJson(state.toString(), JsonObject.class));
        }
    }

    private void emitError(String type, String message) {
        state.addProperty("status", "error");
        state.addProperty("errorType", type);
        state.addProperty("errorMessage", message);
        emit();
    }

    public JsonObject getState() {
        state.addProperty("binaryInstalled", isInstalled());
        state.addProperty("installedVersion", isInstalled() ? VERSION : "");
        state.addProperty("roomCode", roomCode);
        state.add("players", players.deepCopy());
        state.addProperty("serverPort", serverPort);
        return state.deepCopy();
    }

    // ==================== 组件信息 ====================

    public String platformKey() {
        String abi = ComponentManager.getAbi();
        if ("arm64".equals(abi)) return "android-arm64v8a";
        if ("arm32".equals(abi)) return "android-armv7";
        if ("x86_64".equals(abi)) return "android-x86_64";
        if ("x86".equals(abi)) return "android-x86";
        return "android-" + abi;
    }

    private boolean isInstalled() {
        try {
            File f = new File(context.getApplicationInfo().nativeLibraryDir, "libterracotta.so");
            return f.exists();
        } catch (Throwable t) {
            return false;
        }
    }

    private File installDir() {
        File dir = new File(context.getFilesDir(), "net.burningtnt.terracotta");
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    public JsonObject checkForUpdate() {
        JsonObject o = new JsonObject();
        boolean installed = isInstalled();
        o.addProperty("installedVersion", installed ? VERSION : "");
        o.addProperty("latestVersion", VERSION);
        o.addProperty("updateAvailable", false);
        return o;
    }

    /** 组件随 APK 内置，返回安装完成状态 */
    public JsonObject download() {
        JsonObject o = new JsonObject();
        if (!isInstalled()) {
            String msg = "当前设备架构（" + platformKey() + "）没有内置陶瓦联机组件";
            emitError("install", msg);
            o.addProperty("success", false);
            o.addProperty("error", "os");
            o.addProperty("message", msg);
            return o;
        }
        // 只更新空闲/错误状态下的安装信息，避免打断正在进行的联机会话
        String current = state.has("status") ? state.get("status").getAsString() : "idle";
        if ("idle".equals(current) || "error".equals(current)) {
            state.addProperty("status", "idle");
            state.addProperty("downloadProgress", 1);
            state.addProperty("downloadStage", "complete");
            state.addProperty("errorType", "");
            state.addProperty("errorMessage", "");
            emit();
        }
        o.addProperty("success", true);
        o.addProperty("version", VERSION);
        return o;
    }

    public JsonObject openFolder() {
        JsonObject o = new JsonObject();
        o.addProperty("success", true);
        o.addProperty("path", installDir().getAbsolutePath());
        return o;
    }

    // ==================== 初始化 ====================

    /**
     * 初始化陶瓦原生核心。首次需要 VPN 授权：会拉起系统授权对话框，
     * 用户同意后再次点击即可。
     */
    private synchronized boolean ensureNative() {
        if (nativeReady) return true;
        if (!isInstalled()) {
            lastError = "当前设备架构（" + platformKey() + "）没有内置陶瓦联机组件";
            return false;
        }
        try {
            Intent prepare = VpnService.prepare(context);
            if (prepare != null) {
                prepare.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(prepare);
                lastError = "请在弹出的系统对话框中允许启动器建立 VPN 连接，然后重试";
                return false;
            }
        } catch (Throwable t) {
            lastError = "检查 VPN 授权失败：" + t.getMessage();
            return false;
        }

        try {
            startVpnService();
            TerracottaAndroidAPI.initialize(context, () -> {
                TerracottaVpnService svc = TerracottaVpnService.getInstance();
                if (svc != null) {
                    svc.fulfillPendingRequest();
                } else {
                    startVpnService();
                }
            });
            nativeReady = true;
            startPoller();
            return true;
        } catch (Throwable t) {
            Log.w(TAG, "初始化陶瓦失败", t);
            lastError = "陶瓦联机初始化失败：" + t.getMessage();
            return false;
        }
    }

    private void startVpnService() {
        try {
            Intent intent = new Intent(context, TerracottaVpnService.class);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent);
            } else {
                context.startService(intent);
            }
        } catch (Throwable t) {
            Log.w(TAG, "启动 VPN 服务失败: " + t.getMessage());
        }
    }

    /** 记录因等待 VPN 授权而失败的操作，授权完成后自动重试 */
    private void rememberPending(String action, JsonObject payload) {
        if (lastError != null && lastError.contains("VPN")) {
            pendingAction = action;
            pendingPayload = payload == null ? new JsonObject() : payload.deepCopy();
        }
    }

    /** 应用回到前台（例如刚关闭 VPN 授权对话框）时调用 */
    public void onAppResumed() {
        final String action = pendingAction;
        if (action == null) return;
        try {
            if (VpnService.prepare(context) != null) return;
        } catch (Throwable t) {
            return;
        }
        pendingAction = null;
        final JsonObject payload = pendingPayload;
        pendingPayload = null;
        new Thread(() -> {
            try {
                if ("host".equals(action)) host(payload);
                else if ("join".equals(action)) join(payload);
                else start(payload);
            } catch (Throwable ignored) {
            }
        }, "terracotta-retry").start();
    }

    // ==================== 会话 ====================

    public JsonObject start(JsonObject payload) {
        JsonObject o = new JsonObject();
        if (!ensureNative()) {
            rememberPending("start", payload);
            emitError("os", lastError);
            o.addProperty("success", false);
            o.addProperty("error", "vpn");
            o.addProperty("message", lastError);
            return o;
        }
        playerName = optString(payload, "playerName", playerName);
        roomCode = "";
        players = new JsonArray();
        serverPort = 0;
        try {
            TerracottaAndroidAPI.setWaiting();
        } catch (Throwable t) {
            String msg = "陶瓦联机启动失败：" + t.getMessage();
            emitError("terracotta", msg);
            o.addProperty("success", false);
            o.addProperty("error", "terracotta");
            o.addProperty("message", msg);
            return o;
        }
        state.addProperty("status", "waiting");
        state.addProperty("roomCode", "");
        state.add("players", new JsonArray());
        state.addProperty("serverPort", 0);
        state.addProperty("errorType", "");
        state.addProperty("errorMessage", "");
        emit();
        o.addProperty("success", true);
        return o;
    }

    public JsonObject host(JsonObject payload) {
        JsonObject o = new JsonObject();
        String name = optString(payload, "playerName", playerName).trim();
        if (name.isEmpty()) {
            o.addProperty("success", false);
            o.addProperty("error", "player-name");
            o.addProperty("message", "请先填写玩家名");
            return o;
        }
        if (!ensureNative()) {
            rememberPending("host", payload);
            emitError("os", lastError);
            o.addProperty("success", false);
            o.addProperty("error", "vpn");
            o.addProperty("message", lastError);
            return o;
        }
        playerName = name;
        try {
            TerracottaAndroidAPI.setScanning(optString(payload, "roomCode", ""), name);
            state.addProperty("status", "host_scanning");
            state.addProperty("errorType", "");
            state.addProperty("errorMessage", "");
            emit();
            o.addProperty("success", true);
            return o;
        } catch (Throwable t) {
            String msg = "创建房间失败：" + t.getMessage();
            emitError("terracotta", msg);
            o.addProperty("success", false);
            o.addProperty("error", "host");
            o.addProperty("message", msg);
            return o;
        }
    }

    public JsonObject join(JsonObject payload) {
        JsonObject o = new JsonObject();
        String name = optString(payload, "playerName", playerName).trim();
        String code = optString(payload, "roomCode", "").trim();
        if (name.isEmpty()) {
            o.addProperty("success", false);
            o.addProperty("error", "player-name");
            o.addProperty("message", "请先填写玩家名");
            return o;
        }
        if (!code.matches("(?i)^U/[A-Z0-9]{4}(?:-[A-Z0-9]{4}){3}$")) {
            o.addProperty("success", false);
            o.addProperty("error", "room-code");
            o.addProperty("message", "房间码格式不正确");
            return o;
        }
        if (!ensureNative()) {
            rememberPending("join", payload);
            emitError("os", lastError);
            o.addProperty("success", false);
            o.addProperty("error", "vpn");
            o.addProperty("message", lastError);
            return o;
        }
        playerName = name;
        try {
            boolean valid = TerracottaAndroidAPI.setGuesting(code, name);
            if (!valid) {
                o.addProperty("success", false);
                o.addProperty("error", "room-code");
                o.addProperty("message", "房间码格式不正确");
                return o;
            }
            state.addProperty("status", "guest_connecting");
            state.addProperty("errorType", "");
            state.addProperty("errorMessage", "");
            emit();
            o.addProperty("success", true);
            return o;
        } catch (Throwable t) {
            String msg = "加入房间失败：" + t.getMessage();
            emitError("terracotta", msg);
            o.addProperty("success", false);
            o.addProperty("error", "join");
            o.addProperty("message", msg);
            return o;
        }
    }

    /** Android 版（EasyTier 内置）暂不支持 MOTD/图标配置，直接返回成功 */
    public JsonObject setConfig(JsonObject payload) {
        JsonObject o = new JsonObject();
        o.addProperty("success", true);
        return o;
    }

    public JsonObject stop() {
        return clearSession();
    }

    public JsonObject reset() {
        return clearSession();
    }

    private JsonObject clearSession() {
        if (nativeReady) {
            try {
                TerracottaAndroidAPI.setWaiting();
            } catch (Throwable ignored) {
            }
        }
        stopPoller();
        roomCode = "";
        players = new JsonArray();
        serverPort = 0;
        state.addProperty("status", "idle");
        state.addProperty("roomCode", "");
        state.add("players", new JsonArray());
        state.addProperty("serverPort", 0);
        state.addProperty("downloadProgress", 0);
        state.addProperty("downloadStage", "");
        state.addProperty("errorType", "");
        state.addProperty("errorMessage", "");
        emit();
        JsonObject o = new JsonObject();
        o.addProperty("success", true);
        return o;
    }

    // ==================== 轮询 ====================

    private void startPoller() {
        stopPoller();
        polling = true;
        pollFailures = 0;
        pollThread = new Thread(() -> {
            while (polling) {
                sleep(POLL_INTERVAL);
                if (!polling) break;
                try {
                    String body = TerracottaAndroidAPI.getState();
                    pollFailures = 0;
                    applyApiState(body);
                } catch (Throwable t) {
                    pollFailures++;
                    if (pollFailures >= MAX_POLL_FAILURES) {
                        polling = false;
                        emitError("terracotta", "与陶瓦联机核心的连接已断开：" + t.getMessage());
                        break;
                    }
                }
            }
        }, "terracotta-poller");
        pollThread.setDaemon(true);
        pollThread.start();
    }

    private void stopPoller() {
        polling = false;
        pollFailures = 0;
        pollThread = null;
    }

    private void applyApiState(String body) {
        try {
            JsonObject api = JsonParser.parseString(body).getAsJsonObject();
            String rawState = optString(api, "state", "");
            String status = STATUS_FROM_API.containsKey(rawState)
                    ? STATUS_FROM_API.get(rawState) : "error";

            String room = optString(api, "room", "");
            roomCode = room;

            if (api.has("profiles") && api.get("profiles").isJsonArray()) {
                JsonArray arr = new JsonArray();
                for (JsonElement el : api.getAsJsonArray("profiles")) {
                    if (!el.isJsonObject()) continue;
                    JsonObject p = el.getAsJsonObject();
                    String name = optString(p, "name", "").trim();
                    if (name.isEmpty()) continue;
                    JsonObject item = new JsonObject();
                    item.addProperty("name", name);
                    item.addProperty("kind", optString(p, "kind", "UNKNOWN").toUpperCase());
                    item.addProperty("vendor", optString(p, "vendor", ""));
                    arr.add(item);
                }
                players = arr;
            }

            if ("guest_ready".equals(status) && api.has("url")) {
                int port = portFromUrl(optString(api, "url", ""));
                if (port > 0) serverPort = port;
            } else if ("waiting".equals(status) || "idle".equals(status)) {
                serverPort = 0;
            }

            state.addProperty("status", status);
            state.addProperty("roomCode", roomCode);
            state.add("players", players.deepCopy());
            state.addProperty("serverPort", serverPort);
            if ("error".equals(status) || "fatal".equals(status)) {
                state.addProperty("errorType", "terracotta");
                state.addProperty("errorMessage", "陶瓦联机发生错误（" + rawState + "）");
            } else {
                state.addProperty("errorType", "");
                state.addProperty("errorMessage", "");
            }
            emit();
        } catch (Throwable ignored) {
        }
    }

    private int portFromUrl(String url) {
        if (url == null || url.isEmpty()) return 0;
        try {
            java.net.URL u = new java.net.URL(url);
            if (u.getPort() > 0) return u.getPort();
            if ("https".equals(u.getProtocol())) return 443;
            if ("http".equals(u.getProtocol())) return 80;
        } catch (Throwable ignored) {
        }
        try {
            java.util.regex.Matcher m =
                    java.util.regex.Pattern.compile(":(\\d{1,5})\\b").matcher(url);
            if (m.find()) return Integer.parseInt(m.group(1));
        } catch (Throwable ignored) {
        }
        return 0;
    }

    private static String optString(JsonObject o, String key, String def) {
        try {
            if (o != null && o.has(key) && !o.get(key).isJsonNull()) {
                return o.get(key).getAsString();
            }
        } catch (Throwable ignored) {
        }
        return def;
    }

    private static void sleep(long ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException ignored) {
        }
    }
}
