package dev.geminixiang.pimobile.linux

import java.io.ByteArrayOutputStream
import java.io.Closeable
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.security.Principal
import java.security.PrivateKey
import java.security.cert.X509Certificate
import java.util.Base64
import java.util.Collections
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLEngine
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory
import javax.net.ssl.X509ExtendedKeyManager
import kotlin.concurrent.thread

sealed interface ProxyRequest {
    data class Tunnel(val host: String, val port: Int) : ProxyRequest

    data class Plain(val host: String, val port: Int, val head: List<String>) : ProxyRequest

    data class Refused(val reason: String) : ProxyRequest
}

object EgressRules {
    private const val MAX_HEAD = 64 * 1024
    private val HOP_HEADERS = setOf("authorization", "proxy-authorization", "proxy-connection", "connection", "keep-alive")

    fun signing(spec: String): Map<String, String> =
        spec.split(',').filter { it.isNotBlank() }.associate { it.substringBefore('=') to it.substringAfter('=') }.filterValues { it != "none" }

    fun proxyCredential(secret: String): String = "Basic " + Base64.getEncoder().encodeToString("pi:$secret".toByteArray())

    fun readHead(input: InputStream): List<String>? {
        val bytes = ByteArrayOutputStream()
        var tail = 0
        while (bytes.size() < MAX_HEAD) {
            val next = input.read()
            if (next < 0) return null
            bytes.write(next)
            tail = (tail shl 8 or next) and 0xFFFFFFFF.toInt()
            if (tail == 0x0D0A0D0A) return bytes.toString(Charsets.ISO_8859_1.name()).split("\r\n").dropLast(2)
        }
        return null
    }

    fun header(head: List<String>, name: String): String? =
        head.drop(1).firstOrNull { it.substringBefore(':').trim().equals(name, ignoreCase = true) }?.substringAfter(':')?.trim()

    fun request(head: List<String>): ProxyRequest? {
        val parts = head.firstOrNull()?.split(' ') ?: return null
        if (parts.size != 3) return null
        val (method, target) = parts
        if (method == "CONNECT") {
            val host = target.substringBeforeLast(':')
            val port = target.substringAfterLast(':').toIntOrNull() ?: return null
            return if (host.isEmpty() || host == target) null else ProxyRequest.Tunnel(host.removeSurrounding("[", "]"), port)
        }
        if (target.startsWith("https://")) return ProxyRequest.Refused(HTTPS_FORM)
        if (!target.startsWith("http://")) return null
        val rest = target.removePrefix("http://")
        val authority = rest.substringBefore('/')
        val path = "/" + rest.substringAfter('/', "")
        val host = authority.substringBefore(':')
        val port = if (authority.contains(':')) authority.substringAfter(':').toIntOrNull() ?: return null else 80
        val forwarded = listOf("$method $path ${parts[2]}") + head.drop(1).filterNot { it.substringBefore(':').trim().lowercase() in HOP_HEADERS - "authorization" } + "Connection: close"
        return ProxyRequest.Plain(host, port, forwarded)
    }

    fun signed(head: List<String>, auth: String, token: String?): List<String> {
        val kept = head.drop(1).filterNot { it.substringBefore(':').trim().lowercase() in HOP_HEADERS }
        val credential = token?.let { authorization(auth, it) }
        return listOf(head.first()) + kept + listOfNotNull(credential?.let { "Authorization: $it" }) + "Connection: close"
    }

    fun authorization(auth: String, token: String): String? =
        when (auth) {
            "basic" -> "Basic " + Base64.getEncoder().encodeToString("x-access-token:$token".toByteArray())
            "bearer" -> "Bearer $token"
            "token" -> "token $token"
            else -> null
        }

    fun bytes(head: List<String>): ByteArray = (head.joinToString("\r\n") + "\r\n\r\n").toByteArray(Charsets.ISO_8859_1)

    fun answer(code: Int, reason: String): ByteArray {
        val phrase = reason.map { if (it < ' ' || it > '~') ' ' else it }.joinToString("")
        val body = "$reason\n".toByteArray()
        return "HTTP/1.1 $code $phrase\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ${body.size}\r\nConnection: close\r\n\r\n".toByteArray() + body
    }

    fun unreachable(host: String, failure: Exception): String = "pi Linux's proxy could not reach $host: ${failure.javaClass.simpleName}: ${failure.message}"

    private const val HTTPS_FORM =
        "pi Linux's proxy takes https only through CONNECT; this client sent GET https://... (absolute form, as busybox wget does). Use curl, git or GNU wget (apk add curl)."
}

class LeafCertificates(private val authority: Authority, val root: X509Certificate) {
    private val keys = ecKeys()
    private val contexts = ConcurrentHashMap<String, SSLContext>()

    fun context(host: String): SSLContext =
        contexts.getOrPut(host) {
            val chain = arrayOf(CertificateMint.leaf(authority, root, host, keys.public), root)
            SSLContext.getInstance("TLS").apply { init(arrayOf(LeafKeys(chain, keys.private)), null, null) }
        }

    private class LeafKeys(private val chain: Array<X509Certificate>, private val key: PrivateKey) : X509ExtendedKeyManager() {
        override fun getClientAliases(keyType: String?, issuers: Array<out Principal>?): Array<String>? = null

        override fun chooseClientAlias(keyType: Array<out String>?, issuers: Array<out Principal>?, socket: Socket?): String? = null

        override fun getServerAliases(keyType: String?, issuers: Array<out Principal>?): Array<String> = arrayOf(ALIAS)

        override fun chooseServerAlias(keyType: String?, issuers: Array<out Principal>?, socket: Socket?): String = ALIAS

        override fun chooseEngineServerAlias(keyType: String?, issuers: Array<out Principal>?, engine: SSLEngine?): String = ALIAS

        override fun getCertificateChain(alias: String?): Array<X509Certificate> = chain

        override fun getPrivateKey(alias: String?): PrivateKey = key
    }

    private companion object {
        const val ALIAS = "leaf"
    }
}

class EgressProxy(
    private val signing: Map<String, String>,
    private val leaves: () -> LeafCertificates,
    private val upstream: SSLSocketFactory,
    private val dial: (String, Int) -> Socket = { host, port -> Socket(host, port) },
    private val prepare: () -> Unit = {},
    private val failed: (String) -> Unit = {},
) : Closeable {
    @Volatile var token: String? = null
    val secret: String = UUID.randomUUID().toString().replace("-", "")
    // why: Android's InetAddress.getLoopbackAddress() is ::1, and the guest's proxy URL says 127.0.0.1
    private val server = ServerSocket(0, 50, InetAddress.getByAddress(byteArrayOf(127, 0, 0, 1)))
    private val open: MutableSet<Socket> = Collections.newSetFromMap(ConcurrentHashMap())
    private val prepared = lazy(prepare)

    val port: Int get() = server.localPort
    val address: String get() = "${server.inetAddress.hostAddress}:${server.localPort}"

    fun start(): EgressProxy {
        thread(name = "linux-egress", isDaemon = true) {
            while (!server.isClosed) {
                val client = try { server.accept() } catch (closed: IOException) { break }
                open.add(client)
                thread(name = "linux-egress-conn", isDaemon = true) { serve(client) }
            }
        }
        return this
    }

    override fun close() {
        server.close()
        open.forEach(::quietly)
        open.clear()
    }

    private fun serve(client: Socket) {
        try {
            val head = EgressRules.readHead(client.getInputStream()) ?: return
            if (EgressRules.header(head, "Proxy-Authorization") != EgressRules.proxyCredential(secret)) {
                client.getOutputStream().write("HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm=\"pi\"\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".toByteArray())
                return
            }
            when (val request = EgressRules.request(head)) {
                null -> refuse(client, 400, "pi Linux's proxy could not read this request line: ${head.firstOrNull().orEmpty()}")
                is ProxyRequest.Refused -> refuse(client, 400, request.reason)
                is ProxyRequest.Tunnel -> {
                    val auth = signing[request.host]
                    if (auth != null && request.port == 443) intercept(client, request.host, auth) else tunnel(client, request)
                }
                is ProxyRequest.Plain -> reached(client, request.host) { dial(request.host, request.port) }?.let { relay(client, it, EgressRules.bytes(request.head)) }
            }
        } catch (failed: IOException) {
            return
        } finally {
            quietly(client)
            open.remove(client)
        }
    }

    private fun tunnel(client: Socket, request: ProxyRequest.Tunnel) {
        val remote = reached(client, request.host) { dial(request.host, request.port) } ?: return
        client.getOutputStream().write(ESTABLISHED)
        relay(client, remote, ByteArray(0))
    }

    private fun intercept(client: Socket, host: String, auth: String) {
        val ready =
            try {
                prepared.value
                leaves().context(host)
            } catch (problem: Exception) {
                refuse(client, 502, "pi Linux's proxy is not ready for $host: ${problem.javaClass.simpleName}: ${problem.message}")
                return
            }
        val remote =
            reached(client, host) {
                (upstream.createSocket(dial(host, 443), host, 443, true) as SSLSocket).apply {
                    sslParameters = sslParameters.apply { endpointIdentificationAlgorithm = "HTTPS" }
                    startHandshake()
                }
            } ?: return
        open.add(remote)
        client.getOutputStream().write(ESTABLISHED)
        val secured = (ready.socketFactory.createSocket(client, host, client.port, true) as SSLSocket).apply { useClientMode = false }
        open.add(secured)
        val head = EgressRules.readHead(secured.inputStream) ?: return quietly(remote)
        relay(secured, remote, EgressRules.bytes(EgressRules.signed(head, auth, token)))
    }

    private fun reached(client: Socket, host: String, connect: () -> Socket): Socket? =
        try {
            connect()
        } catch (problem: IOException) {
            refuse(client, 502, EgressRules.unreachable(host, problem))
            null
        }

    private fun refuse(client: Socket, code: Int, reason: String) {
        failed(reason)
        client.getOutputStream().write(EgressRules.answer(code, reason))
    }

    private fun relay(client: Socket, remote: Socket, first: ByteArray) {
        open.add(remote)
        try {
            remote.getOutputStream().apply {
                write(first)
                flush()
            }
            val up = thread(name = "linux-egress-up", isDaemon = true) { pump(client.getInputStream(), remote.getOutputStream()) }
            pump(remote.getInputStream(), client.getOutputStream())
            quietly(remote)
            up.join(1000)
        } finally {
            quietly(remote)
            open.remove(remote)
        }
    }

    private companion object {
        val ESTABLISHED = "HTTP/1.1 200 Connection established\r\n\r\n".toByteArray()

        fun pump(from: InputStream, to: OutputStream) {
            val buffer = ByteArray(32 * 1024)
            try {
                while (true) {
                    val count = from.read(buffer)
                    if (count < 0) break
                    to.write(buffer, 0, count)
                    to.flush()
                }
            } catch (ended: IOException) {
                return
            }
        }

        fun quietly(socket: Socket) {
            try {
                socket.close()
            } catch (ignored: IOException) {
                return
            }
        }
    }
}
