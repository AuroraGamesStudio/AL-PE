package com.aurorastudio.allaylauncher;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Base64;
import android.util.Log;

import com.google.gson.Gson;
import com.google.gson.JsonObject;

import java.security.SecureRandom;
import java.util.Arrays;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * 账号管理：保存/读取 Minecraft 账号信息。
 * refresh_token 使用 AES-GCM 加密后存入 SharedPreferences。
 */
public class AccountManager {

    private static final String TAG = "AllayLauncher";
    private static final String PREFS_NAME = "allay_accounts";
    private static final String KEY_ACCOUNT = "account_enc";
    private static final String KEY_PKCE_VERIFIER = "pkce_verifier";

    // AES-GCM 密钥（32 字节），使用设备绑定随机值作为固定密钥
    // 注：生产环境应使用 Keystore API 管理密钥
    private byte[] keyBytes;

    private final SharedPreferences prefs;
    private final android.content.Context appContext;
    private final Gson gson = new Gson();

    public AccountManager(Context context) {
        this.prefs = context.getApplicationContext()
                .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        this.appContext = context.getApplicationContext();
        this.keyBytes = deriveKey(appContext);
    }

    // ==================== 账号存取 ====================

    /** 保存账号（加密 refresh_token） */
    public void saveAccount(AuthService.MinecraftAccount account) {
        try {
            JsonObject raw = new JsonObject();
            raw.addProperty("name", account.name != null ? account.name : "");
            raw.addProperty("uuid", account.uuid != null ? account.uuid : "");
            raw.addProperty("accessToken", account.accessToken != null ? account.accessToken : "");
            raw.addProperty("msaRefreshToken", account.msaRefreshToken != null ? account.msaRefreshToken : "");
            raw.addProperty("clientId", account.clientId != null ? account.clientId : "");
            raw.addProperty("isMicrosoft", account.isMicrosoft);

            String encrypted = encrypt(gson.toJson(raw));
            prefs.edit().putString(KEY_ACCOUNT, encrypted).apply();
            Log.i(TAG, "账号已保存: " + account.name);
        } catch (Exception e) {
            Log.e(TAG, "保存账号失败", e);
        }
    }

    /** 读取账号（解密 refresh_token） */
    public AuthService.MinecraftAccount getAccount() {
        String encrypted = prefs.getString(KEY_ACCOUNT, null);
        if (encrypted == null) return null;
        try {
            String json = decrypt(encrypted);
            JsonObject obj = gson.fromJson(json, JsonObject.class);
            AuthService.MinecraftAccount acc = new AuthService.MinecraftAccount();
            acc.name = obj.has("name") ? obj.get("name").getAsString() : null;
            acc.uuid = obj.has("uuid") ? obj.get("uuid").getAsString() : null;
            acc.accessToken = obj.has("accessToken") ? obj.get("accessToken").getAsString() : null;
            acc.msaRefreshToken = obj.has("msaRefreshToken") ? obj.get("msaRefreshToken").getAsString() : null;
            acc.clientId = obj.has("clientId") ? obj.get("clientId").getAsString() : null;
            acc.isMicrosoft = obj.has("isMicrosoft") ? obj.get("isMicrosoft").getAsBoolean() : false;
            return acc;
        } catch (Exception e) {
            Log.e(TAG, "读取账号失败", e);
            return null;
        }
    }

    /** 清除账号 */
    public void clearAccount() {
        prefs.edit().remove(KEY_ACCOUNT).apply();
        prefs.edit().remove(KEY_PKCE_VERIFIER).apply();
    }

    /** 是否有已登录账号 */
    public boolean hasAccount() {
        return prefs.getString(KEY_ACCOUNT, null) != null;
    }

    // ==================== PKCE Verifier ====================

    public void setPkceVerifier(String verifier) {
        prefs.edit().putString(KEY_PKCE_VERIFIER, verifier).apply();
    }

    public String getPkceVerifier() {
        return prefs.getString(KEY_PKCE_VERIFIER, null);
    }

    public void clearPkceVerifier() {
        prefs.edit().remove(KEY_PKCE_VERIFIER).apply();
    }

    // ==================== AES-GCM 加密 ====================

    private String encrypt(String plaintext) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        byte[] iv = new byte[12];
        new SecureRandom().nextBytes(iv);
        cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(keyBytes, "AES"),
                new GCMParameterSpec(128, iv));
        byte[] ciphertext = cipher.doFinal(plaintext.getBytes("UTF-8"));
        // 格式：IV(12) + ciphertext
        byte[] combined = new byte[iv.length + ciphertext.length];
        System.arraycopy(iv, 0, combined, 0, iv.length);
        System.arraycopy(ciphertext, 0, combined, iv.length, ciphertext.length);
        return Base64.encodeToString(combined, Base64.URL_SAFE | Base64.NO_WRAP);
    }

    private String decrypt(String encoded) throws Exception {
        byte[] combined = Base64.decode(encoded, Base64.URL_SAFE | Base64.NO_WRAP);
        byte[] iv = Arrays.copyOfRange(combined, 0, 12);
        byte[] ciphertext = Arrays.copyOfRange(combined, 12, combined.length);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(keyBytes, "AES"),
                new GCMParameterSpec(128, iv));
        byte[] plaintext = cipher.doFinal(ciphertext);
        return new String(plaintext, "UTF-8");
    }

    /**
     * 从固定种子派生 AES 密钥（32字节）。
     * 注意：此方式仅适用于离线/测试环境；生产环境应使用 Android Keystore。
     */
    private static byte[] deriveKey(android.content.Context ctx) {
        try {
            java.security.MessageDigest md = java.security.MessageDigest.getInstance("SHA-256");
            // 混合设备标识增加随机性
            String seed = "AllayLauncher"
                    + android.os.Build.BRAND
                    + android.os.Build.MODEL
                    + android.provider.Settings.Secure.getString(
                            ctx.getContentResolver(),
                            android.provider.Settings.Secure.ANDROID_ID);
            byte[] key = md.digest(seed.getBytes("UTF-8"));
            return Arrays.copyOf(key, 32);
        } catch (Exception e) {
            // 回退到固定密钥（仅用于调试）
            return new byte[]{
                    0x41, 0x6C, 0x6C, 0x61, 0x79, 0x4C, 0x61, 0x75,
                    0x6E, 0x63, 0x68, 0x65, 0x72, 0x21, 0x41, 0x6C,
                    0x6C, 0x61, 0x79, 0x4C, 0x61, 0x75, 0x6E, 0x63,
                    0x68, 0x65, 0x72, 0x21, 0x41, 0x6C, 0x6C, 0x61
            };
        }
    }
}
