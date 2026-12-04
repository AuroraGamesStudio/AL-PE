package com.aurorastudio.allaylauncher;

import android.app.ActivityManager;
import android.content.Context;
import android.content.Intent;
import android.webkit.WebView;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;

/**
 * 游戏启动服务：负责把游戏交给独立的 :game 进程（GameActivity）运行。
 *
 * 不能在启动器进程里直接创建 JVM：Minecraft 退出时 System.exit 会把整个
 * 启动器一起结束，而且同一进程无法第二次创建 JVM，表现为「只能启动一次」。
 */
public class LaunchService {

    private static final String GAME_PROCESS_SUFFIX = ":game";
    /** 刚发出启动请求、:game 进程尚未出现在进程列表时的宽限期 */
    private static final long LAUNCH_GRACE_MS = 8000L;
    /** 最近一次启动信息（启动器重启后仍可显示版本与运行时长） */
    private static final String PREFS = "allay_game_state";
    private static final String KEY_VERSION = "last_version_id";
    private static final String KEY_STARTED = "last_started_at";
    /** 异常退出记录：跨进程文件（:game 进程写、启动器进程读） */
    private static final String EXIT_RECORD = "game_last_exit.json";

    private final Context context;
    private final WebView webView;
    private volatile long lastLaunchAt = 0L;

    public LaunchService(Context context, WebView webView) {
        this.context = context;
        this.webView = webView;
    }

    /** 启动游戏：校验版本文件后拉起 :game 进程 */
    public JsonObject launch(String versionId, JsonElement options) {
        JsonObject result = new JsonObject();
        result.addProperty("success", false);

        if (isRunning()) {
            result.addProperty("message", "游戏已在运行中");
            return result;
        }

        int javaVersion = 17;
        try {
            File versionDir = new File(Paths.getVersionDir(context, versionId));
            File versionJsonFile = new File(versionDir, versionId + ".json");
            File gameJar = new File(versionDir, versionId + ".jar");
            if (!versionJsonFile.exists()) {
                result.addProperty("message", "版本 " + versionId + " 未安装，请先下载游戏文件。");
                return result;
            }
            if (!gameJar.exists()) {
                result.addProperty("message", "缺少游戏主文件 " + gameJar.getName());
                return result;
            }
            JsonObject version = JsonParser.parseString(readAll(versionJsonFile)).getAsJsonObject();
            if (version.has("javaVersion")
                    && version.getAsJsonObject("javaVersion").has("majorVersion")) {
                javaVersion = version.getAsJsonObject("javaVersion").get("majorVersion").getAsInt();
            }
            if (!ComponentManager.isReady(context, javaVersion)) {
                result.addProperty("message",
                        "Java " + javaVersion + " 运行环境未就绪，请先完成首次初始化");
                result.addProperty("needComponents", true);
                result.addProperty("javaVersion", javaVersion);
                return result;
            }
        } catch (Exception e) {
            result.addProperty("message", "启动失败: " + e.getMessage());
            return result;
        }

        try {
            Intent intent = new Intent(context, GameActivity.class);
            intent.putExtra(GameActivity.EXTRA_VERSION_ID, versionId);
            intent.putExtra(GameActivity.EXTRA_OPTIONS,
                    options != null ? options.toString() : "{}");
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(intent);
            lastLaunchAt = android.os.SystemClock.uptimeMillis();
            rememberLaunch(versionId);

            result.addProperty("success", true);
            result.addProperty("message", "正在启动 Minecraft " + versionId);
            result.addProperty("javaVersion", javaVersion);
        } catch (Exception e) {
            result.addProperty("message", "启动失败: " + e.getMessage());
        }
        return result;
    }

    /** 请求结束游戏：通知 :game 进程自行退出（不影响启动器进程） */
    public JsonObject stop() {
        JsonObject result = new JsonObject();
        boolean running = isRunning();
        if (running) {
            Intent intent = new Intent(GameActivity.ACTION_STOP_GAME);
            intent.setPackage(context.getPackageName());
            context.sendBroadcast(intent);
            result.addProperty("success", true);
            result.addProperty("message", "已请求结束游戏进程");
        } else {
            result.addProperty("success", false);
            result.addProperty("message", "游戏未在运行");
        }
        return result;
    }

    public boolean isRunning() {
        if (findGameProcessPid() > 0) return true;
        // 刚拉起 Activity、进程还没出现在进程列表里的短暂窗口
        return lastLaunchAt > 0
                && android.os.SystemClock.uptimeMillis() - lastLaunchAt < LAUNCH_GRACE_MS;
    }

    /** 游戏运行状态：是否运行、版本、启动时间与 pid（供启动页运行卡片使用） */
    public JsonObject getState() {
        JsonObject o = new JsonObject();
        int pid = findGameProcessPid();
        o.addProperty("running", pid > 0 || isRunning());
        o.addProperty("pid", pid);
        android.content.SharedPreferences sp =
                context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        o.addProperty("versionId", sp.getString(KEY_VERSION, ""));
        o.addProperty("startedAt", sp.getLong(KEY_STARTED, 0L));
        return o;
    }

    /** 记录本次启动的版本与时间，同时清除上一次的异常退出记录 */
    private void rememberLaunch(String versionId) {
        try {
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                    .putString(KEY_VERSION, versionId)
                    .putLong(KEY_STARTED, System.currentTimeMillis())
                    .apply();
            exitRecordFile(context).delete();
        } catch (Throwable ignored) {
        }
    }

    /** 由 :game 进程在异常退出时调用（写入缓存目录，启动器进程可直接读取） */
    public static void recordAbnormalExit(Context ctx, String versionId, int exitCode) {
        try {
            JsonObject o = new JsonObject();
            o.addProperty("exitCode", exitCode);
            o.addProperty("at", System.currentTimeMillis());
            o.addProperty("versionId", versionId == null ? "" : versionId);
            File f = exitRecordFile(ctx);
            try (java.io.FileWriter w = new java.io.FileWriter(f)) {
                w.write(o.toString());
            }
        } catch (Throwable ignored) {
        }
    }

    private static File exitRecordFile(Context ctx) {
        return new File(ctx.getCacheDir(), EXIT_RECORD);
    }

    /** 上一次游戏异常退出记录；没有则返回空对象 */
    public JsonObject getLastExit() {
        try {
            File f = exitRecordFile(context);
            if (!f.exists()) return new JsonObject();
            JsonObject o = JsonParser.parseString(readAll(f)).getAsJsonObject();
            return o != null ? o : new JsonObject();
        } catch (Throwable t) {
            return new JsonObject();
        }
    }

    public boolean clearLastExit() {
        try {
            exitRecordFile(context).delete();
        } catch (Throwable ignored) {
        }
        return true;
    }

    /** 返回正在运行的游戏：把已有的 GameActivity 重新带回前台，不重新启动游戏。
     * 只有当 :game 进程仍在、且游戏画面（Activity）尚未销毁时才允许，避免重复创建 JVM。
     */
    public JsonObject resume() {
        JsonObject result = new JsonObject();
        result.addProperty("success", false);
        int pid = findGameProcessPid();
        if (pid <= 0) {
            result.addProperty("message", "游戏进程已结束");
            return result;
        }
        if (!GameActivity.isAlive(context, pid)) {
            result.addProperty("message", "游戏画面已关闭，请重新启动游戏");
            return result;
        }
        try {
            Intent intent = new Intent(context, GameActivity.class);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
            context.startActivity(intent);
            result.addProperty("success", true);
            result.addProperty("message", "已返回游戏");
        } catch (Exception e) {
            result.addProperty("message", "返回游戏失败: " + e.getMessage());
        }
        return result;
    }

    /** 残留游戏进程：启动器可见但 :game 仍在运行 */
    public JsonObject findOrphan() {
        JsonObject o = new JsonObject();
        JsonArray arr = new JsonArray();
        int pid = findGameProcessPid();
        if (pid > 0) {
            JsonObject p = new JsonObject();
            p.addProperty("pid", pid);
            arr.add(p);
        }
        o.addProperty("orphan", arr.size() > 0);
        o.add("orphans", arr);
        return o;
    }

    public JsonObject cancel() {
        return stop();
    }

    private int findGameProcessPid() {
        try {
            ActivityManager am =
                    (ActivityManager) context.getSystemService(Context.ACTIVITY_SERVICE);
            if (am == null) return -1;
            String gameProcess = context.getPackageName() + GAME_PROCESS_SUFFIX;
            for (ActivityManager.RunningAppProcessInfo p : am.getRunningAppProcesses()) {
                if (gameProcess.equals(p.processName)) return p.pid;
            }
        } catch (Throwable ignored) {
        }
        return -1;
    }

    private static String readAll(File f) throws Exception {
        try (FileInputStream in = new FileInputStream(f)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return out.toString("UTF-8");
        }
    }
}
