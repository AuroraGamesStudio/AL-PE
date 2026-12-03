package com.aurorastudio.allaylauncher;

import android.util.Log;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import com.google.gson.JsonPrimitive;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.zip.GZIPInputStream;
import java.util.zip.GZIPOutputStream;

/**
 * 服务器列表服务（servers.dat，Minecraft NBT + GZIP 格式）。
 *
 * 结构：TAG_Compound("") { TAG_List("servers"): [ TAG_Compound { name:String, ip:String, ... } ] }
 */
public class ServerListService {

    private static final String TAG = "ServerListService";

    public static File serverListFile(File minecraftRoot) {
        return new File(minecraftRoot, "servers.dat");
    }

    // ─────────── NBT 读写 ───────────

    private static final byte TAG_END = 0;
    private static final byte TAG_BYTE = 1;
    private static final byte TAG_SHORT = 2;
    private static final byte TAG_INT = 3;
    private static final byte TAG_LONG = 4;
    private static final byte TAG_FLOAT = 5;
    private static final byte TAG_DOUBLE = 6;
    private static final byte TAG_BYTE_ARRAY = 7;
    private static final byte TAG_STRING = 8;
    private static final byte TAG_LIST = 9;
    private static final byte TAG_COMPOUND = 10;
    private static final byte TAG_INT_ARRAY = 11;

    private static byte readTag(java.io.DataInputStream dis) throws Exception {
        return dis.readByte();
    }

    private static short readShort(java.io.DataInputStream dis) throws Exception {
        return dis.readShort();
    }

    private static int readInt(java.io.DataInputStream dis) throws Exception {
        return dis.readInt();
    }

    private static long readLong(java.io.DataInputStream dis) throws Exception {
        return dis.readLong();
    }

    private static float readFloat(java.io.DataInputStream dis) throws Exception {
        return dis.readFloat();
    }

    private static double readDouble(java.io.DataInputStream dis) throws Exception {
        return dis.readDouble();
    }

    private static String readString(java.io.DataInputStream dis) throws Exception {
        short len = dis.readShort();
        byte[] bytes = new byte[len];
        dis.readFully(bytes);
        return new String(bytes, StandardCharsets.UTF_8);
    }

    private static Object readPayload(java.io.DataInputStream dis, byte type) throws Exception {
        switch (type) {
            case TAG_BYTE: return dis.readByte();
            case TAG_SHORT: return dis.readShort();
            case TAG_INT: return dis.readInt();
            case TAG_LONG: return dis.readLong();
            case TAG_FLOAT: return dis.readFloat();
            case TAG_DOUBLE: return dis.readDouble();
            case TAG_BYTE_ARRAY: {
                int len = dis.readInt();
                byte[] b = new byte[len];
                dis.readFully(b);
                return b;
            }
            case TAG_STRING: return readString(dis);
            case TAG_LIST: {
                byte itemType = dis.readByte();
                int len = dis.readInt();
                List<Object> list = new ArrayList<>(len);
                for (int i = 0; i < len; i++) list.add(readPayload(dis, itemType));
                return list;
            }
            case TAG_COMPOUND: {
                JsonObject obj = new JsonObject();
                while (true) {
                    byte t = dis.readByte();
                    if (t == TAG_END) break;
                    String name = readString(dis);
                    obj.add(name, convertToGson(readPayload(dis, t)));
                }
                return obj;
            }
            case TAG_INT_ARRAY: {
                int len = dis.readInt();
                JsonArray arr = new JsonArray();
                for (int i = 0; i < len; i++) arr.add(dis.readInt());
                return arr;
            }
            default: throw new Exception("Unknown NBT tag type: " + type);
        }
    }

    private static JsonElement convertToGson(Object obj) {
        if (obj instanceof Byte) return new JsonPrimitive(((Byte) obj).byteValue());
        if (obj instanceof Short) return new JsonPrimitive(((Short) obj).shortValue());
        if (obj instanceof Integer) return new JsonPrimitive((Integer) obj);
        if (obj instanceof Long) return new JsonPrimitive(((Long) obj).longValue());
        if (obj instanceof Float) return new JsonPrimitive(((Float) obj).floatValue());
        if (obj instanceof Double) return new JsonPrimitive(((Double) obj).doubleValue());
        if (obj instanceof String) return new JsonPrimitive((String) obj);
        if (obj instanceof byte[]) {
            // 二进制数据转为 base64
            String b64 = android.util.Base64.encodeToString((byte[]) obj, android.util.Base64.NO_WRAP);
            return new JsonPrimitive(b64);
        }
        if (obj instanceof List) {
            JsonArray arr = new JsonArray();
            for (Object item : (List<?>) obj) arr.add(convertToGson(item));
            return arr;
        }
        if (obj instanceof JsonObject) return (JsonObject) obj;
        return new JsonNull();
    }

    private static byte[] readNbt(File file) throws Exception {
        try (FileInputStream fis = new FileInputStream(file);
             GZIPInputStream gzis = new GZIPInputStream(fis)) {
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = gzis.read(buf)) != -1) baos.write(buf, 0, n);
            return baos.toByteArray();
        }
    }

    private static JsonObject parseNbt(byte[] data) throws Exception {
        java.io.ByteArrayInputStream bais = new java.io.ByteArrayInputStream(data);
        java.io.DataInputStream dis = new java.io.DataInputStream(bais);
        byte rootType = dis.readByte();
        if (rootType != TAG_COMPOUND) throw new Exception("Invalid NBT root tag");
        String rootName = readString(dis);
        Object root = readPayload(dis, TAG_COMPOUND);
        if (!(root instanceof JsonObject)) throw new Exception("NBT root must be compound");
        return (JsonObject) root;
    }

    // ─────────── 写入 ───────────

    private static byte[] writeNbt(JsonObject root) throws Exception {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        java.io.DataOutputStream dos = new java.io.DataOutputStream(baos);
        dos.writeByte(TAG_COMPOUND);
        dos.writeShort(0); // empty root name
        writePayload(dos, TAG_COMPOUND, root);
        return baos.toByteArray();
    }

    private static void writePayload(java.io.DataOutputStream dos, byte type, Object value) throws Exception {
        switch (type) {
            case TAG_BYTE: dos.writeByte(((Number) value).byteValue()); break;
            case TAG_SHORT: dos.writeShort(((Number) value).shortValue()); break;
            case TAG_INT: dos.writeInt(((Number) value).intValue()); break;
            case TAG_LONG: dos.writeLong(((Number) value).longValue()); break;
            case TAG_FLOAT: dos.writeFloat(((Number) value).floatValue()); break;
            case TAG_DOUBLE: dos.writeDouble(((Number) value).doubleValue()); break;
            case TAG_STRING: {
                byte[] s = String.valueOf(value).getBytes(StandardCharsets.UTF_8);
                dos.writeShort(s.length);
                dos.write(s);
                break;
            }
            case TAG_LIST: {
                JsonArray arr = (JsonArray) value;
                byte itemType = arr.size() > 0 ? TAG_COMPOUND : TAG_END;
                dos.writeByte(itemType);
                dos.writeInt(arr.size());
                for (JsonElement el : arr) {
                    if (el.isJsonObject()) writePayload(dos, TAG_COMPOUND, el.getAsJsonObject());
                    else if (el.isJsonPrimitive()) writePrimitive(dos, el.getAsJsonPrimitive());
                }
                break;
            }
            case TAG_COMPOUND: {
                JsonObject obj = (JsonObject) value;
                for (String key : obj.keySet()) {
                    JsonElement el = obj.get(key);
                    dos.writeByte(typeOf(el));
                    byte[] nameBytes = key.getBytes(StandardCharsets.UTF_8);
                    dos.writeShort(nameBytes.length);
                    dos.write(nameBytes);
                    writePayload(dos, typeOf(el), el);
                }
                dos.writeByte(TAG_END);
                break;
            }
            default: throw new Exception("Cannot write type " + type);
        }
    }

    private static void writePrimitive(java.io.DataOutputStream dos, com.google.gson.JsonPrimitive prim) throws Exception {
        if (prim.isString()) {
            byte[] b = prim.getAsString().getBytes(StandardCharsets.UTF_8);
            dos.writeShort(b.length);
            dos.write(b);
        } else if (prim.isBoolean()) {
            dos.writeByte(prim.getAsBoolean() ? 1 : 0);
        } else if (prim.isNumber()) {
            double d = prim.getAsDouble();
            if (d == Math.floor(d) && !Double.isInfinite(d) && Math.abs(d) < Integer.MAX_VALUE) {
                dos.writeInt((int) d);
            } else {
                dos.writeDouble(d);
            }
        }
    }

    private static byte typeOf(JsonElement el) {
        if (!el.isJsonPrimitive()) return TAG_COMPOUND;
        com.google.gson.JsonPrimitive p = el.getAsJsonPrimitive();
        if (p.isString()) return TAG_STRING;
        if (p.isBoolean()) return TAG_BYTE;
        double d = p.getAsDouble();
        if (d == Math.floor(d) && !Double.isInfinite(d) && Math.abs(d) < Integer.MAX_VALUE) return TAG_INT;
        return TAG_DOUBLE;
    }

    private static byte[] compressNbt(byte[] nbt) throws Exception {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        try (GZIPOutputStream gzip = new GZIPOutputStream(baos)) {
            gzip.write(nbt);
        }
        return baos.toByteArray();
    }

    // ─────────── 公开接口 ───────────

    /** 读取服务器列表 */
    public static JsonObject list(File minecraftRoot) {
        File file = serverListFile(minecraftRoot);
        try {
            byte[] raw = readNbt(file);
            JsonObject nbt = parseNbt(raw);
            JsonArray servers = nbt.has("servers") ? nbt.getAsJsonArray("servers") : new JsonArray();
            JsonObject result = new JsonObject();
            result.add("servers", servers);
            return result;
        } catch (Exception e) {
            Log.w(TAG, "读取服务器列表失败: " + e.getMessage());
            JsonObject empty = new JsonObject();
            empty.add("servers", new JsonArray());
            return empty;
        }
    }

    /** 保存服务器列表 */
    public static JsonObject save(File minecraftRoot, JsonArray servers) {
        try {
            JsonObject root = new JsonObject();
            root.add("servers", servers);
            byte[] nbt = writeNbt(root);
            byte[] compressed = compressNbt(nbt);
            File file = serverListFile(minecraftRoot);
            file.getParentFile().mkdirs();
            try (FileOutputStream fos = new FileOutputStream(file)) {
                fos.write(compressed);
            }
            JsonObject result = new JsonObject();
            result.addProperty("success", true);
            result.addProperty("count", servers.size());
            return result;
        } catch (Exception e) {
            Log.e(TAG, "保存服务器列表失败", e);
            JsonObject err = new JsonObject();
            err.addProperty("success", false);
            err.addProperty("error", e.getMessage());
            return err;
        }
    }

    /** 添加服务器 */
    public static JsonObject add(File minecraftRoot, String name, String ip, String icon, boolean acceptTextures) {
        JsonObject lst = list(minecraftRoot);
        JsonArray servers = lst.getAsJsonArray("servers");
        if (servers == null) servers = new JsonArray();

        JsonObject entry = new JsonObject();
        entry.addProperty("name", name);
        entry.addProperty("ip", ip);
        entry.addProperty("acceptTextures", acceptTextures ? (byte) 1 : (byte) 0);
        if (icon != null && !icon.isEmpty()) entry.addProperty("icon", icon);
        servers.add(entry);

        return save(minecraftRoot, servers);
    }

    /** 更新服务器 */
    public static JsonObject update(File minecraftRoot, int index, JsonObject patch) {
        JsonObject lst = list(minecraftRoot);
        JsonArray servers = lst.getAsJsonArray("servers");
        if (servers == null || index < 0 || index >= servers.size()) {
            JsonObject err = new JsonObject();
            err.addProperty("success", false);
            err.addProperty("error", "服务器不存在");
            return err;
        }
        JsonObject entry = servers.get(index).getAsJsonObject();
        for (String key : patch.keySet()) {
            if (patch.get(key).isJsonPrimitive()) {
                com.google.gson.JsonPrimitive prim = patch.get(key).getAsJsonPrimitive();
                if (prim.isString()) entry.addProperty(key, prim.getAsString());
                else if (prim.isBoolean()) entry.addProperty(key, prim.getAsBoolean());
                else if (prim.isNumber()) entry.addProperty(key, prim.getAsDouble());
            }
        }
        servers.set(index, entry);
        return save(minecraftRoot, servers);
    }

    /** 删除服务器 */
    public static JsonObject remove(File minecraftRoot, int index) {
        JsonObject lst = list(minecraftRoot);
        JsonArray servers = lst.getAsJsonArray("servers");
        if (servers == null || index < 0 || index >= servers.size()) {
            JsonObject err = new JsonObject();
            err.addProperty("success", false);
            err.addProperty("error", "服务器不存在");
            return err;
        }
        servers.remove(index);
        return save(minecraftRoot, servers);
    }

    /** 清空服务器列表 */
    public static JsonObject clear(File minecraftRoot) {
        return save(minecraftRoot, new JsonArray());
    }

    /**
     * 生成快速加入参数：--server <host> --port <port>
     */
    public static String[] quickJoinArgs(String ip) {
        String host, port = null;
        int colon = ip.lastIndexOf(':');
        if (colon >= 0) {
            host = ip.substring(0, colon);
            port = ip.substring(colon + 1);
        } else {
            host = ip;
        }
        List<String> args = new ArrayList<>();
        args.add("--server");
        args.add(host);
        if (port != null && !port.isEmpty()) {
            args.add("--port");
            args.add(port);
        }
        return args.toArray(new String[0]);
    }
}
