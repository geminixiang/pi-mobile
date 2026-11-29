package dev.geminixiang.pimobile.linux

import java.io.InputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.security.KeyStore
import java.security.cert.X509Certificate
import java.util.Base64
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLServerSocket
import javax.net.ssl.SSLSocket
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509ExtendedKeyManager
import kotlin.concurrent.thread

private const val TOKEN = "ghp_realtoken"
private const val SECRET_HEAD = "Proxy-Authorization"

private fun trusting(vararg roots: X509Certificate): SSLContext {
    val store = KeyStore.getInstance(KeyStore.getDefaultType()).apply {
        load(null, null)
        roots.forEachIndexed { index, root -> setCertificateEntry("root$index", root) }
    }
    val trust = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm()).apply { init(store) }
    return SSLContext.getInstance("TLS").apply { init(null, trust.trustManagers, null) }
}

private class FakeServer(authority: Authority, root: X509Certificate, host: String) {
    val heads = LinkedBlockingQueue<List<String>>()
    private val keys = ecKeys()
    private val chain = arrayOf(CertificateMint.leaf(authority, root, host, keys.public), root)
    private val server: SSLServerSocket
    val port: Int get() = server.localPort

    init {
        val manager = object : X509ExtendedKeyManager() {
            override fun getClientAliases(keyType: String?, issuers: Array<out java.security.Principal>?): Array<String>? = null
            override fun chooseClientAlias(keyType: Array<out String>?, issuers: Array<out java.security.Principal>?, socket: Socket?): String? = null
            override fun getServerAliases(keyType: String?, issuers: Array<out java.security.Principal>?): Array<String> = arrayOf("s")
            override fun chooseServerAlias(keyType: String?, issuers: Array<out java.security.Principal>?, socket: Socket?): String = "s"
            override fun getCertificateChain(alias: String?): Array<X509Certificate> = chain
            override fun getPrivateKey(alias: String?): java.security.PrivateKey = keys.private
        }
        val context = SSLContext.getInstance("TLS").apply { init(arrayOf(manager), null, null) }
        server = context.serverSocketFactory.createServerSocket(0, 50, InetAddress.getLoopbackAddress()) as SSLServerSocket
        thread(isDaemon = true) {
            while (true) {
                val client = server.accept()
                thread(isDaemon = true) {
                    client.use {
                        val head = EgressRules.readHead(it.getInputStream()) ?: return@thread
                        heads.add(head)
                        it.getOutputStream().write("HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok".toByteArray())
                    }
                }
            }
        }
    }
}

private fun readAll(input: InputStream): String = input.readBytes().toString(Charsets.ISO_8859_1)

private fun connect(proxy: EgressProxy, host: String, credential: String?): Pair<Socket, String> {
    val socket = Socket(InetAddress.getLoopbackAddress(), proxy.port)
    val auth = credential?.let { "$SECRET_HEAD: $it\r\n" } ?: ""
    socket.getOutputStream().write("CONNECT $host:443 HTTP/1.1\r\nHost: $host:443\r\n$auth\r\n".toByteArray())
    val head = EgressRules.readHead(socket.getInputStream()) ?: listOf("")
    return socket to head.first()
}

private fun get(proxy: EgressProxy, trust: SSLContext, host: String, authorization: String?): Pair<String, X509Certificate> {
    val (raw, status) = connect(proxy, host, EgressRules.proxyCredential(proxy.secret))
    check(status == "HTTP/1.1 200 Connection established") { status }
    val tls = (trust.socketFactory.createSocket(raw, host, 443, true) as SSLSocket).apply {
        sslParameters = sslParameters.apply { endpointIdentificationAlgorithm = "HTTPS" }
        startHandshake()
    }
    val leaf = tls.session.peerCertificates.first() as X509Certificate
    val extra = authorization?.let { "Authorization: $it\r\n" } ?: ""
    tls.outputStream.write("GET /user/repo.git/info/refs HTTP/1.1\r\nHost: $host\r\n$extra\r\n".toByteArray())
    tls.outputStream.flush()
    return readAll(tls.inputStream) to leaf
}

fun main(args: Array<String>) {
    val signing = EgressRules.signing(args.first())
    check(signing == mapOf("github.com" to "basic", "api.github.com" to "bearer", "uploads.github.com" to "bearer", "raw.githubusercontent.com" to "token")) { signing }

    check(EgressRules.request(listOf("CONNECT github.com:443 HTTP/1.1", "Host: github.com:443")) == ProxyRequest.Tunnel("github.com", 443))
    check(EgressRules.request(listOf("CONNECT [::1]:8443 HTTP/1.1")) == ProxyRequest.Tunnel("::1", 8443))
    check(EgressRules.request(listOf("CONNECT github.com HTTP/1.1")) == null)
    check(EgressRules.request(listOf("CONNECT github.com:x HTTP/1.1")) == null)
    check(EgressRules.request(listOf("GET /x HTTP/1.1")) == null)
    val absolute = EgressRules.request(listOf("GET https://example.com/ HTTP/1.1", "Host: example.com"))
    check(absolute is ProxyRequest.Refused && absolute.reason.contains("CONNECT") && absolute.reason.contains("busybox wget")) { absolute.toString() }
    check(EgressRules.request(listOf("nonsense")) == null)
    val plain = EgressRules.request(listOf("GET http://example.com:8080/a?b HTTP/1.1", "Host: example.com", "Proxy-Authorization: Basic x", "Proxy-Connection: keep-alive"))
    check(plain == ProxyRequest.Plain("example.com", 8080, listOf("GET /a?b HTTP/1.1", "Host: example.com", "Connection: close"))) { plain.toString() }

    val head = listOf("GET / HTTP/1.1", "Host: github.com", "authorization: Basic placeholder", "Connection: keep-alive", "Accept: */*")
    val basic = "Basic " + Base64.getEncoder().encodeToString("x-access-token:$TOKEN".toByteArray())
    check(EgressRules.signed(head, "basic", TOKEN) == listOf("GET / HTTP/1.1", "Host: github.com", "Accept: */*", "Authorization: $basic", "Connection: close"))
    check(EgressRules.signed(head, "bearer", TOKEN).contains("Authorization: Bearer $TOKEN"))
    check(EgressRules.signed(head, "token", TOKEN).contains("Authorization: token $TOKEN"))
    check(EgressRules.signed(head, "basic", null) == listOf("GET / HTTP/1.1", "Host: github.com", "Accept: */*", "Connection: close"))

    val publicCa = SoftwareAuthority()
    val publicRoot = CertificateMint.root(publicCa)
    val github = FakeServer(publicCa, publicRoot, "github.com")
    val elsewhere = FakeServer(publicCa, publicRoot, "example.org")
    val piCa = SoftwareAuthority()
    val piRoot = CertificateMint.root(piCa)
    check(piRoot.basicConstraints >= 0 && piRoot.subjectX500Principal.name == "CN=${CertificateMint.CA_NAME}")
    piRoot.verify(piCa.publicKey)
    val ports = mapOf("github.com" to github.port, "example.org" to elsewhere.port)
    val leaves = LeafCertificates(piCa, piRoot)
    val loads = java.util.concurrent.atomic.AtomicInteger()
    val prepares = java.util.concurrent.atomic.AtomicInteger()
    val dial = { host: String, _: Int -> ports[host]?.let { Socket(InetAddress.getLoopbackAddress(), it) } ?: throw java.net.UnknownHostException("$host: no address") }
    val proxy = EgressProxy(signing, { loads.incrementAndGet(); leaves }, trusting(publicRoot).socketFactory, dial = dial, prepare = { prepares.incrementAndGet() }).start()
    proxy.token = TOKEN
    check(proxy.address == "127.0.0.1:${proxy.port}") { proxy.address }

    check(connect(proxy, "github.com", null).second.startsWith("HTTP/1.1 407")) { "no secret" }
    check(connect(proxy, "github.com", EgressRules.proxyCredential("wrong")).second.startsWith("HTTP/1.1 407")) { "wrong secret" }
    check(github.heads.isEmpty())

    val (other0, _) = get(proxy, trusting(publicRoot), "example.org", null)
    check(other0.endsWith("ok") && loads.get() == 0 && prepares.get() == 0) { "a tunnel must not load the CA or prepare the guest (loads=$loads prepares=$prepares)" }
    elsewhere.heads.poll(5, TimeUnit.SECONDS) ?: error("example.org saw nothing")

    val (answer, leaf) = get(proxy, trusting(piRoot), "github.com", "Basic placeholder")
    check(prepares.get() == 1) { "prepare ran $prepares times before the first GitHub request" }
    check(answer.endsWith("ok")) { answer }
    check(leaf.issuerX500Principal == piRoot.subjectX500Principal)
    leaf.verify(piCa.publicKey)
    check(leaf.subjectAlternativeNames.single() == listOf(2, "github.com"))
    val seen = github.heads.poll(5, TimeUnit.SECONDS) ?: error("github saw nothing")
    check(EgressRules.header(seen, "Authorization") == basic) { seen.toString() }
    check(seen.none { it.contains("placeholder") || it.startsWith(SECRET_HEAD) }) { seen.toString() }

    proxy.token = null
    get(proxy, trusting(piRoot), "github.com", "Basic placeholder")
    check(prepares.get() == 1) { "prepare ran again: $prepares" }
    val anonymous = github.heads.poll(5, TimeUnit.SECONDS) ?: error("github saw nothing")
    check(EgressRules.header(anonymous, "Authorization") == null) { anonymous.toString() }

    proxy.token = TOKEN
    val (other, otherLeaf) = get(proxy, trusting(publicRoot), "example.org", "Bearer mine")
    check(other.endsWith("ok"))
    check(otherLeaf.issuerX500Principal == publicRoot.subjectX500Principal) { "a host off the list must be tunnelled, not intercepted" }
    val untouched = elsewhere.heads.poll(5, TimeUnit.SECONDS) ?: error("example.org saw nothing")
    check(EgressRules.header(untouched, "Authorization") == "Bearer mine")

    val absent = connect(proxy, "nowhere.example", EgressRules.proxyCredential(proxy.secret))
    check(absent.second.startsWith("HTTP/1.1 502 pi Linux's proxy could not reach nowhere.example")) { "a tunnel that cannot dial answered ${absent.second}" }
    check(readAll(absent.first.getInputStream()).contains("UnknownHostException: nowhere.example")) { "the 502 names no reason" }

    val reasons = java.util.concurrent.ConcurrentLinkedQueue<String>()
    val offline = EgressProxy(signing, { leaves }, trusting(publicRoot).socketFactory, dial = { host, _ -> throw java.net.UnknownHostException("$host: no address") }, failed = { reasons.add(it) }).start()
    val down = connect(offline, "github.com", EgressRules.proxyCredential(offline.secret))
    check(down.second.startsWith("HTTP/1.1 502")) { "GitHub that cannot be reached answered ${down.second} before any TLS" }
    check(readAll(down.first.getInputStream()).contains("could not reach github.com: UnknownHostException")) { "the 502 names no reason" }
    check(reasons.single().contains("github.com")) { "the failure was not reported: $reasons" }
    offline.close()

    val broken = EgressProxy(signing, { leaves }, trusting(publicRoot).socketFactory, dial = dial, prepare = { throw java.io.IOException("the guest bundle is read-only") }).start()
    val unprepared = connect(broken, "github.com", EgressRules.proxyCredential(broken.secret))
    check(unprepared.second.startsWith("HTTP/1.1 502") && readAll(unprepared.first.getInputStream()).contains("read-only")) { "a failed prepare answered ${unprepared.second}" }
    broken.close()

    val wget = Socket(InetAddress.getLoopbackAddress(), proxy.port)
    wget.getOutputStream().write("GET https://example.org/ HTTP/1.1\r\nHost: example.org\r\n$SECRET_HEAD: ${EgressRules.proxyCredential(proxy.secret)}\r\n\r\n".toByteArray())
    val refused = readAll(wget.getInputStream())
    check(refused.startsWith("HTTP/1.1 400") && refused.contains("CONNECT")) { refused }
    check(loads.get() >= 1)

    proxy.close()
    check(runCatching { Socket(InetAddress.getLoopbackAddress(), proxy.port).use { readAll(it.getInputStream()) } }.isFailure) { "closed proxy still listens" }
    println("egress: CONNECT parsing, the session secret, header rules from github-hosts.json, leaf signing, a tunnel for other hosts, 502 with the reason before any 200, 400 naming CONNECT for GET https://, and a lazy CA (loaded and prepared on the first GitHub request, prepared once) hold")
}
