package dev.geminixiang.pimobile.linux

import java.io.ByteArrayOutputStream
import java.math.BigInteger
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.PublicKey
import java.security.SecureRandom
import java.security.Signature
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

interface Authority {
    val publicKey: PublicKey

    fun sign(data: ByteArray): ByteArray
}

class SoftwareAuthority(private val keys: KeyPair = ecKeys()) : Authority {
    override val publicKey: PublicKey get() = keys.public

    override fun sign(data: ByteArray): ByteArray =
        Signature.getInstance(SIGNATURE).run {
            initSign(keys.private)
            update(data)
            sign()
        }
}

internal const val SIGNATURE = "SHA256withECDSA"

internal fun ecKeys(): KeyPair = KeyPairGenerator.getInstance("EC").apply { initialize(256) }.generateKeyPair()

object CertificateMint {
    const val CA_NAME = "pi Linux CA"
    private const val DAY_MS = 24 * 60 * 60 * 1000L
    private val ECDSA_SHA256 = oid(1, 2, 840, 10045, 4, 3, 2)
    private val COMMON_NAME = oid(2, 5, 4, 3)
    private val BASIC_CONSTRAINTS = oid(2, 5, 29, 19)
    private val KEY_USAGE = oid(2, 5, 29, 15)
    private val SUBJECT_ALT_NAME = oid(2, 5, 29, 17)
    private val EXTENDED_KEY_USAGE = oid(2, 5, 29, 37)
    private val SERVER_AUTH = oid(1, 3, 6, 1, 5, 5, 7, 3, 1)

    fun root(authority: Authority, now: Long = System.currentTimeMillis()): X509Certificate {
        val name = name(CA_NAME)
        val extensions =
            listOf(
                extension(BASIC_CONSTRAINTS, critical = true, seq(bool(true))),
                extension(KEY_USAGE, critical = true, bits(byteArrayOf(0x06), unused = 1)),
            )
        return signed(authority, tbs(name, name, authority.publicKey, now - DAY_MS, now + 20 * 365 * DAY_MS, extensions))
    }

    fun leaf(authority: Authority, root: X509Certificate, host: String, key: PublicKey, now: Long = System.currentTimeMillis()): X509Certificate {
        val extensions =
            listOf(
                extension(BASIC_CONSTRAINTS, critical = true, seq()),
                extension(KEY_USAGE, critical = true, bits(byteArrayOf(0x80.toByte()), unused = 7)),
                extension(EXTENDED_KEY_USAGE, critical = false, seq(SERVER_AUTH)),
                extension(SUBJECT_ALT_NAME, critical = false, seq(tlv(0x82, host.toByteArray(Charsets.US_ASCII)))),
            )
        return signed(authority, tbs(root.subjectX500Principal.encoded, name(host), key, now - DAY_MS, now + 30 * DAY_MS, extensions))
    }

    private fun tbs(issuer: ByteArray, subject: ByteArray, key: PublicKey, from: Long, until: Long, extensions: List<ByteArray>): ByteArray =
        seq(
            tlv(0xA0, int(BigInteger.valueOf(2))),
            int(BigInteger(64, SecureRandom()).add(BigInteger.ONE)),
            seq(ECDSA_SHA256),
            issuer,
            seq(time(from), time(until)),
            subject,
            key.encoded,
            tlv(0xA3, seq(*extensions.toTypedArray())),
        )

    private fun signed(authority: Authority, tbs: ByteArray): X509Certificate {
        val der = seq(tbs, seq(ECDSA_SHA256), bits(authority.sign(tbs), unused = 0))
        return CertificateFactory.getInstance("X.509").generateCertificate(der.inputStream()) as X509Certificate
    }

    private fun name(common: String): ByteArray = seq(set(seq(COMMON_NAME, tlv(0x0C, common.toByteArray(Charsets.UTF_8)))))

    private fun extension(id: ByteArray, critical: Boolean, value: ByteArray): ByteArray =
        if (critical) seq(id, bool(true), tlv(0x04, value)) else seq(id, tlv(0x04, value))

    private fun time(at: Long): ByteArray {
        val format = SimpleDateFormat("yyyyMMddHHmmss'Z'", Locale.ROOT).apply { timeZone = TimeZone.getTimeZone("UTC") }
        return tlv(0x18, format.format(Date(at)).toByteArray(Charsets.US_ASCII))
    }

    private fun oid(vararg arcs: Int): ByteArray {
        val body = ByteArrayOutputStream()
        body.write(arcs[0] * 40 + arcs[1])
        for (arc in arcs.drop(2)) {
            val groups = generateSequence(arc) { it ushr 7 }.takeWhile { it > 0 }.map { it and 0x7F }.toList().ifEmpty { listOf(0) }.reversed()
            groups.forEachIndexed { index, group -> body.write(if (index < groups.size - 1) group or 0x80 else group) }
        }
        return tlv(0x06, body.toByteArray())
    }

    private fun int(value: BigInteger): ByteArray = tlv(0x02, value.toByteArray())

    private fun bool(value: Boolean): ByteArray = tlv(0x01, byteArrayOf(if (value) 0xFF.toByte() else 0))

    private fun bits(value: ByteArray, unused: Int): ByteArray = tlv(0x03, byteArrayOf(unused.toByte()) + value)

    private fun seq(vararg parts: ByteArray): ByteArray = tlv(0x30, parts.fold(ByteArray(0)) { all, part -> all + part })

    private fun set(vararg parts: ByteArray): ByteArray = tlv(0x31, parts.fold(ByteArray(0)) { all, part -> all + part })

    private fun tlv(tag: Int, value: ByteArray): ByteArray {
        val length =
            if (value.size < 0x80) {
                byteArrayOf(value.size.toByte())
            } else {
                val bytes = BigInteger.valueOf(value.size.toLong()).toByteArray().dropWhile { it == 0.toByte() }.toByteArray()
                byteArrayOf((0x80 or bytes.size).toByte()) + bytes
            }
        return byteArrayOf(tag.toByte()) + length + value
    }
}
