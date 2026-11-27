package dev.geminixiang.pimobile.linux

import android.content.res.AssetManager

object Native {
    init { System.loadLibrary("pilinux_embed") }

    @JvmStatic external fun open(store: String, assets: AssetManager, assetDir: String, piEnvAsset: String?,
                                 ramBytes: Long, dns: Array<String>, logFd: Int): LongArray

    @JvmStatic external fun spawn(instance: Long, argv: Array<String>, env: Array<String>?, cwd: String?,
                                  stdin: Int, stdout: Int, stderr: Int): Long

    @JvmStatic external fun waitFor(process: Long, timeoutMs: Long): Int

    @JvmStatic external fun kill(process: Long, signal: Int): Int

    @JvmStatic external fun release(process: Long): Int

    @JvmStatic external fun close(instance: Long): Int

    @JvmStatic external fun lastError(): String
}
