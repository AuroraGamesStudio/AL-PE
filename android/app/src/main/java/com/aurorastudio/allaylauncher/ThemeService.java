package com.aurorastudio.allaylauncher;

import android.content.Context;
import android.webkit.WebView;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.Arrays;
import java.util.Comparator;

/**
 * 主题服务（Android）。
 *
 * 主题目录与电脑端一致（{游戏根}/Allay-Launcher/themes），
 * 首次使用时把 APK 内置的主题（assets/themes）补齐到目录中，
 * 之后把 yml 原文返回给前端，由前端用与电脑端相同的解析器解析并应用，
 * 保证电脑端主题在手机端颜色 / 装饰 / CSS 覆盖完全生效。
 */
public class ThemeService {

    private final Context context;
    private final WebView webView;

    /** APK 内置主题所在目录（assets/themes） */
    private static final String ASSET_THEMES = "themes";

    public ThemeService(Context context, WebView webView) {
        this.context = context;
        this.webView = webView;
    }

    /** 列出可用主题（含 yml 原文，供前端完整解析） */
    public JsonArray listThemes() {
        ensureBuiltinThemes();
        JsonArray result = new JsonArray();
        File themesDir = new File(Paths.getThemesDir(context));
        File[] files = themesDir.listFiles((dir, name) -> name.endsWith(".yml") || name.endsWith(".yaml"));
        if (files == null) return result;
        Arrays.sort(files, new Comparator<File>() {
            @Override
            public int compare(File a, File b) {
                return a.getName().compareToIgnoreCase(b.getName());
            }
        });

        for (File f : files) {
            try {
                String content = readFully(f);
                String id = f.getName().replaceAll("\\.ya?ml$", "");
                String name = id;
                for (String line : content.split("\n")) {
                    String trimmed = line.trim();
                    if (trimmed.startsWith("name:")) {
                        name = trimmed.substring(5).trim().replace("\"", "").replace("'", "");
                        break;
                    }
                }
                JsonObject o = new JsonObject();
                o.addProperty("id", id);
                o.addProperty("name", name);
                o.addProperty("yaml", content);
                result.add(o);
            } catch (Exception ignored) {
            }
        }
        return result;
    }

    /** 把 APK 内置主题补齐到主题目录：内容与内置版本不同（含缺失）时覆盖，与电脑端一致 */
    private void ensureBuiltinThemes() {
        try {
            File dir = new File(Paths.getThemesDir(context));
            String[] names = context.getAssets().list(ASSET_THEMES);
            if (names == null) return;
            for (String name : names) {
                if (!name.endsWith(".yml") && !name.endsWith(".yaml")) continue;
                File out = new File(dir, name);
                String assetText = readAsset(ASSET_THEMES + "/" + name);
                if (assetText == null) continue;
                if (out.exists()) {
                    String existing = readFully(out);
                    if (assetText.equals(existing)) continue;
                }
                try (FileOutputStream os = new FileOutputStream(out)) {
                    os.write(assetText.getBytes("UTF-8"));
                }
            }
        } catch (Throwable ignored) {
        }
    }

    /** 读取 assets 文本；失败返回 null */
    private String readAsset(String path) {
        try (InputStream in = context.getAssets().open(path)) {
            java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
            return out.toString("UTF-8");
        } catch (Throwable t) {
            return null;
        }
    }

    public boolean applyTitle(String title) {
        // Android WebView 不支持原生标题栏，由前端自行处理
        return true;
    }

    public boolean applyMedia(JsonElement opts) {
        // 媒体（背景图/视频/音乐）由前端自行加载
        return true;
    }

    private String readFully(File f) throws Exception {
        StringBuilder sb = new StringBuilder();
        try (FileInputStream in = new FileInputStream(f)) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) != -1) {
                sb.append(new String(buf, 0, n, "UTF-8"));
            }
        }
        return sb.toString();
    }
}
