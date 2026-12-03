package net.kdt.pojavlaunch;

import androidx.annotation.Keep;

import dalvik.annotation.optimization.CriticalNative;

/** 用于检测设备是否支持 CriticalNative 调用约定。 */
@Keep
public class CriticalNativeTest {
    @CriticalNative
    public static native void testCriticalNative(int arg0, int arg1);

    public static void invokeTest() {
        testCriticalNative(0, 0);
    }
}
