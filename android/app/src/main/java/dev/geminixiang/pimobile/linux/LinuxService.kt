package dev.geminixiang.pimobile.linux

import android.app.Service
import android.content.Intent
import android.net.ConnectivityManager
import android.os.Bundle
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.Message
import android.os.Messenger
import android.os.ParcelFileDescriptor
import android.os.RemoteException
import android.util.Log
import dev.geminixiang.pimobile.BuildConfig
import java.io.File
import java.io.IOException
import java.net.Inet6Address
import kotlin.concurrent.thread

class LinuxService : Service() {
    private val looper = HandlerThread("linux-control").apply { start() }
    private val control = Handler(looper.looper, ::receive)
    private val messenger = Messenger(control)
    private val running = HashMap<Int, Long>()
    private val watched = HashSet<IBinder>()
    private var instance = 0L
    private var egress: EgressProxy? = null
    private val leaves: LeafCertificates get() = Egress.leaves(File(filesDir, "linux")) { ms -> Log.i(TAG, "linux.ca_loaded ms=$ms") }

    override fun onBind(intent: Intent?): IBinder = messenger.binder

    override fun onDestroy() {
        control.post {
            stopAll()
            looper.quitSafely()
        }
        super.onDestroy()
    }

    private fun receive(message: Message): Boolean {
        val session = message.data.getInt(Wire.SESSION)
        when (message.what) {
            Wire.OPEN -> open(session, message.data, message.replyTo)
            Wire.CLOSE -> close(session)
            else -> return false
        }
        return true
    }

    private fun open(session: Int, data: Bundle, client: Messenger) {
        val stdin = data.getParcelable(Wire.STDIN, ParcelFileDescriptor::class.java)
        val stdout = data.getParcelable(Wire.STDOUT, ParcelFileDescriptor::class.java)
        watch(client)
        try {
            if (stdin == null || stdout == null) throw IOException("the session's pipes did not arrive")
            if (instance == 0L) instance = openInstance()
            val proxy = egress ?: startEgress().also { egress = it }
            if (data.containsKey(Wire.GITHUB)) proxy.token = data.getString(Wire.GITHUB)?.ifEmpty { null }
            val process = spawn(data.getString(Wire.TOKEN).orEmpty(), Egress.env(proxy), stdin, stdout)
            running[session] = process
            thread(name = "linux-wait-$session") {
                val reason = waited(process)
                control.post { exited(session, process, reason, client) }
            }
            reply(client, Wire.OPENED, session, null)
        } catch (error: IOException) {
            Log.w(TAG, "linux.open_failed ${error.message}")
            reply(client, Wire.FAILED, session, error.message ?: "Linux did not open")
            closeIfIdle()
        } finally {
            stdin?.close()
            stdout?.close()
        }
    }

    private fun spawn(token: String, env: Array<String>, stdin: ParcelFileDescriptor, stdout: ParcelFileDescriptor): Long {
        val (errors, errorsIn) = ParcelFileDescriptor.createPipe()
        try {
            val process = Native.spawn(instance, arrayOf(PI_ENV, "serve", "--token", token), env, null, stdin.fd, stdout.fd, errorsIn.fd)
            drain(errors, "linux.pi_env")
            return process
        } catch (error: IOException) {
            errors.close()
            throw error
        } finally {
            errorsIn.close()
        }
    }

    private fun startEgress(): EgressProxy {
        val started = System.nanoTime()
        val opened = instance
        val proxy = Egress.start({ leaves }, prepare = { installCa(opened, Egress.pem(leaves.root)) }, failed = { Log.w(TAG, "linux.egress_failed $it") })
        Log.i(TAG, "linux.egress port=${proxy.port} ms=${(System.nanoTime() - started) / 1_000_000}")
        return proxy
    }

    private fun installCa(opened: Long, pem: String) {
        val started = System.nanoTime()
        val (input, inputIn) = ParcelFileDescriptor.createPipe()
        val (errors, errorsIn) = ParcelFileDescriptor.createPipe()
        val process =
            try {
                Native.spawn(opened, arrayOf("/bin/sh", "-c", Egress.INSTALL), null, null, input.fd, errorsIn.fd, errorsIn.fd)
            } finally {
                input.close()
                errorsIn.close()
            }
        drain(errors, "linux.ca")
        try {
            ParcelFileDescriptor.AutoCloseOutputStream(inputIn).use { it.write(pem.toByteArray()) }
            val status = Native.waitFor(process, CA_WAIT_MS)
            if (status != 0) throw IOException("the pi Linux CA did not install (status $status)")
            Log.i(TAG, "linux.ca_checked ms=${(System.nanoTime() - started) / 1_000_000}")
        } finally {
            Native.release(process)
        }
    }

    private fun openInstance(): Long {
        val home = File(filesDir, "linux").apply { mkdirs() }
        val (log, logIn) = ParcelFileDescriptor.createPipe()
        try {
            val opened = Native.open(File(home, "store").path, assets, ASSET_DIR, PI_ENV_ASSET, 0, dns(), logIn.fd)
            drain(log, "linux.kernel")
            Log.i(TAG, "linux.opened revision=${BuildConfig.PI_LINUX_REVISION} installed=${opened[1]} install_ms=${opened[2] / 1_000_000} open_ms=${opened[3] / 1_000_000}")
            return opened[0]
        } catch (error: IOException) {
            log.close()
            throw error
        } finally {
            logIn.close()
        }
    }

    private fun dns(): Array<String> {
        val network = getSystemService(ConnectivityManager::class.java)
        val properties = network.getLinkProperties(network.activeNetwork) ?: return emptyArray()
        return properties.dnsServers
            .mapNotNull { address ->
                val text = address.hostAddress?.substringBefore('%')
                if (address is Inet6Address && address.scopeId != 0) "$text%${address.scopeId}" else text
            }
            .toTypedArray()
    }

    private fun waited(process: Long): String =
        try {
            val status = Native.waitFor(process, -1)
            if (status and 0x7f == 0) "pi-env exited with code ${status shr 8}" else "pi-env was killed by signal ${status and 0x7f}"
        } catch (error: IOException) {
            "Linux failed: ${error.message}"
        }

    private fun exited(session: Int, process: Long, reason: String, client: Messenger) {
        Native.release(process)
        running.remove(session)
        closeIfIdle()
        reply(client, Wire.EXITED, session, reason)
    }

    private fun close(session: Int) {
        val process = running[session] ?: return
        control.postDelayed({ if (running[session] == process) Native.kill(process, SIGKILL) }, KILL_AFTER_MS)
    }

    private fun closeIfIdle() {
        if (running.isNotEmpty() || instance == 0L) return
        stopAll()
    }

    private fun stopAll() {
        egress?.close()
        egress = null
        if (instance == 0L) return
        val code = Native.close(instance)
        instance = 0L
        if (code != 0) Log.w(TAG, "linux.close_failed code=$code ${Native.lastError()}")
    }

    private fun watch(client: Messenger) {
        val binder = client.binder
        if (!watched.add(binder)) return
        binder.linkToDeath({ control.post { stopAll() } }, 0)
    }

    private fun reply(client: Messenger, what: Int, session: Int, reason: String?) {
        val message = Message.obtain(null, what)
        message.data = Bundle().apply {
            putInt(Wire.SESSION, session)
            reason?.let { putString(Wire.REASON, it) }
        }
        try {
            client.send(message)
        } catch (gone: RemoteException) {
            Log.w(TAG, "linux.reply_lost what=$what session=$session")
        }
    }

    private fun drain(read: ParcelFileDescriptor, tag: String) =
        thread(name = tag) {
            try {
                ParcelFileDescriptor.AutoCloseInputStream(read).bufferedReader().useLines { lines -> lines.forEach { Log.i(TAG, "$tag $it") } }
            } catch (error: IOException) {
                Log.w(TAG, "$tag ended: ${error.message}")
            }
        }

    private companion object {
        const val TAG = "pi-linux"
        const val PI_ENV = "/usr/local/bin/pi-env"
        const val ASSET_DIR = "pi-linux"
        const val PI_ENV_ASSET = "public/pi-env/linux-arm64.bin.gzip"
        const val SIGKILL = 9
        const val KILL_AFTER_MS = 2_000L
        const val CA_WAIT_MS = 10_000L
    }
}
