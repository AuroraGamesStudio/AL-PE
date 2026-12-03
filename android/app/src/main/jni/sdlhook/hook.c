/*
 * Allay Launcher native hook layer.
 *
 * 作用：
 * 1) 通过 dlsym 代理接管 MC 26.x（LWJGL 3.4 / SDL3）解析到的 SDL 函数：
 *    - SDL_InitSubSystem：设置移动端 hint；
 *    - SDL_CreateWindow(WithProperties)：Android 单窗口约束下复用主窗口，
 *      并在创建前把 GL profile 强制为 ES（移动渲染器都是 GLES 实现）；
 *    - SDL_DestroyWindow：维护主窗口逻辑引用计数；
 *    - SDL_LoadFunction / SDL_EGL_GetProcAddress：注入 EGL 兼容代理；
 *    - SDL 的 JNI_OnLoad：隔离游戏 JVM，避免 SDL 的 Java 桥被重新绑定。
 * 2) 转储游戏传给 glShaderSource 的源码，便于分析 RenderPearl 生成的 GLSL。
 *
 * 该库在启动器 Dalvik VM 中加载（SdlBridge），但进程内所有 JVM 共用
 * 同一份 linker 符号，因此游戏 JVM 中 LWJGL 的 dlsym 同样会被接管。
 */

#include <android/log.h>
#include <bytehook.h>
#include <dlfcn.h>
#include <jni.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

#define LOG_TAG "AllayNativeHook"
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, LOG_TAG, __VA_ARGS__)
#define LOGW(...) __android_log_print(ANDROID_LOG_WARN, LOG_TAG, __VA_ARGS__)
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, LOG_TAG, __VA_ARGS__)

#define PKG "com.aurorastudio.allaylauncher"
#define SHADER_DUMP_DIR "/data/user/0/" PKG "/files/shader_dump"

typedef uint32_t SDL_InitFlags;
typedef struct SDL_Window SDL_Window;
typedef struct SDL_Rect {
    int x, y, w, h;
} SDL_Rect;

/* ---------- bytehook ---------- */
typedef bytehook_stub_t (*bytehook_hook_all_t)(const char *, const char *, void *,
                                               bytehook_hooked_t, void *);

static bool g_hooks_installed = false;
static JavaVM *g_dalvikVm = NULL;

static bool bytehook_install(void) {
    void *handle = dlopen("libbytehook.so", RTLD_NOW);
    if (handle == NULL) {
        LOGE("dlopen libbytehook.so failed: %s", dlerror());
        return false;
    }
    int (*init_p)(int, bool) = (int (*)(int, bool)) dlsym(handle, "bytehook_init");
    bytehook_hook_all_t hook_all_p =
            (bytehook_hook_all_t) dlsym(handle, "bytehook_hook_all");
    if (init_p == NULL || hook_all_p == NULL) {
        LOGE("bytehook symbols missing");
        return false;
    }
    int status = init_p(BYTEHOOK_MODE_AUTOMATIC, false);
    if (status != BYTEHOOK_STATUS_CODE_OK) {
        LOGW("bytehook_init returned %d (may be already initialized)", status);
    }
    (void) hook_all_p;
    return true;
}

/* ---------- SDL ---------- */
typedef bool (*sdlInitSubSystem_t)(SDL_InitFlags);
typedef bool (*sdlInit_t)(SDL_InitFlags);
typedef bool (*sdlSetHint_t)(const char *, const char *);
typedef bool (*sdlGLSetAttribute_t)(int, int);
typedef SDL_Window *(*sdlCreateWindow_t)(const char *, int, int, uint32_t);
typedef SDL_Window *(*sdlCreateWindowWithProperties_t)(uint32_t);
typedef void (*sdlDestroyWindow_t)(SDL_Window *);
typedef SDL_Window *(*sdlGetWindowFromEvent_t)(const void *);
typedef SDL_Window *(*sdlGetWindowFromID_t)(uint32_t);
typedef void *(*sdlLoadObject_t)(const char *);
typedef void (*sdlUnloadObject_t)(void *);
typedef void *(*sdlLoadFunction_t)(void *, const char *);
typedef void *(*sdlEGLGetProcAddress_t)(const char *);
typedef void *(*dlsym_t)(void *, const char *);
typedef jint (*jni_on_load_t)(JavaVM *, void *);

/* SDL_GL attr 常量（SDL_video.h） */
#define SDL_GL_CONTEXT_PROFILE_MASK 20
#define SDL_GL_CONTEXT_PROFILE_ES 4

/* EGL 常量 */
typedef void *EGLDisplay;
typedef void *EGLConfig;
typedef int EGLint;
typedef int EGLBoolean;
typedef EGLBoolean (*eglChooseConfig_t)(EGLDisplay, const EGLint *, EGLConfig *, EGLint, EGLint *);
typedef void *(*eglCreateContext_t)(EGLDisplay, EGLConfig, void *, const EGLint *);

#define EGL_NONE 0x3038
#define EGL_RENDERABLE_TYPE 0x3040
#define EGL_OPENGL_BIT 0x0008
#define EGL_OPENGL_ES2_BIT 0x0004
#define EGL_OPENGL_ES3_BIT 0x0040
#define EGL_CONTEXT_CLIENT_VERSION 0x3098
#define EGL_CONTEXT_MAJOR_VERSION_KHR 0x30FB
#define EGL_CONTEXT_MINOR_VERSION_KHR 0x30FC

static SDL_Window *g_primaryWindow = NULL;
static unsigned int g_primaryWindowRefs = 0;
static SDL_Window *g_lastEventWindow = NULL;
static bool g_forcedEsProfile = false;

static eglChooseConfig_t g_origEglChooseConfig = NULL;
static eglCreateContext_t g_origEglCreateContext = NULL;

/* 缓存真实 SDL 函数指针：代理内部不得再次 dlsym 被代理的符号，否则递归 */
static sdlInitSubSystem_t g_realSdlInitSubSystem = NULL;
static sdlInit_t g_realSdlInit = NULL;
static sdlCreateWindow_t g_realSdlCreateWindow = NULL;
static sdlCreateWindowWithProperties_t g_realSdlCreateWindowWithProperties = NULL;
static sdlDestroyWindow_t g_realSdlDestroyWindow = NULL;
static sdlGetWindowFromEvent_t g_realSdlGetWindowFromEvent = NULL;
static sdlGetWindowFromID_t g_realSdlGetWindowFromID = NULL;
static sdlLoadObject_t g_realSdlLoadObject = NULL;
static sdlUnloadObject_t g_realSdlUnloadObject = NULL;
static sdlLoadFunction_t g_realSdlLoadFunction = NULL;
static sdlEGLGetProcAddress_t g_realSdlEGLGetProcAddress = NULL;

/** 判断函数指针是否位于指定 soname 的库内 */
static bool pointer_in_lib(void *ptr, const char *lib_name) {
    Dl_info info;
    if (ptr == NULL || lib_name == NULL) return false;
    if (dladdr(ptr, &info) == 0 || info.dli_fname == NULL) return false;
    const char *base = strrchr(info.dli_fname, '/');
    return strcmp(base != NULL ? base + 1 : info.dli_fname, lib_name) == 0;
}

static bool is_mobile_glues(void) {
    const char *egl = getenv("POJAVEXEC_EGL");
    if (egl == NULL) return false;
    const char *base = strrchr(egl, '/');
    return strcmp(base != NULL ? base + 1 : egl, "libmobileglues.so") == 0;
}

static bool gles_compat_enabled(void) {
    const char *renderer = getenv("POJAV_RENDERER");
    if (renderer == NULL) return is_mobile_glues();
    if (strstr(renderer, "desktopgl") != NULL) return false;
    if (strncmp(renderer, "gallium_", 8) == 0) return false;
    if (strcmp(renderer, "custom_gallium") == 0 || strcmp(renderer, "vulkan_zink") == 0) return false;
    if (strncmp(renderer, "opengles", 8) == 0) return true;
    return is_mobile_glues();
}

static bool should_reuse_primary_window(void) {
    const char *value = getenv("POJAV_SDL_REUSE_WINDOW");
    if (value != NULL) return strcmp(value, "1") == 0;
    return true;
}

static void force_es_profile(void) {
    if (!gles_compat_enabled()) return;
    void *sdl = dlopen("libSDL3.so", RTLD_NOLOAD);
    if (sdl == NULL) return;
    sdlGLSetAttribute_t set_attr = (sdlGLSetAttribute_t) dlsym(sdl, "SDL_GL_SetAttribute");
    if (set_attr != NULL) {
        set_attr(SDL_GL_CONTEXT_PROFILE_MASK, SDL_GL_CONTEXT_PROFILE_ES);
        g_forcedEsProfile = true;
    }
}

/* EGL RENDERABLE_TYPE 归一化为 ES2，仅在首选请求失败后作为兼容重试 */
static EGLBoolean normalize_choose_config(const EGLint *attribs, EGLint *fixed, int cap) {
    if (attribs == NULL) return 0;
    int n = 0;
    for (int i = 0; n < cap - 2; i += 2) {
        EGLint attr = attribs[i];
        EGLint val = attribs[i + 1];
        if (attr == EGL_NONE) {
            fixed[n] = EGL_NONE;
            fixed[n + 1] = 0;
            n += 2;
            break;
        }
        if (attr == EGL_RENDERABLE_TYPE) {
            if ((val & (EGL_OPENGL_ES3_BIT | EGL_OPENGL_BIT)) != 0 &&
                (val & EGL_OPENGL_ES2_BIT) == 0) {
                val = (val & ~(EGL_OPENGL_ES3_BIT | EGL_OPENGL_BIT)) | EGL_OPENGL_ES2_BIT;
            }
        }
        fixed[n] = attr;
        fixed[n + 1] = val;
        n += 2;
    }
    return (EGLBoolean) (n > 0);
}

static int normalize_context_attribs(const EGLint *attribs, EGLint *fixed, int cap) {
    int version = 0;
    bool hasClientVersion = false;
    if (attribs == NULL) return 0;
    int n = 0;
    for (int i = 0; n < cap - 2; i += 2) {
        EGLint attr = attribs[i];
        EGLint val = attribs[i + 1];
        if (attr == EGL_NONE) break;
        if (attr == EGL_CONTEXT_MAJOR_VERSION_KHR) {
            if (version == 0) version = val;
            continue;
        }
        if (attr == EGL_CONTEXT_MINOR_VERSION_KHR) continue;
        if (attr == EGL_CONTEXT_CLIENT_VERSION) {
            hasClientVersion = true;
            if (version == 0) version = val;
        }
        if (n >= cap - 2) return 0;
        fixed[n++] = attr;
        fixed[n++] = val;
    }
    if (g_forcedEsProfile && version > 0 && !hasClientVersion) {
        if (n >= cap - 2) return 0;
        fixed[n++] = EGL_CONTEXT_CLIENT_VERSION;
        fixed[n++] = version;
    }
    if (n >= cap - 2) return 0;
    fixed[n++] = EGL_NONE;
    fixed[n++] = 0;
    return version;
}

static void *proxy_eglCreateContext(EGLDisplay dpy, EGLConfig config, void *share,
                                    const EGLint *attribs) {
    if (g_origEglCreateContext == NULL) return NULL;
    void *ctx = g_origEglCreateContext(dpy, config, share, attribs);
    if (ctx != NULL || !gles_compat_enabled()) return ctx;

    EGLint fixed[64];
    int version = normalize_context_attribs(attribs, fixed, 64);
    if (version == 0) return ctx;

    LOGW("eglCreateContext retry without KHR version attrs (CV=%d)", version);
    ctx = g_origEglCreateContext(dpy, config, share, fixed);
    if (ctx != NULL || !g_forcedEsProfile || version <= 2) return ctx;

    LOGW("eglCreateContext retry with CV=2 after CV=%d failed", version);
    EGLint es2[3] = {EGL_CONTEXT_CLIENT_VERSION, 2, EGL_NONE};
    return g_origEglCreateContext(dpy, config, share, es2);
}

static EGLBoolean proxy_eglChooseConfig(EGLDisplay dpy, const EGLint *attribs, EGLConfig *configs,
                                        EGLint size, EGLint *num) {
    if (g_origEglChooseConfig == NULL) return 0;
    EGLBoolean result = g_origEglChooseConfig(dpy, attribs, configs, size, num);
    if (result && num != NULL && *num > 0) return result;
    if (!gles_compat_enabled()) return result;

    EGLint fixed[64];
    if (!normalize_choose_config(attribs, fixed, 64)) return result;
    EGLint fallbackCount = 0;
    EGLBoolean fallback = g_origEglChooseConfig(dpy, fixed, configs, size, &fallbackCount);
    if (fallback && num != NULL) *num = fallbackCount;
    LOGW("eglChooseConfig compatibility fallback result=%d count=%d", fallback, fallbackCount);
    return fallback;
}

static void *inject_egl_proxy(const char *name, void *resolved) {
    if (name == NULL) return resolved;
    if (strcmp(name, "eglChooseConfig") == 0) {
        if (resolved != NULL && g_origEglChooseConfig == NULL)
            g_origEglChooseConfig = (eglChooseConfig_t) resolved;
        if (g_origEglChooseConfig != NULL) resolved = (void *) proxy_eglChooseConfig;
    } else if (strcmp(name, "eglCreateContext") == 0) {
        if (resolved != NULL && g_origEglCreateContext == NULL)
            g_origEglCreateContext = (eglCreateContext_t) resolved;
        if (g_origEglCreateContext != NULL) resolved = (void *) proxy_eglCreateContext;
    }
    return resolved;
}

static void *proxy_SDL_LoadFunction(void *handle, const char *name) {
    if (g_realSdlLoadFunction == NULL) return NULL;
    return inject_egl_proxy(name, g_realSdlLoadFunction(handle, name));
}

static void *proxy_SDL_EGLGetProcAddress(const char *name) {
    if (g_realSdlEGLGetProcAddress == NULL) return NULL;
    return inject_egl_proxy(name, g_realSdlEGLGetProcAddress(name));
}

static bool sdl_prepare_init(SDL_InitFlags flags) {
    (void) flags;
    void *sdl = dlopen("libSDL3.so", RTLD_NOLOAD);
    if (sdl == NULL) {
        LOGE("SDL_InitSubSystem: libSDL3.so not loaded");
        return false;
    }
    sdlSetHint_t set_hint = (sdlSetHint_t) dlsym(sdl, "SDL_SetHint");
    if (set_hint != NULL) {
        set_hint("SDL_RETURN_KEY_HIDES_IME", "true");
        if (is_mobile_glues()) {
            set_hint("SDL_OPENGL_FORCE_SRGB_FRAMEBUFFER", "0");
        }
        set_hint("SDL_ENABLE_SCREEN_KEYBOARD", "1");
        /* MC 创建窗口时拿到的是自然方向的显示尺寸（竖屏 1440x2560），
         * SDL 会据此请求 SENSOR_PORTRAIT，导致启动途中画面翻成竖屏。
         * 显式限定只允许横屏，SDL 会请求 USER_LANDSCAPE。 */
        set_hint("SDL_ORIENTATIONS", "LandscapeLeft LandscapeRight");
    }
    return true;
}

static SDL_Window *reuse_primary_window(void) {
    ++g_primaryWindowRefs;
    LOGI("reusing primary window %p, refs=%u", g_primaryWindow, g_primaryWindowRefs);
    return g_primaryWindow;
}

static void remember_primary_window(SDL_Window *window) {
    if (window == NULL) return;
    g_primaryWindow = window;
    g_primaryWindowRefs = 1;
    LOGI("SDL primary window set %p", window);
}

static bool release_primary_window(SDL_Window *window) {
    if (window == g_primaryWindow) {
        if (g_primaryWindowRefs > 0) {
            g_primaryWindowRefs--;
            LOGI("releasing logical window %p, refs=%u", window, g_primaryWindowRefs);
            if (g_primaryWindowRefs > 0) {
                if (window == g_lastEventWindow) g_lastEventWindow = NULL;
                return false;
            }
            g_primaryWindow = NULL;
        }
        if (window == g_lastEventWindow) g_lastEventWindow = NULL;
    } else if (window == g_lastEventWindow) {
        g_lastEventWindow = NULL;
    }
    return true;
}

/* ---------- glShaderSource 转储 ---------- */
typedef void (*glShaderSource_t)(unsigned int, int, const char *const *, const int *);
static glShaderSource_t g_realGlShaderSource = NULL;
static int g_shaderSeq = 0;

static bool shader_dump_enabled(void) {
    static int enabled = -1;
    if (enabled < 0) {
        const char *value = getenv("ALLAY_SHADER_DUMP");
        enabled = (value != NULL && strcmp(value, "1") == 0) ? 1 : 0;
    }
    return enabled == 1;
}

static void dump_shader_source(unsigned int shader, int count, const char *const *string,
                               const int *length) {
    if (count <= 0 || string == NULL || !shader_dump_enabled()) return;
    mkdir(SHADER_DUMP_DIR, 0700);
    int seq = __sync_fetch_and_add(&g_shaderSeq, 1);
    char path[256];
    snprintf(path, sizeof(path), SHADER_DUMP_DIR "/shader_%05d_%d.glsl", seq, (int) getpid());
    FILE *f = fopen(path, "wb");
    if (f == NULL) {
        LOGE("dump shader open failed: %s", path);
        return;
    }
    size_t total = 0;
    for (int i = 0; i < count; i++) {
        size_t n = (length != NULL && length[i] >= 0) ? (size_t) length[i] : strlen(string[i]);
        fwrite(string[i], 1, n, f);
        total += n;
    }
    fclose(f);
    LOGI("dumped shader %u to %s (%zu bytes)", shader, path, total);
}

/* ---------- RenderPearl 着色器修补 ----------
 * MC 26.3 的 RenderPearl 把 SPIR-V 反编译成 GLSL 时会生成：
 *     layout(location = 0) out vec4 _frag_output_00[2];
 *     for (int attachmentIndex = 0; attachmentIndex < 2; attachmentIndex++)
 *         for (int i_1 = 0; i_1 < 4; i_1++)
 *             _frag_output_00[attachmentIndex][i_1] = ...;
 * 桌面驱动允许用非编译期常量索引 fragment 输出数组，Adreno 的 GLSL ES
 * 编译器则严格拒绝（"array indexes for fragment outputs must be constant"）。
 * 这里把边界很小、且体内用循环变量索引 _frag_output_ 的外层循环展开，
 * 使输出数组下标变为常量；内层对 vec4 分量的动态索引在 ES 中是允许的。
 */

static bool ident_char(char c) {
    return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
           (c >= '0' && c <= '9') || c == '_';
}

static const char *skip_ws(const char *p, const char *end) {
    while (p < end && (*p == ' ' || *p == '\t' || *p == '\r' || *p == '\n')) p++;
    return p;
}

static bool match_word(const char *p, const char *end, const char *word) {
    size_t n = strlen(word);
    if ((size_t) (end - p) < n || strncmp(p, word, n) != 0) return false;
    if (p + n < end && ident_char(p[n])) return false;
    return true;
}

/** 解析形如 "for (int A = 0; A < N; A++)" 的循环头；成功返回 true */
static bool parse_const_loop(const char *p, const char *end, char *ident, size_t ident_cap,
                             int *count, const char **body_brace) {
    const char *q = skip_ws(p, end);
    if (!match_word(q, end, "for")) return false;
    q = skip_ws(q + 3, end);
    if (q >= end || *q != '(') return false;
    q = skip_ws(q + 1, end);
    if (!match_word(q, end, "int")) return false;
    q = skip_ws(q + 3, end);
    const char *id_start = q;
    while (q < end && ident_char(*q)) q++;
    size_t id_len = (size_t) (q - id_start);
    if (id_len == 0 || id_len >= ident_cap) return false;
    memcpy(ident, id_start, id_len);
    ident[id_len] = '\0';

    q = skip_ws(q, end);
    if (q >= end || *q != '=') return false;
    q = skip_ws(q + 1, end);
    if (q >= end || *q != '0') return false;
    q = skip_ws(q + 1, end);
    if (q >= end || *q != ';') return false;
    q = skip_ws(q + 1, end);
    if (!match_word(q, end, ident)) return false;
    q = skip_ws(q + id_len, end);
    if (q >= end || *q != '<') return false;
    q = skip_ws(q + 1, end);
    int n = 0;
    while (q < end && *q >= '0' && *q <= '9') {
        n = n * 10 + (*q - '0');
        q++;
    }
    if (n <= 0) return false;
    q = skip_ws(q, end);
    if (q >= end || *q != ';') return false;
    q = skip_ws(q + 1, end);
    if (!match_word(q, end, ident)) return false;
    q = skip_ws(q + id_len, end);
    if (q + 1 >= end || q[0] != '+' || q[1] != '+') return false;
    q = skip_ws(q + 2, end);
    if (q >= end || *q != ')') return false;
    q = skip_ws(q + 1, end);
    if (q >= end || *q != '{') return false;
    *count = n;
    *body_brace = q;
    return true;
}

/** 在 [begin,end) 中查找 _frag_output_NN[ ident ] 形式的动态索引 */
static bool body_indexes_frag_output(const char *begin, const char *end, const char *ident) {
    const char *p = begin;
    while ((p = strstr(p, "_frag_output_")) != NULL && p < end) {
        const char *q = p + strlen("_frag_output_");
        while (q < end && *q >= '0' && *q <= '9') q++;
        q = skip_ws(q, end);
        if (q >= end || *q != '[') {
            p = q;
            continue;
        }
        q = skip_ws(q + 1, end);
        size_t id_len = strlen(ident);
        if ((size_t) (end - q) >= id_len && strncmp(q, ident, id_len) == 0) {
            q = skip_ws(q + id_len, end);
            if (q < end && *q == ']') return true;
        }
        p = q;
    }
    return false;
}

typedef struct {
    char *data;
    size_t len;
    size_t cap;
} strbuf_t;

static bool buf_reserve(strbuf_t *b, size_t extra) {
    if (b->len + extra + 1 <= b->cap) return true;
    size_t cap = b->cap == 0 ? 4096 : b->cap;
    while (cap < b->len + extra + 1) cap *= 2;
    char *data = (char *) realloc(b->data, cap);
    if (data == NULL) return false;
    b->data = data;
    b->cap = cap;
    return true;
}

static void buf_append(strbuf_t *b, const char *s, size_t n) {
    if (!buf_reserve(b, n)) return;
    memcpy(b->data + b->len, s, n);
    b->len += n;
    b->data[b->len] = '\0';
}

/** 把 [begin,end) 追加到 b，并把 ident 按整词替换为 repl */
static void buf_append_replaced(strbuf_t *b, const char *begin, const char *end,
                                const char *ident, const char *repl) {
    size_t id_len = strlen(ident);
    const char *p = begin;
    while (p < end) {
        const char *hit = NULL;
        for (const char *q = p; q + id_len <= end; q++) {
            if (q > p && ident_char(*(q - 1))) continue;
            if (strncmp(q, ident, id_len) == 0 && (q + id_len >= end || !ident_char(q[id_len]))) {
                hit = q;
                break;
            }
        }
        if (hit == NULL) {
            buf_append(b, p, (size_t) (end - p));
            break;
        }
        buf_append(b, p, (size_t) (hit - p));
        buf_append(b, repl, strlen(repl));
        p = hit + id_len;
    }
}

/** 返回重写后的字符串（调用方 free），未修改时返回 NULL */
static char *rewrite_frag_output_loops(const char *src, size_t len, size_t *outLen) {
    strbuf_t out = {0};
    bool changed = false;
    const char *end = src + len;
    const char *p = src;
    while (p < end) {
        char ident[64];
        int count = 0;
        const char *brace = NULL;
        if (match_word(p, end, "for") &&
            parse_const_loop(p, end, ident, sizeof(ident), &count, &brace) &&
            count >= 2 && count <= 4) {
            const char *body_end = NULL;
            int depth = 0;
            for (const char *q = brace; q < end; q++) {
                if (*q == '{') depth++;
                else if (*q == '}') {
                    depth--;
                    if (depth == 0) {
                        body_end = q;
                        break;
                    }
                }
            }
            if (body_end != NULL && body_indexes_frag_output(brace + 1, body_end, ident)) {
                for (int i = 0; i < count; i++) {
                    char num[16];
                    snprintf(num, sizeof(num), "%d", i);
                    buf_append(&out, "{\n", 2);
                    buf_append_replaced(&out, brace + 1, body_end, ident, num);
                    buf_append(&out, "\n}\n", 3);
                }
                changed = true;
                p = body_end + 1;
                continue;
            }
        }
        buf_append(&out, p, 1);
        p++;
    }
    if (!changed) {
        free(out.data);
        return NULL;
    }
    *outLen = out.len;
    return out.data;
}

static void proxy_glShaderSource(unsigned int shader, int count, const char *const *string,
                                 const int *length) {
    dump_shader_source(shader, count, string, length);
    if (g_realGlShaderSource == NULL) return;

    /* 拼接源码，针对 RenderPearl 的输出数组索引做修补 */
    size_t total = 0;
    for (int i = 0; i < count; i++) {
        total += (length != NULL && length[i] >= 0) ? (size_t) length[i] : strlen(string[i]);
    }
    char *joined = (char *) malloc(total + 1);
    if (joined == NULL) {
        g_realGlShaderSource(shader, count, string, length);
        return;
    }
    size_t off = 0;
    for (int i = 0; i < count; i++) {
        size_t n = (length != NULL && length[i] >= 0) ? (size_t) length[i] : strlen(string[i]);
        memcpy(joined + off, string[i], n);
        off += n;
    }
    joined[total] = '\0';

    size_t rewrittenLen = 0;
    char *rewritten = strstr(joined, "_frag_output_") != NULL
                              ? rewrite_frag_output_loops(joined, total, &rewrittenLen)
                              : NULL;
    if (rewritten != NULL) {
        const char *s[1] = {rewritten};
        int l[1] = {(int) rewrittenLen};
        LOGI("rewrote fragment output loop for shader %u (%zu -> %zu bytes)",
             shader, total, rewrittenLen);
        g_realGlShaderSource(shader, 1, s, l);
        free(rewritten);
    } else {
        g_realGlShaderSource(shader, count, string, length);
    }
    free(joined);
}

/* ---------- dlsym 代理 ---------- */
static void *g_sdlHandle = NULL;
static jni_on_load_t g_originalSdlJniOnLoad = NULL;

static jint isolated_sdl_jni_on_load(JavaVM *vm, void *reserved) {
    /* 只有启动器 Dalvik VM 的加载需要真正执行 SDL 的 JNI_OnLoad；
     * 游戏 JVM 中的加载被隔离，避免 SDL 的 Java 桥被重新绑定。 */
    if (g_originalSdlJniOnLoad != NULL && vm == g_dalvikVm) {
        return g_originalSdlJniOnLoad(vm, reserved);
    }
    LOGI("isolated SDL JNI_OnLoad for game JVM (%p)", (void *) vm);
    return JNI_VERSION_1_4;
}

static SDL_Window *proxy_SDL_GetWindowFromEvent(const void *event) {
    SDL_Window *window =
            g_realSdlGetWindowFromEvent != NULL ? g_realSdlGetWindowFromEvent(event) : NULL;
    if (window != NULL) {
        g_lastEventWindow = window;
    } else if (g_lastEventWindow != NULL) {
        window = g_lastEventWindow;
    }
    return window;
}

static SDL_Window *proxy_SDL_GetWindowFromID(uint32_t id) {
    SDL_Window *window = g_realSdlGetWindowFromID != NULL ? g_realSdlGetWindowFromID(id) : NULL;
    if (window != NULL) {
        g_lastEventWindow = window;
    } else if (g_lastEventWindow != NULL) {
        window = g_lastEventWindow;
    }
    return window;
}

static SDL_Window *proxy_SDL_CreateWindow(const char *title, int w, int h, uint32_t flags) {
    force_es_profile();
    if (should_reuse_primary_window() && g_primaryWindow != NULL) {
        return reuse_primary_window();
    }
    if (g_realSdlCreateWindow == NULL) return NULL;
    SDL_Window *window = g_realSdlCreateWindow(title, w, h, flags);
    if (should_reuse_primary_window()) remember_primary_window(window);
    return window;
}

static SDL_Window *proxy_SDL_CreateWindowWithProperties(uint32_t props) {
    force_es_profile();
    if (should_reuse_primary_window() && g_primaryWindow != NULL) {
        return reuse_primary_window();
    }
    if (g_realSdlCreateWindowWithProperties == NULL) return NULL;
    SDL_Window *window = g_realSdlCreateWindowWithProperties(props);
    if (should_reuse_primary_window()) remember_primary_window(window);
    return window;
}

static void proxy_SDL_DestroyWindow(SDL_Window *window) {
    if (!release_primary_window(window)) return;
    if (g_realSdlDestroyWindow != NULL) g_realSdlDestroyWindow(window);
}

static bool proxy_SDL_Init(SDL_InitFlags flags) {
    if (!sdl_prepare_init(flags)) return false;
    if (g_realSdlInit == NULL) return false;
    bool ok = g_realSdlInit(flags);
    if (!ok) {
        void *sdl = dlopen("libSDL3.so", RTLD_NOLOAD);
        const char *(*get_error)(void) =
                sdl != NULL ? (const char *(*)(void)) dlsym(sdl, "SDL_GetError") : NULL;
        LOGE("SDL_Init failed: %s", get_error != NULL ? get_error() : "?");
    }
    return ok;
}

static bool proxy_SDL_InitSubSystem(SDL_InitFlags flags) {
    if (!sdl_prepare_init(flags)) return false;
    if (g_realSdlInitSubSystem == NULL) return false;
    bool ok = g_realSdlInitSubSystem(flags);
    if (!ok) {
        void *sdl = dlopen("libSDL3.so", RTLD_NOLOAD);
        const char *(*get_error)(void) =
                sdl != NULL ? (const char *(*)(void)) dlsym(sdl, "SDL_GetError") : NULL;
        LOGE("SDL_InitSubSystem failed: %s", get_error != NULL ? get_error() : "?");
    }
    return ok;
}

static void *proxy_SDL_LoadObject(const char *path) {
    return g_realSdlLoadObject != NULL ? g_realSdlLoadObject(path) : NULL;
}

static void proxy_SDL_UnloadObject(void *handle) {
    if (g_realSdlUnloadObject != NULL) g_realSdlUnloadObject(handle);
}

static void *proxy_for_symbol(const char *symbol, void *real) {
    if (symbol == NULL || real == NULL) return NULL;

    /* 只接管真正位于 SDL3 库内的符号；SDL 自身解析依赖库时不受影响 */
    if (pointer_in_lib(real, "libSDL3.so")) {
        if (strcmp(symbol, "SDL_Init") == 0) {
            if (g_realSdlInit == NULL) g_realSdlInit = (sdlInit_t) real;
            return (void *) proxy_SDL_Init;
        }
        if (strcmp(symbol, "SDL_InitSubSystem") == 0) {
            if (g_realSdlInitSubSystem == NULL) g_realSdlInitSubSystem = (sdlInitSubSystem_t) real;
            return (void *) proxy_SDL_InitSubSystem;
        }
        if (strcmp(symbol, "SDL_CreateWindow") == 0) {
            if (g_realSdlCreateWindow == NULL) g_realSdlCreateWindow = (sdlCreateWindow_t) real;
            return (void *) proxy_SDL_CreateWindow;
        }
        if (strcmp(symbol, "SDL_CreateWindowWithProperties") == 0) {
            if (g_realSdlCreateWindowWithProperties == NULL)
                g_realSdlCreateWindowWithProperties = (sdlCreateWindowWithProperties_t) real;
            return (void *) proxy_SDL_CreateWindowWithProperties;
        }
        if (strcmp(symbol, "SDL_DestroyWindow") == 0) {
            if (g_realSdlDestroyWindow == NULL) g_realSdlDestroyWindow = (sdlDestroyWindow_t) real;
            return (void *) proxy_SDL_DestroyWindow;
        }
        if (strcmp(symbol, "SDL_GetWindowFromEvent") == 0) {
            if (g_realSdlGetWindowFromEvent == NULL)
                g_realSdlGetWindowFromEvent = (sdlGetWindowFromEvent_t) real;
            return (void *) proxy_SDL_GetWindowFromEvent;
        }
        if (strcmp(symbol, "SDL_GetWindowFromID") == 0) {
            if (g_realSdlGetWindowFromID == NULL)
                g_realSdlGetWindowFromID = (sdlGetWindowFromID_t) real;
            return (void *) proxy_SDL_GetWindowFromID;
        }
        if (strcmp(symbol, "SDL_LoadObject") == 0) {
            if (g_realSdlLoadObject == NULL) g_realSdlLoadObject = (sdlLoadObject_t) real;
            return (void *) proxy_SDL_LoadObject;
        }
        if (strcmp(symbol, "SDL_UnloadObject") == 0) {
            if (g_realSdlUnloadObject == NULL) g_realSdlUnloadObject = (sdlUnloadObject_t) real;
            return (void *) proxy_SDL_UnloadObject;
        }
        if (strcmp(symbol, "SDL_LoadFunction") == 0) {
            if (g_realSdlLoadFunction == NULL) g_realSdlLoadFunction = (sdlLoadFunction_t) real;
            return (void *) proxy_SDL_LoadFunction;
        }
        if (strcmp(symbol, "SDL_EGL_GetProcAddress") == 0) {
            if (g_realSdlEGLGetProcAddress == NULL)
                g_realSdlEGLGetProcAddress = (sdlEGLGetProcAddress_t) real;
            return (void *) proxy_SDL_EGLGetProcAddress;
        }
    }

    /* 只转储 LWJGL 从 libmobileglues.so 解析到的 glShaderSource；
     * MobileGlues 内部解析系统 GLES 驱动时不能套代理，否则递归。 */
    if (strcmp(symbol, "glShaderSource") == 0 &&
        pointer_in_lib(real, "libmobileglues.so")) {
        if (g_realGlShaderSource == NULL) g_realGlShaderSource = (glShaderSource_t) real;
        return (void *) proxy_glShaderSource;
    }
    return NULL;
}

static __thread int g_dlsym_depth = 0;

static void *custom_dlsym(void *handle, const char *symbol) {
    void *result = BYTEHOOK_CALL_PREV(custom_dlsym, dlsym_t, handle, symbol);
    BYTEHOOK_POP_STACK();

    /* dlopen/符号解析内部可能再次 dlsym，限制递归深度避免死循环 */
    if (g_dlsym_depth > 4) return result;
    g_dlsym_depth++;

    if (g_sdlHandle == NULL) {
        g_sdlHandle = dlopen("libSDL3.so", RTLD_LOCAL | RTLD_NOW);
    }
    if (g_sdlHandle != NULL && handle == g_sdlHandle && symbol != NULL &&
        strcmp(symbol, "JNI_OnLoad") == 0) {
        if (g_originalSdlJniOnLoad == NULL) {
            g_originalSdlJniOnLoad = (jni_on_load_t) result;
        }
        g_dlsym_depth--;
        return (void *) isolated_sdl_jni_on_load;
    }

    void *proxy = proxy_for_symbol(symbol, result);
    g_dlsym_depth--;
    if (proxy != NULL) return proxy;
    return result;
}

static void install_hooks(void) {
    if (g_hooks_installed) return;
    if (!bytehook_install()) {
        LOGE("bytehook init failed, hooks not installed");
        return;
    }
    void *handle = dlopen("libbytehook.so", RTLD_NOW);
    if (handle == NULL) return;
    bytehook_hook_all_t hook_all_p = (bytehook_hook_all_t) dlsym(handle, "bytehook_hook_all");
    if (hook_all_p == NULL) return;
    bytehook_stub_t stub = hook_all_p(NULL, "dlsym", (void *) custom_dlsym, NULL, NULL);
    g_hooks_installed = true;
    LOGI("dlsym hook installed, stub=%p", stub);
}

JNIEXPORT jint JNICALL JNI_OnLoad(JavaVM *vm, void *reserved) {
    (void) reserved;
    g_dalvikVm = vm;
    mkdir(SHADER_DUMP_DIR, 0700);
    install_hooks();
    return JNI_VERSION_1_6;
}

JNIEXPORT void JNICALL
Java_com_aurorastudio_allaylauncher_SdlBridge_nativeInstall(JNIEnv *env, jclass clazz) {
    (void) env;
    (void) clazz;
    install_hooks();
}

/* ---------- 鼠标抓取状态 ----------
 * MC 26.3 进入世界后调用 SDL_SetWindowRelativeMouseMode(true) 抓取鼠标。
 * 控件层用该状态决定拖动是「转视角」还是「移动光标」。 */
typedef bool (*sdlGetWindowRelativeMouseMode_t)(SDL_Window *);

JNIEXPORT jboolean JNICALL
Java_com_aurorastudio_allaylauncher_SdlBridge_nativeIsMouseCaptured(JNIEnv *env, jclass clazz) {
    (void) env;
    (void) clazz;
    if (g_primaryWindow == NULL) return JNI_FALSE;
    void *sdl = dlopen("libSDL3.so", RTLD_NOLOAD);
    if (sdl == NULL) return JNI_FALSE;
    sdlGetWindowRelativeMouseMode_t query =
            (sdlGetWindowRelativeMouseMode_t) dlsym(sdl, "SDL_GetWindowRelativeMouseMode");
    if (query == NULL) return JNI_FALSE;
    return query(g_primaryWindow) ? JNI_TRUE : JNI_FALSE;
}

/* ---------- 优雅退出 ----------
 * 直接 kill 游戏进程会跳过 MC 的关闭流程，世界数据可能来不及落盘。
 * 这里向 SDL 事件队列推送一条 SDL_EVENT_QUIT(0x100)，MC 的 Window.handleEvent
 * 收到后会调用 requestClose()，走正常的保存世界并退出流程。 */
typedef int (*sdlPushEvent_t)(const void *event);

JNIEXPORT jboolean JNICALL
Java_com_aurorastudio_allaylauncher_SdlBridge_nativeRequestQuit(JNIEnv *env, jclass clazz) {
    (void) env;
    (void) clazz;
    void *sdl = dlopen("libSDL3.so", RTLD_NOLOAD);
    if (sdl == NULL) {
        LOGE("requestQuit: libSDL3.so not loaded");
        return JNI_FALSE;
    }
    sdlPushEvent_t push = (sdlPushEvent_t) dlsym(sdl, "SDL_PushEvent");
    if (push == NULL) {
        LOGE("requestQuit: SDL_PushEvent missing");
        return JNI_FALSE;
    }
    /* sizeof(SDL_Event) 由 SDL 端决定，缓冲区给足即可 */
    unsigned char event[256];
    memset(event, 0, sizeof(event));
    *(uint32_t *) event = 0x100; /* SDL_EVENT_QUIT */
    int rc = push(event);
    LOGI("SDL_PushEvent(SDL_EVENT_QUIT) rc=%d", rc);
    return rc > 0 ? JNI_TRUE : JNI_FALSE;
}
