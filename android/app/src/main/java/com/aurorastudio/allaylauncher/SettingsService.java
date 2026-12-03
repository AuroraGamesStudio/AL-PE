package com.aurorastudio.allaylauncher;

import android.content.Context;

import com.google.gson.Gson;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.io.FileReader;
import java.io.FileWriter;

public class SettingsService {

    private final Context context;
    private final Gson gson = new Gson();

    public SettingsService(Context context) {
        this.context = context;
    }

    public JsonObject load() {
        try (FileReader reader = new FileReader(Paths.getSettingsFile(context))) {
            return JsonParser.parseReader(reader).getAsJsonObject();
        } catch (Exception e) {
            return defaultSettings();
        }
    }

    public boolean save(JsonElement settings) {
        try (FileWriter writer = new FileWriter(Paths.getSettingsFile(context))) {
            gson.toJson(settings, writer);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private JsonObject defaultSettings() {
        JsonObject o = new JsonObject();
        o.addProperty("theme", "default");
        o.addProperty("accentColor", "#0078D4");
        o.addProperty("language", "zh-CN");
        o.addProperty("mirror", true);
        o.addProperty("maxMemory", 2048);
        o.addProperty("javaPath", "");
        o.addProperty("keepLauncherOpen", false);
        o.addProperty("showGameLog", false);
        o.add("accounts", new com.google.gson.JsonArray());
        return o;
    }
}
