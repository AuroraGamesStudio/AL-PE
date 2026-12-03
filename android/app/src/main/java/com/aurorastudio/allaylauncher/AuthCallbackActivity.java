package com.aurorastudio.allaylauncher;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.util.Log;
import androidx.appcompat.app.AppCompatActivity;

/**
 * 处理 Microsoft OAuth 回调的 Activity。
 * 由 AndroidManifest 中注册的 allaylauncher://auth/callback scheme 触发。
 */
public class AuthCallbackActivity extends AppCompatActivity {

    private static final String TAG = "AllayLauncher";
    private static final String CALLBACK_SCHEME = "allaylauncher";
    private static final String CALLBACK_HOST = "auth";
    private static final String CALLBACK_PATH = "/callback";

    // 由 AuthService 设置的 pending callback
    private static volatile CallbackPending mPendingCallback;

    public interface CallbackPending {
        void onResult(String code);
        void onError(String error);
    }

    /** 由 AuthService 注入待处理的回调 */
    public static void setPendingCallback(CallbackPending callback) {
        mPendingCallback = callback;
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        handleCallback(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        handleCallback(intent);
    }

    private void handleCallback(Intent intent) {
        Uri uri = intent != null ? intent.getData() : null;
        if (uri == null || !CALLBACK_SCHEME.equals(uri.getScheme())) {
            Log.w(TAG, "收到非预期的回调 URL: " + intent);
            finish();
            return;
        }

        String host = uri.getHost();
        String path = uri.getPath();
        String code = uri.getQueryParameter("code");
        String error = uri.getQueryParameter("error");

        Log.i(TAG, "OAuth 回调 host=" + host + " path=" + path
                + (code != null ? " code=..." : "")
                + (error != null ? " error=" + error : ""));

        if (mPendingCallback != null) {
            if (error != null) {
                mPendingCallback.onError(error);
            } else if (code != null) {
                mPendingCallback.onResult(code);
            } else {
                mPendingCallback.onError("缺少 code 参数");
            }
            mPendingCallback = null;
        }

        finish();
    }
}
