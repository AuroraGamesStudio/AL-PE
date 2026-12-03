package com.aurorastudio.allaylauncher;

import android.app.ActivityManager;
import android.content.Context;
import android.util.Log;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import net.kdt.pojavlaunch.CriticalNativeTest;
import net.kdt.pojavlaunch.utils.JREUtils;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileReader;
import java.util.ArrayList;
import java.util.List;

/**
 * PojavLauncher 内核集成层（真实实现）。
 *
 * 与旧版本的区别：不再使用 ProcessBuilder 启动 bin/java（Android 10+ W^X 限制必然失败），
 * 改为通过 libpojavexec.so 的 JVM 入口 {@code com.oracle.dalvik.VMLauncher#launchJVM}
 * 在当前进程内 dlopen libjli.so 并调用 JLI_Launch 启动 JVM。
 */
public class PojavLauncher {

    private static final String TAG = "AllayLauncher";

    public static final int DEFAULT_JAVA_VERSION = 17;

    private final Context context;

    /** 本次启动的版本是否走 LWJGL 3.4 / SDL 渲染路径（供 GameActivity 选择 Surface 处理方式） */
    public static volatile boolean sdlLaunch = false;

    private volatile boolean jvmLaunched = false;
    private volatile boolean cancelled = false;
    private Thread gameThread;

    public PojavLauncher(Context context) {
        this.context = context;
    }

    // ==================== 启动 ====================

    public JsonObject launch(String versionId, JsonElement options) {
        JsonObject result = new JsonObject();
        result.addProperty("success", false);

        if (jvmLaunched) {
            result.addProperty("message", "游戏已在运行中");
            return result;
        }

        int maxMemory = 1024;
        int javaVersion = 0;
        String username = "Allay";
        String uuid = java.util.UUID.randomUUID().toString().replace("-", "");
        String accessToken = "0";
        String clientId = "";
        String userType = "legacy";

        if (options != null && options.isJsonObject()) {
            JsonObject opts = options.getAsJsonObject();
            if (opts.has("maxMemory")) maxMemory = opts.get("maxMemory").getAsInt();
            if (opts.has("javaVersion")) javaVersion = opts.get("javaVersion").getAsInt();
            if (opts.has("username")) username = opts.get("username").getAsString();
            if (opts.has("uuid")) uuid = opts.get("uuid").getAsString().replace("-", "");
            if (opts.has("accessToken")) accessToken = opts.get("accessToken").getAsString();
            if (opts.has("clientId")) clientId = opts.get("clientId").getAsString();
            if (opts.has("userType")) userType = opts.get("userType").getAsString();
        }

        try {
            File versionDir = new File(Paths.getVersionDir(context, versionId));
            File gameJar = new File(versionDir, versionId + ".jar");
            File versionJsonFile = new File(versionDir, versionId + ".json");
            if (!versionJsonFile.exists()) {
                result.addProperty("message", "版本 " + versionId + " 未安装，请先下载游戏文件。");
                return result;
            }
            if (!gameJar.exists()) {
                result.addProperty("message", "缺少游戏主文件 " + gameJar.getName());
                return result;
            }

            JsonObject version = JsonParser.parseString(readAll(versionJsonFile)).getAsJsonObject();

            // 26.x 起游戏改用 LWJGL 3.4 + SDL 创建窗口：改用内置的
            // LWJGL 3.4.1 运行时（含 SDL 绑定）+ libSDL3.so + SDL Java 胶水，
            // 并在 Surface 就绪时由 SdlBridge 完成启动器侧初始化。
            sdlLaunch = usesSdlWindowing(version);
            if (sdlLaunch) {
                // 必须在游戏 JVM 解析 LWJGL/SDL 符号之前安装 dlsym 钩子
                SdlBridge.ensureHooks();
            }

            if (javaVersion <= 0) {
                javaVersion = version.has("javaVersion")
                        && version.getAsJsonObject("javaVersion").has("majorVersion")
                        ? version.getAsJsonObject("javaVersion").get("majorVersion").getAsInt()
                        : DEFAULT_JAVA_VERSION;
            }

            // 组件就绪检查（首次启动时需要先下载 JRE）
            if (!ComponentManager.isReady(context, javaVersion)) {
                result.addProperty("message", "Java " + javaVersion + " 运行环境未就绪，请先完成首次初始化");
                result.addProperty("needComponents", true);
                result.addProperty("javaVersion", javaVersion);
                return result;
            }

            final int finalJavaVersion = javaVersion;
            final int finalMaxMemory = maxMemory;
            final String finalUser = username;
            final String finalUuid = uuid;
            final String finalToken = accessToken;
            final String finalClientId = clientId;
            final String finalUserType = userType;

            cancelled = false;
            jvmLaunched = true;

            gameThread = new Thread(() -> {
                try {
                    // 启动前自检：补齐缺失的资源/库（首次安装被中断、或版本新增资源都会走到这里）
                    repairResources(versionId);
                    startJvm(versionId, version, versionDir, finalJavaVersion, finalMaxMemory,
                            finalUser, finalUuid, finalToken, finalClientId, finalUserType);
                } catch (Throwable t) {
                    Log.e(TAG, "JVM 启动失败", t);
                    jvmLaunched = false;
                }
            }, "mc-jvm-launcher");
            gameThread.setDaemon(false);
            gameThread.start();

            result.addProperty("success", true);
            result.addProperty("message", "正在启动 Minecraft " + versionId);
            result.addProperty("javaVersion", javaVersion);

        } catch (Exception e) {
            Log.e(TAG, "启动失败", e);
            jvmLaunched = false;
            result.addProperty("success", false);
            result.addProperty("message", "启动失败: " + e.getMessage());
        }
        return result;
    }

    /**
     * 启动前资源自检：把缺失的资源对象 / 依赖库 / 客户端 jar 重新下载。
     * 对应「后续启动需要其它库时重新下载」的需求；失败不阻塞启动。
     */
    private void repairResources(String versionId) {
        // 自检会遍历全部依赖库与数千个资源对象（外部存储 stat 很慢），
        // 用版本 json 的指纹做缓存：版本没变就跳过，显著缩短启动耗时。
        File versionJson = new File(Paths.getVersionDir(context, versionId), versionId + ".json");
        File marker = new File(context.getFilesDir(), "repair-" + versionId + ".ok");
        String key = versionJson.length() + ":" + versionJson.lastModified();
        try {
            if (versionJson.isFile() && marker.isFile() && key.equals(readAll(marker).trim())) {
                Log.i(TAG, "资源自检已缓存，跳过");
                return;
            }
        } catch (Throwable ignored) {
        }
        try {
            VersionService versionService = new VersionService(context);
            int repaired = VersionInstaller.repairMissing(versionId, versionService,
                    (stage, stageIndex, percent, message) -> {
                        Log.i(TAG, "资源自检 " + percent + "% " + message);
                        JsBridge bridge = JsBridge.instance;
                        if (bridge != null) {
                            JsonObject evt = new JsonObject();
                            evt.addProperty("versionId", versionId);
                            evt.addProperty("percent", percent);
                            evt.addProperty("message", message);
                            bridge.emit("launch:progress", evt);
                        }
                    });
            Log.i(TAG, "资源自检完成，补下载 " + repaired + " 个文件");
            try (java.io.FileWriter w = new java.io.FileWriter(marker)) {
                w.write(key);
            }
        } catch (Throwable t) {
            Log.w(TAG, "资源自检失败（继续启动）: " + t.getMessage());
        }
    }

    /**
     * 在当前进程内启动 JVM。
     */
    private void startJvm(String versionId, JsonObject version, File versionDir,
                          int javaVersion, int maxMemoryMB,
                          String username, String uuid, String accessToken,
                          String clientId, String userType) throws Exception {

        File jreHome = ComponentManager.getJreDir(context, javaVersion);
        String nativeLibDir = context.getApplicationInfo().nativeLibraryDir;
        File minecraftRoot = new File(Paths.getMinecraftRoot(context));
        // 整合包 / 实例：版本目录对应的 instances/<versionId> 存在时，
        // 用它作为 MC 的 gameDir，使 mods、config、saves 与其它版本隔离。
        File instanceDir = new File(new File(minecraftRoot, "instances"), versionId);
        File gameDir = new File(instanceDir, "instance.json").isFile() ? instanceDir : minecraftRoot;
        File nativesDir = new File(Paths.getNativesDir(context, versionId));
        nativesDir.mkdirs();

        final boolean sdl = sdlLaunch;
        File lwjglNatives = null;
        if (sdl) {
            if (!LwjglRuntime.ensureInstalled(context)) {
                throw new IllegalStateException("LWJGL " + LwjglRuntime.VERSION + " 运行时解压失败");
            }
            lwjglNatives = LwjglRuntime.getNativesDir(context);
        }
        // 旧版把 natives 解压在版本目录下（外部存储），这里补齐到私有目录
        syncLegacyNatives(nativesDir, new File(Paths.getVersionDir(context, versionId), "natives"));

        // 1. 设置环境变量（必须在 JVM 启动前完成）
        String jreLibDir = new File(jreHome, "lib").getAbsolutePath();
        JREUtils.jvmLibraryPath = new File(jreLibDir, "server").getAbsolutePath();
        JREUtils.LD_LIBRARY_PATH = nativeLibDir + ":" + jreLibDir + ":"
                + JREUtils.jvmLibraryPath + ":" + nativesDir.getAbsolutePath();
        JREUtils.setLdLibraryPath(JREUtils.LD_LIBRARY_PATH);

        if (sdl) {
            applySdlEnv(nativeLibDir);
        } else {
            applyRendererEnv(nativeLibDir);
        }

        // 2. 预加载 JRE 原生库
        JREUtils.initJavaRuntime(jreHome.getAbsolutePath());

        // 3. CriticalNative 支持检测（失败仅告警）
        try {
            CriticalNativeTest.invokeTest();
        } catch (Throwable t) {
            Log.w(TAG, "CriticalNative 自检失败: " + t.getMessage());
        }

        // 4. 组装参数
        List<String> cpEntries = buildClasspath(version, versionDir, sdl);
        String classpath = String.join(":", cpEntries);
        Log.i(TAG, "classpath 条目数=" + cpEntries.size() + " 长度=" + classpath.length());
        for (String cp : cpEntries) {
            if (cp.contains("/versions/")) Log.i(TAG, "客户端 jar: " + cp + " 存在=" + new File(cp).exists());
        }

        List<String> args = new ArrayList<>();
        args.add("java"); // argv[0]，JLI_Launch 作为 progname

        args.add("-Djava.home=" + jreHome.getAbsolutePath());
        args.add("-Djava.io.tmpdir=" + context.getCacheDir().getAbsolutePath());
        args.add("-Djna.boot.library.path=" + nativeLibDir);
        args.add("-Djna.tmpdir=" + nativesDir.getAbsolutePath());
        args.add("-Djava.library.path=" + nativesDir.getAbsolutePath() + ":" + nativeLibDir);
        args.add("-Duser.home=" + Paths.getLauncherRoot(context));
        args.add("-Duser.language=zh");
        args.add("-Duser.country=CN");
        args.add("-Dos.name=Linux");
        args.add("-Dos.version=Android");
        args.add("-Dpojav.path.minecraft=" + minecraftRoot.getAbsolutePath());
        args.add("-Dpojav.path.private.account=" + Paths.getLauncherRoot(context));
        args.add("-Dorg.lwjgl.vulkan.libname=libvulkan.so");
        if (sdl && lwjglNatives != null) {
            // 26.x：LWJGL 3.4.1 的核心/GL/FreeType 原生库都从
            // 解压出的 per-version 目录加载，必须排在 APK 内 3.3.3 库之前。
            args.add("-Dorg.lwjgl.librarypath=" + lwjglNatives.getAbsolutePath()
                    + ":" + nativeLibDir + ":" + nativesDir.getAbsolutePath());
            // 3.4.1 没有随附 jemalloc，使用系统分配器避免告警
            args.add("-Dorg.lwjgl.system.allocator=system");
            // MC 26.x 启动时预加载 spvc（SPIRV-Cross），由 APK 内置库提供
            args.add("-Dorg.lwjgl.spvc.libname=spirv-cross-c-shared");
            // OpenAL 仍使用 APK 内置的 Android 版
            args.add("-Dorg.lwjgl.openal.libname=" + nativeLibDir + "/libopenal.so");
        } else {
            // LWJGL 3 优先从 org.lwjgl.librarypath 查找原生库，这里指向 APK 的 lib 目录，
            // 直接使用 jniLibs 里的 Android 版 liblwjgl.so / liblwjgl_opengl.so / libopenal.so，
            // 避免它去 jar 里解出 glibc 版 .so 后 dlopen 失败。
            args.add("-Dorg.lwjgl.librarypath=" + nativeLibDir + ":" + nativesDir.getAbsolutePath());
        }
        args.add("-Dorg.lwjgl.system.SharedLibraryExtractPath=" + nativesDir.getAbsolutePath());
        // LWJGL 的 GL.createCapabilities() 会从 OPENGL_LIBRARY_NAME 指定的库中
        // dlsym("glGetError")（或经 glXGetProcAddress 解析）。liblwjgl_opengl.so
        // 只导出 JNI 符号（Java_org_lwjgl_opengl_GL...），没有裸 glGetError，
        // 会导致 "Core OpenGL functions could not be found"。gl4es 导出了裸
        // glGetError/glGetString/glXGetProcAddress，因此必须指向 gl4es。
        args.add("-Dorg.lwjgl.opengl.libname=" + (sdl ? "libmobileglues.so" : "libgl4es_114.so"));
        // APK 内置的 LWJGL 原生库版本（3.3.3-snapshot）与版本 json 里的 lwjgl jar 版本
        // （1.20.1 为 3.3.1）不一致，LWJGL 会做版本校验并报错，这里关闭校验。
        args.add("-Dorg.lwjgl.util.NoChecks=true");
        args.add("-Djna.nosys=false");
        args.add("-Dglfwstub.initEgl=false");
        args.add("-Dglfwstub.windowWidth=" + getScreenWidth());
        args.add("-Dglfwstub.windowHeight=" + getScreenHeight());
        args.add("-Djdk.lang.Process.launchMechanism=FORK");
        // ModernFix 默认按 (核心数-3) 配置后台线程，4 核设备只会给 1 个线程，
        // 资源/模型加载被串行化。这里按核心数-1 显式指定（最多 4）。
        int bgThreads = Math.max(1, Math.min(4, Runtime.getRuntime().availableProcessors() - 1));
        args.add("-Dmax.bg.threads=" + bgThreads);
        // 模拟器（MuMu 等）的 QEMU CPU 会在 CPUID 里报告 avx，但操作系统没有启用
        // XCR0 的 YMM 位（/proc/cpuinfo 缺少 osxsave），执行 AVX 指令会触发 SIGILL。
        // JVM 的 call_stub 等会保存 YMM 寄存器，必须显式关闭 AVX。
        if ("x86_64".equals(ComponentManager.getAbi())) {
            args.add("-XX:UseAVX=0");
            args.add("-XX:UseSSE=4");
        }
        args.add("-Djava.class.path=" + classpath);
        args.add("-cp");
        args.add(classpath);

        applyMemoryArgs(args, maxMemoryMB);

        // 版本自带 jvm 参数（-D 与 -X 保留，-cp/-Xmx 等由我们自己接管）
        applyVersionJvmArgs(args, version, versionDir, minecraftRoot, nativesDir);

        String mainClass = version.has("mainClass")
                ? version.get("mainClass").getAsString()
                : "net.minecraft.client.main.Main";
        args.add(mainClass);

        // 5. 游戏参数
        applyGameArgs(args, version, versionId, minecraftRoot, gameDir, username, uuid,
                accessToken, clientId, userType);

        Log.i(TAG, "JVM 参数: " + args);

        // 6. 切换工作目录
        JREUtils.chdir(versionDir.getAbsolutePath());

        // 7. 切换到游戏画面
        if (context instanceof GameActivity) {
            ((GameActivity) context).showGameSurface();
        }

        // 8. 把 JVM 的 stdout/stderr 重定向到日志文件，
        //    否则 JVM 初始化失败的报错会随进程静默退出（Zygote: exited cleanly (1)）。
        //    注意：原生侧直接 open 该路径，不会创建父目录，所以这里事先建好目录和文件。
        File logFile = new File(new File(context.getFilesDir(), "logs"), "latest.log");
        File logParent = logFile.getParentFile();
        if (logParent != null) logParent.mkdirs();
        try {
            if (!logFile.exists()) logFile.createNewFile();
            net.kdt.pojavlaunch.Logger.begin(logFile.getAbsolutePath());
            Log.i(TAG, "JVM 日志: " + logFile.getAbsolutePath());
        } catch (Throwable t) {
            Log.w(TAG, "启动 JVM 日志失败: " + t);
        }

        // 9. 进程内启动 JVM（阻塞直到游戏退出）
        int code = com.oracle.dalvik.VMLauncher.launchJVM(args.toArray(new String[0]));

        Log.i(TAG, "JVM 已退出，code=" + code);
        jvmLaunched = false;

        if (context instanceof GameActivity) {
            final int exitCode = code;
            ((GameActivity) context).runOnUiThread(() -> ((GameActivity) context).onGameExit(exitCode));
        }
    }

    /**
     * SDL / MobileGlues 渲染环境（MC 26.x）。
     *
     * 关键：不能设置 POJAV_RENDERER。LWJGL 的 Pojav 补丁一旦检测到该变量，
     * glCreateCapabilities 会调用 glfwMakeContextCurrent 走 Pojav 的 EGL 桥；
     * SDL 路径没有初始化该桥，会直接 SIGSEGV（pojavMakeCurrent）。
     */
    private void applySdlEnv(String nativeLibDir) {
        // MobileGlues 自带 EGL 实现，可满足 RenderPearl 的桌面 GL 属性请求
        File mgDir = new File(context.getFilesDir(), "mobileglues");
        if (!mgDir.exists()) mgDir.mkdirs();
        // MC 26.3 启动时要编译约 400 个 RenderPearl 管线着色器。开启 GLSL 磁盘缓存后，
        // 后续启动直接复用 translank/spirv-cross 的转换结果，能明显缩短启动时间。
        ensureMobileGluesConfig(mgDir);
        seedMobileGluesShaderCache(mgDir);
        setEnv("LIBGL_ES", "3");
        setEnv("LIBGL_EGL", "libmobileglues.so");
        setEnv("SDL_EGL_LIBRARY", nativeLibDir + "/libmobileglues.so");
        setEnv("SDL_OPENGL_LIBRARY", "libmobileglues.so");
        setEnv("MG_DIR_PATH", mgDir.getAbsolutePath());
        setEnv("MG_COUNT_LAUNCH", "1");
        setEnv("FORCE_VSYNC", "false");
        setEnv("AWTSTUB_WIDTH", String.valueOf(getScreenWidth()));
        setEnv("AWTSTUB_HEIGHT", String.valueOf(getScreenHeight()));
    }

    /**
     * 首次启动时把内置的着色器缓存复制到 MG_DIR_PATH。
     * 缓存按着色器源码哈希索引，26.3 的原版管线可全部命中，
     * 首次启动也能省掉 translang/spirv-cross 的重复转换（实测约 60 秒）。
     */
    private void seedMobileGluesShaderCache(File mgDir) {
        File cacheFile = new File(mgDir, "glsl_cache.tmp");
        if (cacheFile.isFile()) return;
        try (java.io.InputStream in = context.getAssets().open("mobileglues/glsl_cache.tmp");
             java.io.FileOutputStream out = new java.io.FileOutputStream(cacheFile)) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
            Log.i(TAG, "已预置 MobileGlues 着色器缓存");
        } catch (Throwable t) {
            Log.w(TAG, "预置着色器缓存失败: " + t.getMessage());
            //noinspection ResultOfMethodCallIgnored
            cacheFile.delete();
        }
    }

    /** 写入 MobileGlues 推荐配置（仅在缺失时补充，不覆盖用户自定义项） */
    private void ensureMobileGluesConfig(File mgDir) {
        File cfg = new File(mgDir, "config.json");
        JsonObject root = new JsonObject();
        if (cfg.isFile()) {
            try {
                root = JsonParser.parseString(readAll(cfg)).getAsJsonObject();
            } catch (Throwable ignored) {
            }
        }
        if (root.has("maxGlslCacheSize")) return;
        root.addProperty("maxGlslCacheSize", 32);
        try (java.io.FileWriter w = new java.io.FileWriter(cfg)) {
            w.write(root.toString());
        } catch (Throwable t) {
            Log.w(TAG, "写入 MobileGlues 配置失败: " + t.getMessage());
        }
    }

    /** gl4es 渲染环境（Pojav 的 pojavInit 依赖这些变量，缺失会 strcmp(NULL) 崩溃） */
    private void applyRendererEnv(String nativeLibDir) {        setEnv("LIBGL_ES", "2");
        setEnv("LIBGL_NAME", "libgl4es_114.so");
        // MC 1.17+ 全程使用 FBO 渲染（场景后处理、GUI 混合、全景背景立方体贴图），
        // gl4es 必须开启 framebuffer 模拟，否则出现背景错色（品红/黑）、字体错乱。
        setEnv("LIBGL_FB", "1");
        setEnv("LIBGL_GL", "21");
        setEnv("LIBGL_MIPMAP", "3");
        setEnv("LIBGL_NORMALIZE", "1");
        setEnv("LIBGL_NOINTOVLHACK", "1");
        setEnv("LIBGL_NOERROR", "1");
        setEnv("POJAV_RENDERER", "opengles");
        // pojavInitOpenGL 中无条件执行 strcmp(getenv("FORCE_VSYNC"), "true")，
        // 该变量缺失时 getenv 返回 NULL 会直接 SIGSEGV（strcmp+0x134），必须显式赋值。
        setEnv("FORCE_VSYNC", "false");
        setEnv("AWTSTUB_WIDTH", String.valueOf(getScreenWidth()));
        setEnv("AWTSTUB_HEIGHT", String.valueOf(getScreenHeight()));
    }

    /**
     * 修改进程环境变量。Android 上 android.os.Process.setEnv 属于隐藏 API（12+ 反射被拦截），
     * 必须走公开的 android.system.Os.setenv（API 21+），否则环境变量一个都设不进去。
     */
    private static void setEnv(String key, String value) {
        String now = null;
        try {
            android.system.Os.setenv(key, value, true);
            now = android.system.Os.getenv(key);
        } catch (Throwable t) {
            try {
                Class<?> clazz = Class.forName("android.os.Process");
                java.lang.reflect.Method m = clazz.getDeclaredMethod("setEnv", String.class, String.class);
                m.setAccessible(true);
                m.invoke(null, key, value);
                now = System.getenv(key);
            } catch (Throwable ignored) {
            }
        }
        Log.i(TAG, "setenv " + key + "=" + now);
    }

    private void applyMemoryArgs(List<String> args, int maxMemoryMB) {
        int avail = getAvailableMemoryMB();
        int requested = maxMemoryMB;
        // MC 26.x + 大型整合包的资源加载/世界生成明显吃堆，1GB 会频繁 GC；
        // 在总内存允许时把下限提到 1536MB（低内存设备仍受 60% 上限约束）。
        if (sdlLaunch && avail >= 3500) requested = Math.max(requested, 1536);
        // 模拟器/低内存设备保护：不超过可用内存的 60%
        int capped = Math.max(256, Math.min(requested, (int) (avail * 0.6)));
        args.add("-Xms" + Math.max(128, capped / 4) + "M");
        args.add("-Xmx" + capped + "M");
        args.add("-XX:+UnlockExperimentalVMOptions");
        args.add("-XX:+UseSerialGC");
        args.add("-XX:MaxGCPauseMillis=50");
    }

    // ==================== 参数拼装 ====================

    /** 版本是否使用 LWJGL 3.4 的 SDL 窗口系统（26.x 起） */
    private static boolean usesSdlWindowing(JsonObject version) {
        if (!version.has("libraries") || !version.get("libraries").isJsonArray()) return false;
        for (JsonElement el : version.getAsJsonArray("libraries")) {
            if (!el.isJsonObject()) continue;
            JsonObject lib = el.getAsJsonObject();
            if (!lib.has("name")) continue;
            if (lib.get("name").getAsString().startsWith("org.lwjgl:lwjgl-sdl:")) {
                return true;
            }
        }
        return false;
    }

    /** group:artifact:version[:classifier] → Maven 本地仓库相对路径 */
    private static String mavenPath(JsonObject lib) {
        if (!lib.has("name")) return null;
        String[] parts = lib.get("name").getAsString().split(":");
        if (parts.length < 3) return null;
        String group = parts[0];
        String artifact = parts[1];
        String version = parts[2];
        String classifier = parts.length > 3 ? parts[3] : "";
        String file = artifact + "-" + version
                + (classifier.isEmpty() ? "" : "-" + classifier) + ".jar";
        return group.replace('.', '/') + "/" + artifact + "/" + version + "/" + file;
    }

    private List<String> buildClasspath(JsonObject version, File versionDir, boolean sdl) {
        List<String> list = new ArrayList<>();
        if (sdl) {
            // 26.x：用内置 LWJGL 3.4.1 运行时（含 SDL 绑定、GLFW 桩）替换版本自带的
            // org.lwjgl 3.4.3 桌面 jar；后者在 Android 上既缺原生库又是桌面实现。
            for (String jar : LwjglRuntime.getJarPaths(context)) list.add(jar);
        }
        // 支撑 jar：lwjgl-glfw-classes.jar 是 Pojav 的 3.3.3 GLFW 桩实现，
        // 会覆盖游戏自带的 lwjgl-glfw（桌面 EGL/GLX 路径）。
        // SDL 版本不能用它：其中的旧 org.lwjgl.system.Configuration 会遮蔽 3.4.1 核心类。
        File supportDir = ComponentManager.getSupportDir(context);
        if (supportDir.isDirectory()) {
            File[] support = supportDir.listFiles();
            if (support != null) {
                for (File f : support) {
                    if (!f.isFile() || !f.getName().endsWith(".jar")) continue;
                    if (sdl && f.getName().equals("lwjgl-glfw-classes.jar")) continue;
                    list.add(f.getAbsolutePath());
                }
            }
        }
        File librariesDir = new File(Paths.getLibrariesDir(context));
        JsonArray libs = version.has("libraries") ? version.getAsJsonArray("libraries") : null;
        if (libs != null) {
            for (JsonElement el : libs) {
                if (!el.isJsonObject()) continue;
                JsonObject lib = el.getAsJsonObject();
                if (!rulesAllow(lib)) continue;
                String name = lib.has("name") ? lib.get("name").getAsString() : "";
                if (sdl && name.startsWith("org.lwjgl")) {
                    // 由内置 3.4.1 运行时统一提供
                    continue;
                }
                String path = null;
                if (lib.has("downloads") && lib.get("downloads").isJsonObject()) {
                    JsonObject downloads = lib.getAsJsonObject("downloads");
                    if (downloads.has("artifact") && downloads.get("artifact").isJsonObject()) {
                        JsonObject artifact = downloads.getAsJsonObject("artifact");
                        if (artifact.has("path")) path = artifact.get("path").getAsString();
                    }
                }
                // Fabric/Quilt 的库没有 downloads.artifact，只有 maven 坐标（name + url），
                // 需按 group:artifact:version 推导出本地路径，否则加载器核心不会进入 classpath
                if (path == null) path = mavenPath(lib);
                if (path == null) continue;
                // 桌面平台的 LWJGL natives 不能进 classpath：LWJGL 会从 jar 里解出
                // glibc 版 .so 并 dlopen，在 Android 上必然失败（libdl.so.2 not found）。
                // Android 版原生库由 APK 的 jniLibs 提供，通过 org.lwjgl.librarypath 加载。
                if (path.contains("natives-linux") || path.contains("natives-windows")
                        || path.contains("natives-macos")) {
                    continue;
                }
                File jar = new File(librariesDir, path);
                if (jar.exists()) list.add(jar.getAbsolutePath());
            }
        }
        File clientJar = new File(versionDir, version.get("id").getAsString() + ".jar");
        if (clientJar.exists()) list.add(clientJar.getAbsolutePath());
        return list;
    }

    private void applyVersionJvmArgs(List<String> args, JsonObject version, File versionDir,
                                     File minecraftRoot, File nativesDir) {
        if (!version.has("arguments") || !version.getAsJsonObject("arguments").has("jvm")) return;
        JsonArray jvmArgs = version.getAsJsonObject("arguments").getAsJsonArray("jvm");
        for (JsonElement el : jvmArgs) {
            String value = resolveArgElement(el);
            if (value == null || value.isEmpty()) continue;
            // 已由我们接管或不适用于 Android 的参数
            // 注意：版本 json 的 jvm 段里自带 "-cp ${classpath}"，若不剔除会把
            // 我们自己拼好的 classpath 覆盖成字面量 "${classpath}"，
            // 表现为 ClassNotFoundException: net.minecraft.client.main.Main。
            if (value.startsWith("-Xms") || value.startsWith("-Xmx")
                    || value.equals("-d32") || value.equals("-d64")
                    || value.startsWith("-Xint")
                    || value.equals("-cp") || value.equals("-classpath")
                    || value.contains("${classpath}")
                    || value.startsWith("-Djava.class.path=")
                    || value.startsWith("-Dorg.lwjgl.opengl.libname")
                    || value.startsWith("-Dorg.lwjgl.freetype.libname")
                    || value.startsWith("-XX:ActiveProcessorCount")
                    || value.startsWith("-XX:+UseTransparentHugePages")
                    || value.startsWith("-XX:+UseLargePages")
                    || value.startsWith("-XX:+UseLargePagesInMetaspace")) {
                continue;
            }
            if (value.startsWith("-Djava.library.path=") || value.startsWith("-Djna.tmpdir=")
                    || value.startsWith("-Djava.io.tmpdir=") || value.startsWith("-Dos.name=")) {
                continue;
            }
            value = substitute(value, version, versionDir, minecraftRoot, nativesDir);
            args.add(value);
        }
    }

    private void applyGameArgs(List<String> args, JsonObject version, String versionId,
                               File minecraftRoot, File gameDir, String username, String uuid,
                               String accessToken, String clientId, String userType) {
        File assetsDir = new File(Paths.getAssetsDir(context));
        String assetIndex = version.has("assetIndex")
                && version.getAsJsonObject("assetIndex").has("id")
                ? version.getAsJsonObject("assetIndex").get("id").getAsString()
                : version.has("assets") ? version.get("assets").getAsString() : "legacy";

        if (version.has("arguments") && version.getAsJsonObject("arguments").has("game")) {
            JsonArray gameArgs = version.getAsJsonObject("arguments").getAsJsonArray("game");
            for (JsonElement el : gameArgs) {
                String value = resolveArgElement(el);
                if (value == null) continue;
                value = value.replace("${auth_player_name}", username)
                        .replace("${version_name}", versionId)
                        .replace("${game_directory}", gameDir.getAbsolutePath())
                        .replace("${assets_root}", assetsDir.getAbsolutePath())
                        .replace("${assets_index_name}", assetIndex)
                        .replace("${auth_uuid}", uuid)
                        .replace("${auth_access_token}", accessToken)
                        .replace("${auth_session}", accessToken)
                        .replace("${user_type}", userType)
                        .replace("${version_type}", "Allay")
                        .replace("${clientid}", clientId)
                        .replace("${auth_xuid}", clientId)
                        .replace("${user_properties}", "{}")
                        .replace("${resolution_width}", String.valueOf(getScreenWidth()))
                        .replace("${resolution_height}", String.valueOf(getScreenHeight()))
                        .replace("${launcher_name}", "AllayLauncher")
                        .replace("${launcher_version}", "1.0.1.2")
                        .replace("${library_directory}", Paths.getLibrariesDir(context))
                        .replace("${classpath_separator}", ":");
                args.add(value);
            }
        } else if (version.has("minecraftArguments")) {
            for (String s : version.get("minecraftArguments").getAsString().split(" ")) {
                if (s.isEmpty()) continue;
                args.add(s.replace("${auth_player_name}", username)
                        .replace("${version_name}", versionId)
                        .replace("${game_directory}", gameDir.getAbsolutePath())
                        .replace("${assets_root}", assetsDir.getAbsolutePath())
                        .replace("${assets_index_name}", assetIndex)
                        .replace("${auth_uuid}", uuid)
                        .replace("${auth_access_token}", accessToken)
                        .replace("${user_type}", userType)
                        .replace("${version_type}", "Allay"));
            }
        }
    }

    /** 解析 arguments 元素：字符串直接返回，对象按 rules 判定后返回 value。 */
    private String resolveArgElement(JsonElement el) {
        if (el.isJsonPrimitive()) return el.getAsString();
        if (!el.isJsonObject()) return null;
        JsonObject obj = el.getAsJsonObject();
        if (obj.has("rules")) {
            boolean allow = false;
            for (JsonElement r : obj.getAsJsonArray("rules")) {
                JsonObject rule = r.getAsJsonObject();
                String action = rule.has("action") ? rule.get("action").getAsString() : "allow";
                boolean matches = true;
                if (rule.has("os")) {
                    JsonObject os = rule.getAsJsonObject("os");
                    String name = os.has("name") ? os.get("name").getAsString() : "";
                    String arch = os.has("arch") ? os.get("arch").getAsString() : "";
                    if (!name.isEmpty() && !"linux".equals(name) && !"android".equals(name)) matches = false;
                    if (!arch.isEmpty() && !archMatches(arch)) matches = false;
                }
                if (rule.has("features")) matches = false;
                if (matches) allow = "allow".equals(action);
            }
            if (!allow) return null;
        }
        if (obj.has("value")) {
            JsonElement v = obj.get("value");
            if (v.isJsonArray()) return v.getAsJsonArray().size() > 0
                    ? v.getAsJsonArray().get(0).getAsString() : null;
            return v.getAsString();
        }
        return null;
    }

    private String substitute(String value, JsonObject version, File versionDir,
                              File minecraftRoot, File nativesDir) {
        return value.replace("${version_name}", version.has("id") ? version.get("id").getAsString() : "")
                .replace("${game_directory}", minecraftRoot.getAbsolutePath())
                .replace("${assets_root}", Paths.getAssetsDir(context))
                .replace("${natives_directory}", nativesDir.getAbsolutePath())
                .replace("${library_directory}", Paths.getLibrariesDir(context))
                .replace("${classpath_separator}", ":")
                .replace("${launcher_name}", "AllayLauncher")
                .replace("${launcher_version}", "1.0.1.2");
    }

    private boolean rulesAllow(JsonObject lib) {
        if (!lib.has("rules")) return true;
        boolean allow = false;
        for (JsonElement r : lib.getAsJsonArray("rules")) {
            JsonObject rule = r.getAsJsonObject();
            String action = rule.has("action") ? rule.get("action").getAsString() : "allow";
            boolean matches = true;
            if (rule.has("os")) {
                JsonObject os = rule.getAsJsonObject("os");
                String name = os.has("name") ? os.get("name").getAsString() : "";
                String arch = os.has("arch") ? os.get("arch").getAsString() : "";
                if (!name.isEmpty() && !"linux".equals(name) && !"android".equals(name)) matches = false;
                if (!arch.isEmpty() && !archMatches(arch)) matches = false;
            }
            if (matches) allow = "allow".equals(action);
        }
        return allow;
    }

    private boolean archMatches(String arch) {
        String abi = ComponentManager.getAbi();
        boolean is64 = abi.equals("arm64") || abi.equals("x86_64");
        switch (arch) {
            case "x86": return !is64;
            case "x86_64": return is64;
            case "arm64": return "arm64".equals(abi);
            case "arm32": return "arm32".equals(abi);
            default: return false;
        }
    }

    // ==================== 状态 ====================

    public JsonObject stop() {
        JsonObject result = new JsonObject();
        cancelled = true;
        if (jvmLaunched) {
            // JVM 在进程内运行，只能通过退出整个进程结束
            result.addProperty("success", true);
            result.addProperty("message", "已请求结束游戏进程");
            if (context instanceof GameActivity) {
                GameActivity activity = (GameActivity) context;
                activity.runOnUiThread(activity::requestGracefulExit);
            }
        } else {
            result.addProperty("success", false);
            result.addProperty("message", "游戏未在运行");
        }
        return result;
    }

    public boolean isRunning() {
        return jvmLaunched;
    }

    public JsonObject cancel() {
        JsonObject result = new JsonObject();
        cancelled = true;
        result.addProperty("success", true);
        result.addProperty("message", "已取消启动");
        jvmLaunched = false;
        return result;
    }

    public JsonObject findOrphan() {
        JsonObject o = new JsonObject();
        o.addProperty("orphan", false);
        return o;
    }

    // ==================== 工具 ====================

    /** 私有 natives 目录为空时，从旧版外部存储目录补齐（linker 只允许 dlopen 私有目录） */
    private static void syncLegacyNatives(File target, File legacy) {
        try {
            File[] cur = target.listFiles();
            if (cur != null && cur.length > 0) return;
            if (!legacy.isDirectory()) return;
            File[] kids = legacy.listFiles();
            if (kids == null) return;
            Log.i(TAG, "同步 natives: " + legacy + " -> " + target);
            for (File k : kids) ComponentManager.copyTree(k, new File(target, k.getName()));
        } catch (Exception e) {
            Log.w(TAG, "同步 natives 失败: " + e.getMessage());
        }
    }

    private int getScreenWidth() {
        return context.getResources().getDisplayMetrics().widthPixels;
    }

    private int getScreenHeight() {
        return context.getResources().getDisplayMetrics().heightPixels;
    }

    private int getAvailableMemoryMB() {
        ActivityManager am = (ActivityManager) context.getSystemService(Context.ACTIVITY_SERVICE);
        ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
        am.getMemoryInfo(mi);
        return (int) (mi.totalMem / (1024L * 1024L));
    }

    private static String readAll(File f) throws Exception {
        StringBuilder sb = new StringBuilder();
        try (BufferedReader r = new BufferedReader(new FileReader(f))) {
            String line;
            while ((line = r.readLine()) != null) sb.append(line).append('\n');
        }
        return sb.toString();
    }
}
