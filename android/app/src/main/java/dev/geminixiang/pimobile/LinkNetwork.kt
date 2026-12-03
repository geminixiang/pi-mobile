package dev.geminixiang.pimobile

import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.Handler
import android.os.Looper
import com.getcapacitor.JSObject

private val transportsForLink = listOf(
    NetworkCapabilities.TRANSPORT_WIFI,
    NetworkCapabilities.TRANSPORT_CELLULAR,
    NetworkCapabilities.TRANSPORT_ETHERNET,
    NetworkCapabilities.TRANSPORT_BLUETOOTH,
    NetworkCapabilities.TRANSPORT_USB,
    NetworkCapabilities.TRANSPORT_WIFI_AWARE,
    NetworkCapabilities.TRANSPORT_LOWPAN,
    NetworkCapabilities.TRANSPORT_THREAD,
    NetworkCapabilities.TRANSPORT_SATELLITE,
)

private fun NetworkCapabilities.transports() = transportsForLink.filter(::hasTransport)

@Suppress("DEPRECATION")
internal fun ConnectivityManager.validatedNetworks(): List<NetworkCapabilities> =
    allNetworks.mapNotNull(::getNetworkCapabilities).filter {
        !it.hasTransport(NetworkCapabilities.TRANSPORT_VPN) &&
            it.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
            it.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
    }

internal class LinkNetwork(private val connectivity: ConnectivityManager, private val emit: (JSObject) -> Unit) {
    private data class Path(val network: Network?, val transports: Set<Int>, val underlays: Set<Int>, val online: Boolean)

    private val main = Handler(Looper.getMainLooper())
    private val refresh = Runnable { publish() }
    private val default = callback()
    private val underlay = callback()
    private var enabled = false
    private var last: Path? = null

    fun start() {
        if (enabled) return
        connectivity.registerDefaultNetworkCallback(default, main)
        try {
            // why: a VPN can remain the app's default network while the physical network validates or changes beneath it.
            val physical = NetworkRequest.Builder()
                .addCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
                .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                .build()
            connectivity.registerNetworkCallback(physical, underlay, main)
        } catch (failure: RuntimeException) {
            connectivity.unregisterNetworkCallback(default)
            throw failure
        }
        enabled = true
        publish()
    }

    fun stop() {
        if (!enabled) return
        enabled = false
        connectivity.unregisterNetworkCallback(default)
        connectivity.unregisterNetworkCallback(underlay)
        main.removeCallbacks(refresh)
        last = null
    }

    private fun callback() = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) = changed()
        override fun onLost(network: Network) = changed()
        override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) = changed()
    }

    private fun changed() {
        if (!enabled) return
        main.removeCallbacks(refresh)
        main.post(refresh)
    }

    private fun publish() {
        if (!enabled) return
        val physical = connectivity.validatedNetworks()
        val active = connectivity.activeNetwork
        val underlays = physical.flatMap { it.transports() }.toSet()
        val transports = active?.let(connectivity::getNetworkCapabilities)?.transports().orEmpty()
            .intersect(underlays).ifEmpty { underlays }
        val path = Path(active, transports, underlays, physical.isNotEmpty())
        if (last == path) return
        last = path
        val transport = when {
            transports.isEmpty() -> "none"
            transports.size > 1 -> "multiple"
            NetworkCapabilities.TRANSPORT_WIFI in transports -> "wifi"
            NetworkCapabilities.TRANSPORT_CELLULAR in transports -> "cellular"
            NetworkCapabilities.TRANSPORT_ETHERNET in transports -> "ethernet"
            else -> "other"
        }
        emit(JSObject().put("online", path.online).put("transport", transport))
    }
}
