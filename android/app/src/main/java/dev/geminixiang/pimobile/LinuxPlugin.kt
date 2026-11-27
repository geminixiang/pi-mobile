package dev.geminixiang.pimobile

import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

@CapacitorPlugin(name = "Linux")
class LinuxPlugin : Plugin() {
    @PluginMethod
    fun open(call: PluginCall) = call.reject(NOT_BUILT)

    @PluginMethod
    fun write(call: PluginCall) = call.reject(NOT_BUILT)

    @PluginMethod
    fun close(call: PluginCall) = call.reject(NOT_BUILT)

    private companion object {
        const val NOT_BUILT = "pi-linux is not built into this app yet"
    }
}
