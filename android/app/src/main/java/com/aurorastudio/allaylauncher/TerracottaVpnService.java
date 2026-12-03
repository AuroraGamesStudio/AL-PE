package com.aurorastudio.allaylauncher;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.VpnService;
import android.os.Build;
import android.os.ParcelFileDescriptor;
import android.util.Log;

import androidx.core.app.NotificationCompat;

import net.burningtnt.terracotta.TerracottaAndroidAPI;

/**
 * 陶瓦联机的 VPN 服务：EasyTier 需要 TUN 时由 TerracottaAndroidAPI 回调，
 * 这里创建 VpnService.Builder 并建立连接。
 *
 * 前台服务保证游戏在 :game 进程运行时，启动器进程（含陶瓦核心）不被回收。
 */
public class TerracottaVpnService extends VpnService {

    private static final String TAG = "TerracottaVpn";
    private static final String CHANNEL_ID = "terracotta_vpn";
    private static final int NOTIFICATION_ID = 7001;

    private static volatile TerracottaVpnService sInstance;

    public static TerracottaVpnService getInstance() {
        return sInstance;
    }

    private ParcelFileDescriptor vpnInterface;

    @Override
    public void onCreate() {
        super.onCreate();
        sInstance = this;
        try {
            startAsForeground();
        } catch (Throwable t) {
            Log.w(TAG, "startForeground 失败: " + t.getMessage());
        }
        // 服务可能是在 Terracotta 回调之后才创建：主动满足挂起的 VPN 请求
        fulfillPendingRequest();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        sInstance = this;
        try {
            startAsForeground();
        } catch (Throwable ignored) {
        }
        fulfillPendingRequest();
        return START_STICKY;
    }

    /** Terracotta 请求建立 VPN 时调用（在主线程执行） */
    public void fulfillPendingRequest() {
        try {
            TerracottaAndroidAPI.VpnServiceRequest request =
                    TerracottaAndroidAPI.getPendingVpnServiceRequest();
            VpnService.Builder builder = new Builder()
                    .setSession("Allay Terracotta")
                    .setMtu(1500);
            ParcelFileDescriptor fd = request.startVpnService(builder);
            closeVpnInterface();
            vpnInterface = fd;
            Log.i(TAG, "VPN 已建立");
        } catch (IllegalStateException e) {
            // 没有挂起请求：正常情况
        } catch (Throwable t) {
            Log.w(TAG, "建立 VPN 失败: " + t.getMessage());
            try {
                TerracottaAndroidAPI.getPendingVpnServiceRequest().reject();
            } catch (Throwable ignored) {
            }
        }
    }

    private void startAsForeground() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null && nm.getNotificationChannel(CHANNEL_ID) == null) {
                NotificationChannel channel = new NotificationChannel(
                        CHANNEL_ID, "陶瓦联机", NotificationManager.IMPORTANCE_LOW);
                channel.setDescription("保持陶瓦联机服务运行");
                nm.createNotificationChannel(channel);
            }
        }

        Intent open = new Intent(this, MainActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        PendingIntent contentIntent = PendingIntent.getActivity(this, 0, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Notification notification = new NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle("陶瓦联机")
                .setContentText("联机服务运行中")
                .setContentIntent(contentIntent)
                .setOngoing(true)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .build();

        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(NOTIFICATION_ID, notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }
    }

    private void closeVpnInterface() {
        if (vpnInterface != null) {
            try {
                vpnInterface.close();
            } catch (Throwable ignored) {
            }
            vpnInterface = null;
        }
    }

    @Override
    public void onRevoke() {
        closeVpnInterface();
        super.onRevoke();
    }

    @Override
    public void onDestroy() {
        closeVpnInterface();
        sInstance = null;
        super.onDestroy();
    }
}
