package dev.geminixiang.pimobile.linux

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import dev.geminixiang.pimobile.BuildConfig
import java.io.File
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PublicKey
import java.security.Signature
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import java.security.spec.ECGenParameterSpec
import java.util.Base64
import javax.net.ssl.SSLContext

class KeyStoreAuthority : Authority {
    private val entry: KeyStore.PrivateKeyEntry

    init {
        val store = KeyStore.getInstance(PROVIDER).apply { load(null) }
        if (!store.containsAlias(ALIAS)) {
            val spec = KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_SIGN)
                .setDigests(KeyProperties.DIGEST_SHA256)
                .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
                .build()
            KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, PROVIDER).apply { initialize(spec) }.generateKeyPair()
        }
        entry = store.getEntry(ALIAS, null) as KeyStore.PrivateKeyEntry
    }

    override val publicKey: PublicKey get() = entry.certificate.publicKey

    override fun sign(data: ByteArray): ByteArray =
        Signature.getInstance(SIGNATURE).run {
            initSign(entry.privateKey)
            update(data)
            sign()
        }

    private companion object {
        const val PROVIDER = "AndroidKeyStore"
        const val ALIAS = "pi-linux-ca"
    }
}

object Egress {
    const val GH_TOKEN = "injected-by-pi-linux"
    const val GUEST_BUNDLE = "/etc/ssl/certs/ca-certificates.crt"
    private const val GUEST_CA = "/usr/local/share/ca-certificates/pi-linux.crt"
    private const val MARK = "# ${CertificateMint.CA_NAME}"

    fun root(authority: Authority, saved: File): X509Certificate {
        val kept = runCatching { saved.inputStream().use { CertificateFactory.getInstance("X.509").generateCertificate(it) as X509Certificate } }.getOrNull()
        if (kept != null && kept.publicKey == authority.publicKey && kept.notAfter.time > System.currentTimeMillis() + YEAR_MS) return kept
        val made = CertificateMint.root(authority)
        saved.writeText(pem(made))
        return made
    }

    fun start(leaves: () -> LeafCertificates, prepare: () -> Unit, failed: (String) -> Unit): EgressProxy =
        EgressProxy(EgressRules.signing(BuildConfig.GITHUB_SIGNING), leaves, SSLContext.getDefault().socketFactory, prepare = prepare, failed = failed).start()

    private var loaded: LeafCertificates? = null

    @Synchronized
    fun leaves(home: File, loading: (Long) -> Unit): LeafCertificates =
        loaded ?: run {
            val started = System.nanoTime()
            val authority = KeyStoreAuthority()
            LeafCertificates(authority, root(authority, File(home, "ca.pem"))).also {
                loaded = it
                loading((System.nanoTime() - started) / 1_000_000)
            }
        }

    fun env(proxy: EgressProxy): Array<String> {
        val url = "http://pi:${proxy.secret}@${proxy.address}"
        return arrayOf(
            "PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
            "HOME=/root",
            "USER=root",
            "LOGNAME=root",
            "SHELL=/bin/sh",
            "HTTPS_PROXY=$url",
            "https_proxy=$url",
            "HTTP_PROXY=$url",
            "http_proxy=$url",
            "NO_PROXY=localhost,127.0.0.1,::1",
            "no_proxy=localhost,127.0.0.1,::1",
            "GH_TOKEN=$GH_TOKEN",
            "GIT_TERMINAL_PROMPT=0",
            "NODE_USE_ENV_PROXY=1",
            "SSL_CERT_FILE=$GUEST_BUNDLE",
            "NODE_EXTRA_CA_CERTS=$GUEST_BUNDLE",
            "REQUESTS_CA_BUNDLE=$GUEST_BUNDLE",
        )
    }

    // why: apk can replace the bundle, and a later `apk add ca-certificates` rebuilds it from GUEST_CA, so the CA goes in both and is re-added at every open
    val INSTALL =
        """
        set -e
        mkdir -p ${GUEST_CA.substringBeforeLast('/')} ${GUEST_BUNDLE.substringBeforeLast('/')}
        cat > $GUEST_CA.new
        if [ -f $GUEST_BUNDLE ] && grep -qxF "$MARK" $GUEST_BUNDLE && cmp -s $GUEST_CA.new $GUEST_CA; then rm $GUEST_CA.new; exit 0; fi
        { if [ -f $GUEST_BUNDLE ]; then sed '/^$MARK${'$'}/,/^-----END CERTIFICATE-----${'$'}/d' $GUEST_BUNDLE; fi; echo "$MARK"; cat $GUEST_CA.new; } > $GUEST_BUNDLE.new
        mv $GUEST_BUNDLE.new $GUEST_BUNDLE
        mv $GUEST_CA.new $GUEST_CA
        """.trimIndent()

    fun pem(certificate: X509Certificate): String =
        "-----BEGIN CERTIFICATE-----\n" + Base64.getMimeEncoder(64, "\n".toByteArray()).encodeToString(certificate.encoded) + "\n-----END CERTIFICATE-----\n"

    private const val YEAR_MS = 365L * 24 * 60 * 60 * 1000
}
