package net.kdt.pojavlaunch;

import androidx.annotation.Keep;

/**
 * 与 libpojavexec.so 绑定的日志类。
 * 类名与 JNI 符号必须保持 net.kdt.pojavlaunch.Logger 不变。
 */
@Keep
public class Logger {
    public static native void appendToLog(String text);

    public static native void begin(String logFilePath);

    @Keep
    public interface eventLogListener {
        void onEventLogged(String text);
    }

    public static native void setLogListener(eventLogListener logListener);
}
