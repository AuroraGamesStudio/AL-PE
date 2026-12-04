package com.aurorastudio.allaylauncher;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Color;
import android.app.AlertDialog;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.view.inputmethod.InputMethodManager;
import android.webkit.ConsoleMessage;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import androidx.appcompat.app.AppCompatActivity;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import org.lwjgl.glfw.CallbackBridge;

import java.io.File;

/**
 * 游戏进程（:game）内的界面：承载 Minecraft 渲染 Surface 与控件覆盖层。
 *
 * 与启动器分离进程的关键原因：JVM 与 Minecraft 在主线程返回时会调用
 * System.exit，若与启动器同进程会把整个启动器一起杀掉，并且同一个进程
 * 无法再次创建 JVM（表现为“只能启动一次”）。放到 :game 进程后，游戏退出
 * 只结束该进程，启动器保持存活，可反复启动。
 */
public class GameActivity extends AppCompatActivity {

    private static final String TAG = "GameActivity";

    public static final String EXTRA_VERSION_ID = "versionId";
    public static final String EXTRA_OPTIONS = "options";
    public static final String ACTION_STOP_GAME = "com.aurorastudio.allaylauncher.STOP_GAME";
    /** 游戏画面存活标记（跨进程文件）：启动器据此判断能否「返回游戏」 */
    private static final String ALIVE_MARKER = "game_activity.alive";

    private FrameLayout rootLayout;
    private MinecraftGLSurface gameSurface;
    private WebView controlView;
    /** 控件层的聊天输入条正在接收软键盘输入时，物理按键不再转给游戏 */
    private volatile boolean overlayTextInput = false;
    private GrabListener grabListener;
    /** 已请求正常退出，避免重复投递退出事件 / 重复结束进程 */
    private volatile boolean exitRequested = false;
    private volatile boolean processExitStarted = false;
    private String versionId = "";
    /** SDL 抓鼠状态轮询：进入世界/打开菜单时自动切换控件层 GUI 模式 */
    private final Handler grabHandler = new Handler(Looper.getMainLooper());
    private boolean lastGrabbed = false;
    private final Runnable grabPoll = new Runnable() {
        @Override
        public void run() {
            boolean grabbed = PojavLauncher.sdlLaunch
                    ? SdlBridge.isMouseCaptured() : CallbackBridge.isGrabbing();
            if (grabbed != lastGrabbed) {
                lastGrabbed = grabbed;
                if (controlView != null) {
                    controlView.evaluateJavascript(
                            "window.__setGuiMode && window.__setGuiMode(" + grabbed + ")", null);
                }
            }
            grabHandler.postDelayed(this, 500);
        }
    };

    private final BroadcastReceiver stopReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            // 启动器点「结束运行」：先让 MC 正常保存退出，超时才强杀
            runOnUiThread(GameActivity.this::requestGracefulExit);
        }
    };

    private void clearAliveMarker() {
        try {
            File marker = new File(getCacheDir(), ALIVE_MARKER);
            if (marker.exists()) marker.delete();
        } catch (Throwable ignored) {
        }
    }

    /** 写入存活标记（含 :game 进程 pid，用于排除上次异常退出残留的标记） */
    private void writeAliveMarker() {
        try (java.io.FileOutputStream out =
                     new java.io.FileOutputStream(new File(getCacheDir(), ALIVE_MARKER))) {
            out.write(String.valueOf(android.os.Process.myPid()).getBytes("UTF-8"));
        } catch (Throwable t) {
            Log.w(TAG, "写入游戏存活标记失败", t);
        }
    }

    /** 游戏画面是否仍存活：标记存在，且记录的 pid 与正在运行的 :game 进程一致 */
    public static boolean isAlive(Context context, int expectedPid) {
        try {
            File marker = new File(context.getCacheDir(), ALIVE_MARKER);
            if (!marker.exists()) return false;
            byte[] buf = new byte[16];
            int n;
            try (java.io.FileInputStream in = new java.io.FileInputStream(marker)) {
                n = in.read(buf);
            }
            if (n <= 0) return false;
            int pid = Integer.parseInt(new String(buf, 0, n, "UTF-8").trim());
            return pid == expectedPid;
        } catch (Throwable t) {
            return false;
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        writeAliveMarker();

        // WebView 不允许两个进程共用同一数据目录：启动器进程已占用默认目录，
        // 游戏进程（:game）必须使用独立后缀，否则创建 WebView 时会崩溃。
        if (android.os.Build.VERSION.SDK_INT >= 28) {
            try {
                WebView.setDataDirectorySuffix("game");
            } catch (Throwable t) {
                Log.w(TAG, "设置 WebView 数据目录失败: " + t.getMessage());
            }
        }
        // Debug 包允许通过 CDP 检查控件层
        if ((getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            WebView.setWebContentsDebuggingEnabled(true);
        }

        rootLayout = new FrameLayout(this);
        setContentView(rootLayout);

        IntentFilter filter = new IntentFilter(ACTION_STOP_GAME);
        if (android.os.Build.VERSION.SDK_INT >= 33) {
            registerReceiver(stopReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            registerReceiver(stopReceiver, filter);
        }

        // 鼠标锁定状态 → 控件层 GUI 模式自动切换
        grabListener = grabbing -> runOnUiThread(() -> {
            if (controlView != null) {
                controlView.evaluateJavascript(
                        "window.__setGuiMode && window.__setGuiMode(" + grabbing + ")", null);
            }
        });
        CallbackBridge.addGrabListener(grabListener);
        grabHandler.postDelayed(grabPoll, 500);

        versionId = getIntent().getStringExtra(EXTRA_VERSION_ID);
        String optionsJson = getIntent().getStringExtra(EXTRA_OPTIONS);
        if (versionId == null || versionId.isEmpty()) {
            Log.e(TAG, "缺少 versionId，无法启动");
            finish();
            return;
        }

        JsonElement options = null;
        try {
            if (optionsJson != null && !optionsJson.isEmpty()) {
                options = JsonParser.parseString(optionsJson);
            }
        } catch (Throwable t) {
            Log.w(TAG, "解析启动参数失败: " + t.getMessage());
        }

        final JsonElement finalOptions = options;
        JsonObject launchResult = new PojavLauncher(this).launch(versionId, finalOptions);
        if (!launchResult.has("success") || !launchResult.get("success").getAsBoolean()) {
            String message = launchResult.has("message")
                    ? launchResult.get("message").getAsString() : "游戏启动失败";
            runOnUiThread(() -> {
                if (isFinishing()) return;
                new AlertDialog.Builder(this)
                        .setTitle("无法启动游戏")
                        .setMessage(message)
                        .setPositiveButton("返回", (d, w) -> finish())
                        .setCancelable(false)
                        .show();
            });
        }
    }

    // ==================== 游戏画面 / 控件层 ====================

    /**
     * 切换到游戏画面：SurfaceView 铺满，透明控件层覆盖其上。
     * 由 PojavLauncher 在 JVM 启动前于 UI 线程之外调用。
     */
    public void showGameSurface() {
        runOnUiThread(() -> {
            if (gameSurface == null) {
                gameSurface = new MinecraftGLSurface(this);
                gameSurface.setLayoutParams(new FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT));
            }
            if (gameSurface.getParent() == null) {
                rootLayout.addView(gameSurface);
            }
            gameSurface.setVisibility(View.VISIBLE);
            gameSurface.requestFocus();

            ensureControlView();
            controlView.setVisibility(View.VISIBLE);
            controlView.bringToFront();
            controlView.requestFocus();
            // 进入游戏恢复默认控件状态，并按当前鼠标锁定状态同步 GUI 模式
            controlView.evaluateJavascript(
                    "window.__reset && window.__reset();"
                            + "window.__setGuiMode && window.__setGuiMode("
                            + CallbackBridge.isGrabbing() + ")", null);

            // 软键盘不能挤压游戏画面
            getWindow().setSoftInputMode(
                    WindowManager.LayoutParams.SOFT_INPUT_ADJUST_NOTHING
                            | WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN);
        });
    }

    /**
     * SDL 渲染路径：Surface 就绪后交给 SDL3 创建窗口与 GL 上下文。
     * 必须在游戏 JVM 调用 SDL_Init 之前完成。
     */
    public void prepareSdlSurface(android.view.Surface surface, int width, int height) {
        SdlBridge.prepareSurface(this, surface, rootLayout, width, height);
    }

    private void ensureControlView() {        if (controlView != null) return;
        controlView = new WebView(this);
        configureControlView(controlView);
        controlView.addJavascriptInterface(new GameInputBridge(this), "GameInput");
        controlView.loadUrl("file:///android_asset/web/control.html");
        if (controlView.getParent() == null) {
            rootLayout.addView(controlView, new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT));
        }
    }

    private void configureControlView(WebView view) {
        WebSettings s = view.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setAllowFileAccessFromFileURLs(true);
        s.setAllowUniversalAccessFromFileURLs(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setUseWideViewPort(false);
        s.setLoadWithOverviewMode(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);

        view.setBackgroundColor(Color.TRANSPARENT);
        view.setLayerType(View.LAYER_TYPE_HARDWARE, null);
        view.setVerticalScrollBarEnabled(false);
        view.setHorizontalScrollBarEnabled(false);
        view.setOverScrollMode(View.OVER_SCROLL_NEVER);
        view.setFocusable(true);
        view.setFocusableInTouchMode(true);
        view.setClickable(true);
        // 关闭 Android 系统默认焦点高亮（点击控件时出现的蓝色描边框）
        if (android.os.Build.VERSION.SDK_INT >= 26) {
            view.setDefaultFocusHighlightEnabled(false);
        }

        view.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView wv, String url) {
                super.onPageFinished(wv, url);
                // 控件层就绪后按当前鼠标锁定状态同步 GUI 模式
                boolean grabbed = PojavLauncher.sdlLaunch
                        ? SdlBridge.isMouseCaptured() : CallbackBridge.isGrabbing();
                wv.evaluateJavascript(
                        "window.__setGuiMode && window.__setGuiMode(" + grabbed + ")", null);
                applyHotbarMetrics(wv);
            }
        });
        view.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage cm) {
                Log.d("ControlWV", "[" + cm.messageLevel() + "] " + cm.message());
                return true;
            }
        });
    }

    // ==================== 输入 / 生命周期 ====================

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (overlayTextInput) {
            return super.dispatchKeyEvent(event);
        }
        if (gameSurface != null && gameSurface.getVisibility() == View.VISIBLE
                && gameSurface.isSurfaceReady()) {
            if (gameSurface.dispatchKeyEvent(event)) return true;
        }
        return super.dispatchKeyEvent(event);
    }

    @Override
    public void onBackPressed() {
        if (overlayTextInput) {
            hideOverlayKeyboardOnly();
            if (controlView != null) {
                controlView.evaluateJavascript(
                        "window.__closeKeyboard && window.__closeKeyboard()", null);
            }
            return;
        }
        if (gameSurface != null && gameSurface.getVisibility() == View.VISIBLE
                && gameSurface.isSurfaceReady()) {
            long now = SystemClock.uptimeMillis();
            gameSurface.dispatchKeyEvent(new KeyEvent(now, now,
                    KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_ESCAPE, 0));
            gameSurface.dispatchKeyEvent(new KeyEvent(now, now,
                    KeyEvent.ACTION_UP, KeyEvent.KEYCODE_ESCAPE, 0));
            return;
        }
        super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        grabHandler.removeCallbacks(grabPoll);
        if (grabListener != null) {
            CallbackBridge.removeGrabListener(grabListener);
            grabListener = null;
        }
        try {
            unregisterReceiver(stopReceiver);
        } catch (Throwable ignored) {
        }
        if (controlView != null) {
            controlView.destroy();
            controlView = null;
        }
        clearAliveMarker();
        super.onDestroy();
    }

    /**
     * 把控件层底部快捷栏的触摸区域对齐 MC 实际绘制的快捷栏：
     * MC 快捷栏为 182x22 GUI 像素、居中贴底；控件层 CSS 像素 = 设备像素 / density。
     */
    private void applyHotbarMetrics(WebView wv) {
        int guiScale = readGuiScale();
        if (guiScale <= 0) {
            int w = getResources().getDisplayMetrics().widthPixels;
            int h = getResources().getDisplayMetrics().heightPixels;
            int s = 1;
            while (s < 5 && w / (s + 1) >= 320 && h / (s + 1) >= 240) s++;
            guiScale = s;
        }
        float density = getResources().getDisplayMetrics().density;
        if (density <= 0) density = 1f;
        float cssW = 182f * guiScale / density;
        float cssH = 22f * guiScale / density;
        String js = "document.documentElement.style.setProperty('--hotbar-w','" + cssW + "px');"
                + "document.documentElement.style.setProperty('--hotbar-h','" + cssH + "px');";
        wv.evaluateJavascript(js, null);
    }

    /** 读取当前实例 options.txt 的 GUI 缩放；0 表示自动 */
    private int readGuiScale() {
        try {
            File root = new File(Paths.getMinecraftRoot(this));
            File gameDir = new File(new File(root, "instances"), versionId);
            if (!new File(gameDir, "instance.json").isFile()) gameDir = root;
            File options = new File(gameDir, "options.txt");
            if (!options.isFile()) return 0;
            try (java.io.BufferedReader reader =
                         new java.io.BufferedReader(new java.io.FileReader(options))) {
                String line;
                while ((line = reader.readLine()) != null) {
                    if (line.startsWith("guiScale:")) {
                        return Integer.parseInt(line.substring("guiScale:".length()).trim());
                    }
                }
            }
        } catch (Throwable ignored) {
        }
        return 0;
    }

    // ==================== 控件层回调 ====================

    /** 控件层聊天输入条获得/释放按键处理权 */
    public void setTextInputMode(boolean on) {
        overlayTextInput = on;
    }

    /** 显示 / 隐藏控件层的软键盘 */
    public void showOverlayKeyboard(boolean show) {
        InputMethodManager imm =
                (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
        if (imm == null) return;
        if (show) {
            if (controlView != null) {
                controlView.requestFocus();
                imm.showSoftInput(controlView, InputMethodManager.SHOW_FORCED);
            }
        } else {
            hideOverlayKeyboardOnly();
        }
    }

    private void hideOverlayKeyboardOnly() {
        InputMethodManager imm =
                (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
        if (imm != null && controlView != null) {
            imm.hideSoftInputFromWindow(controlView.getWindowToken(), 0);
        }
        overlayTextInput = false;
    }

    /** 悬浮菜单里的「退出游戏」 */
    public void stopGameFromOverlay() {
        showOverlayKeyboard(false);
        requestGracefulExit();
    }

    /**
     * 请求游戏正常退出：向 SDL 投递 SDL_EVENT_QUIT，MC 会执行
     * 「保存世界 → 关闭」流程；若 SDL 尚未就绪则退回强制结束。
     * 兜底 20 秒：游戏无响应时仍然结束进程，避免卡死。
     */
    public void requestGracefulExit() {
        runOnUiThread(() -> {
            if (exitRequested) return;
            exitRequested = true;
            boolean requested = false;
            try {
                requested = PojavLauncher.sdlLaunch && SdlBridge.requestGracefulQuit();
            } catch (Throwable t) {
                Log.w(TAG, "请求保存退出失败", t);
            }
            if (requested) {
                Toast.makeText(this, "正在保存世界并退出…", Toast.LENGTH_LONG).show();
                new Handler(Looper.getMainLooper()).postDelayed(this::exitGameProcess, 20000);
            } else {
                exitGameProcess();
            }
        });
    }

    /** 切回启动器并打开实验室（陶瓦联机），游戏继续在后台运行 */
    public void openLauncherPanel() {
        showOverlayKeyboard(false);
        Intent intent = new Intent(this, MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT | Intent.FLAG_ACTIVITY_NEW_TASK);
        intent.putExtra("openPanel", "lab:mp");
        startActivity(intent);
    }

    /** JVM 正常返回（未调用 System.exit 的情况）：直接关闭游戏界面 */
    public void onGameExit(int exitCode) {
        // 非用户主动退出且退出码非 0：记录异常退出，启动器下次回到前台时提示
        if (exitCode != 0 && !exitRequested) {
            LaunchService.recordAbnormalExit(this, versionId, exitCode);
        }
        exitGameProcess();
    }

    /**
     * 结束游戏进程：先隐藏键盘、回收控件层，再 finish 并杀掉 :game 进程。
     * 只影响本进程，启动器进程不受影响，因此可以连续多次启动游戏。
     */
    private void exitGameProcess() {
        if (processExitStarted) return;
        processExitStarted = true;
        runOnUiThread(() -> {
            try {
                if (controlView != null) {
                    controlView.evaluateJavascript(
                            "window.__releaseAll && window.__releaseAll()", null);
                }
            } catch (Throwable ignored) {
            }
            hideOverlayKeyboardOnly();
            finish();
            new Handler(Looper.getMainLooper()).postDelayed(() -> {
                try {
                    android.os.Process.killProcess(android.os.Process.myPid());
                } catch (Throwable ignored) {
                }
            }, 250);
        });
    }
}
