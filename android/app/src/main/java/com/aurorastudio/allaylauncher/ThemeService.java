package com.aurorastudio.allaylauncher;

import android.content.Context;
import android.webkit.WebView;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.io.File;
import java.io.FileReader;

public class ThemeService {

    private final Context context;
    private final WebView webView;

    public ThemeService(Context context, WebView webView) {
        this.context = context;
        this.webView = webView;
    }

    /** 列出可用主题 */
    public JsonArray listThemes() {
        JsonArray result = new JsonArray();
        File themesDir = new File(Paths.getThemesDir(context));
        File[] files = themesDir.listFiles((dir, name) -> name.endsWith(".yml") || name.endsWith(".yaml"));
        if (files != null) {
            for (File f : files) {
                try (FileReader reader = new FileReader(f)) {
                    // 简易解析：读取 name 字段
                    String content = readFully(reader);
                    String name = f.getName().replace(".yml", "").replace(".yaml", "");
                    for (String line : content.split("\n")) {
                        String trimmed = line.trim();
                        if (trimmed.startsWith("name:")) {
                            name = trimmed.substring(5).trim().replace("\"", "").replace("'", "");
                            break;
                        }
                    }
                    JsonObject o = new JsonObject();
                    o.addProperty("id", f.getName().replace(".yml", "").replace(".yaml", ""));
                    o.addProperty("name", name);
                    result.add(o);
                } catch (Exception ignored) {}
            }
        }
        return result;
    }

    public boolean applyTitle(String title) {
        // Android WebView 不支持原生标题栏，由前端自行处理
        return true;
    }

    public boolean applyMedia(JsonElement opts) {
        // 媒体（背景图/视频/音乐）由前端自行加载
        return true;
    }

    private String readFully(FileReader reader) throws Exception {
        StringBuilder sb = new StringBuilder();
        char[] buf = new char[8192];
        int n;
        while ((n = reader.read(buf)) != -1) sb.append(buf, 0, n);
        return sb.toString();
    }
}
