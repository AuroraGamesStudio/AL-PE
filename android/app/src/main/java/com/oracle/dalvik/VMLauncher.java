package com.oracle.dalvik;

/**
 * 真正的 PojavLauncher JVM 入口。
 * 由 libpojavexec.so 实现（Java_com_oracle_dalvik_VMLauncher_launchJVM）。
 * 注意：这是进程内启动 JVM，不 fork 任何 bin/java 进程。
 */
public class VMLauncher {

    /**
     * 在当前进程内加载 libjvm.so 并启动 JVM。
     *
     * @param args java 命令行参数（不含可执行文件名之外的东西，第 0 项为程序名）
     * @return JLI_Launch 的返回码
     */
    public static native int launchJVM(String[] args);
}
