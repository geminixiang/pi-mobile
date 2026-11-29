package dev.geminixiang.pimobile

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.Message
import android.os.Messenger
import android.os.ParcelFileDescriptor
import android.os.RemoteException
import android.util.Base64
import android.util.Log
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import dev.geminixiang.pimobile.linux.Host
import dev.geminixiang.pimobile.linux.Hosting
import dev.geminixiang.pimobile.linux.LinuxHost
import dev.geminixiang.pimobile.linux.LinuxService
import dev.geminixiang.pimobile.linux.Replies
import dev.geminixiang.pimobile.linux.Wire
import java.io.IOException
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread

private class LinuxSession(val id: Int, val opening: PluginCall, val input: ParcelFileDescriptor.AutoCloseOutputStream, val output: ParcelFileDescriptor, val host: Host) {
    val writer: ExecutorService = Executors.newSingleThreadExecutor()
    val exit = CompletableFuture<String>()

    @Volatile var reading = false

    fun shut() {
        try {
            writer.execute { closeQuietly(input) }
        } catch (stopped: RejectedExecutionException) {
            closeQuietly(input)
        }
        writer.shutdown()
    }
}

private sealed interface Link {
    data object Unbound : Link

    class Binding(val waiting: MutableList<(Messenger?) -> Unit>) : Link

    class Bound(val remote: Messenger) : Link
}

private fun closeQuietly(stream: java.io.Closeable) {
    try {
        stream.close()
    } catch (failed: IOException) {
        Log.w("pi-linux", "linux.close_stream_failed ${failed.message}")
    }
}

@CapacitorPlugin(name = "Linux")
class LinuxPlugin : Plugin() {
    private val main = Handler(Looper.getMainLooper())
    private val replies = Messenger(Handler(Looper.getMainLooper(), ::onReply))
    private val sessions = ConcurrentHashMap<Int, LinuxSession>()
    private val next = AtomicInteger()
    private var link: Link = Link.Unbound
    private var local: LinuxHost? = null
    private val localReplies =
        object : Replies {
            override fun opened(session: Int) {
                main.post { handled(Wire.OPENED, session, null) }
            }

            override fun failed(session: Int, reason: String) {
                main.post { handled(Wire.FAILED, session, reason) }
            }

            override fun exited(session: Int, reason: String) {
                main.post { handled(Wire.EXITED, session, reason) }
            }
        }

    private val connection =
        object : ServiceConnection {
            override fun onServiceConnected(name: ComponentName?, binder: IBinder?) {
                val waiting = (link as? Link.Binding)?.waiting.orEmpty()
                val remote = binder?.let(::Messenger)
                link = remote?.let(Link::Bound) ?: Link.Unbound
                waiting.forEach { it(remote) }
            }

            override fun onServiceDisconnected(name: ComponentName?) = lost("Linux stopped: its process ended")

            override fun onBindingDied(name: ComponentName?) = lost("Linux stopped: its binding died")

            override fun onNullBinding(name: ComponentName?) = lost("Linux did not start")
        }

    @PluginMethod
    fun open(call: PluginCall) {
        val token = call.getString("token")
        if (token.isNullOrEmpty()) return call.reject("open needs a token")
        val github = if (call.data.has("github")) call.getString("github").orEmpty() else null
        val (stdinRead, stdinWrite) = ParcelFileDescriptor.createPipe()
        val (stdoutRead, stdoutWrite) = ParcelFileDescriptor.createPipe()
        val id = next.incrementAndGet()
        main.post {
            val front = TriggersPlugin.inFront(activity)
            val host = Hosting.choose(live(Host.MAIN), live(Host.LINUX), front)
            val session = LinuxSession(id, call, ParcelFileDescriptor.AutoCloseOutputStream(stdinWrite), stdoutRead, host)
            sessions[id] = session
            Log.i("pi-linux", "linux.session id=$id host=${host.name.lowercase()} front=$front")
            if (host == Host.MAIN) return@post localHost().open(id, token, github, stdinRead, stdoutWrite, localReplies)
            withService { remote ->
                try {
                    if (remote == null) return@withService fail(session, "Linux did not start")
                    remote.send(openMessage(session.id, token, github, stdinRead, stdoutWrite))
                } catch (unreachable: RemoteException) {
                    fail(session, "Linux is not reachable: ${unreachable.message}")
                } finally {
                    stdinRead.close()
                    stdoutWrite.close()
                }
            }
        }
    }

    @PluginMethod
    fun write(call: PluginCall) {
        val session = sessions[call.getInt("session") ?: -1] ?: return call.reject("no such Linux session")
        val bytes = Base64.decode(call.getString("data").orEmpty(), Base64.NO_WRAP)
        try {
            session.writer.execute {
                try {
                    session.input.write(bytes)
                    session.input.flush()
                    call.resolve()
                } catch (broken: IOException) {
                    call.reject("writing to Linux failed: ${broken.message}")
                }
            }
        } catch (ended: RejectedExecutionException) {
            call.reject("the Linux session has ended")
        }
    }

    @PluginMethod
    fun close(call: PluginCall) {
        val id = call.getInt("session") ?: -1
        main.post {
            val session = sessions[id] ?: return@post
            try {
                session.writer.execute { closeQuietly(session.input) }
            } catch (ended: RejectedExecutionException) {
                closeQuietly(session.input)
            }
            if (session.host == Host.MAIN) local?.stop(id) else (link as? Link.Bound)?.let { send(it.remote, Wire.CLOSE, id) }
        }
        call.resolve()
    }

    override fun handleOnDestroy() {
        sessions.values.forEach { it.exit.complete("pi closed") }
        sessions.values.forEach(LinuxSession::shut)
        unbind()
        local?.shutdown()
        local = null
    }

    private fun live(host: Host): Int = sessions.values.count { it.host == host }

    private fun localHost(): LinuxHost = local ?: LinuxHost(context, "main").also { local = it }

    private fun withService(run: (Messenger?) -> Unit) {
        when (val current = link) {
            is Link.Bound -> run(current.remote)
            is Link.Binding -> current.waiting.add(run)
            Link.Unbound -> {
                link = Link.Binding(mutableListOf(run))
                val bound = context.bindService(Intent(context, LinuxService::class.java), connection, Context.BIND_AUTO_CREATE or Context.BIND_IMPORTANT)
                if (!bound) lost("Linux did not start: the service could not be bound")
            }
        }
    }

    private fun openMessage(session: Int, token: String, github: String?, stdin: ParcelFileDescriptor, stdout: ParcelFileDescriptor): Message {
        val message = Message.obtain(null, Wire.OPEN)
        message.data =
            Bundle().apply {
                putInt(Wire.SESSION, session)
                putString(Wire.TOKEN, token)
                github?.let { putString(Wire.GITHUB, it) }
                putParcelable(Wire.STDIN, stdin)
                putParcelable(Wire.STDOUT, stdout)
            }
        message.replyTo = replies
        return message
    }

    private fun send(remote: Messenger, what: Int, session: Int) {
        val message = Message.obtain(null, what)
        message.data = Bundle().apply { putInt(Wire.SESSION, session) }
        try {
            remote.send(message)
        } catch (gone: RemoteException) {
            lost("Linux stopped: ${gone.message}")
        }
    }

    private fun onReply(message: Message): Boolean = handled(message.what, message.data.getInt(Wire.SESSION), message.data.getString(Wire.REASON))

    private fun handled(what: Int, id: Int, reason: String?): Boolean {
        val session = sessions[id] ?: return true
        when (what) {
            Wire.OPENED -> {
                session.opening.resolve(JSObject().put("session", id))
                read(session)
            }
            Wire.FAILED -> fail(session, reason ?: "Linux did not open")
            Wire.EXITED -> session.exit.complete(reason ?: "pi-env exited")
            else -> return false
        }
        return true
    }

    private fun read(session: LinuxSession) {
        session.reading = true
        thread(name = "linux-read-${session.id}") {
            val buffer = ByteArray(CHUNK_BYTES)
            try {
                ParcelFileDescriptor.AutoCloseInputStream(session.output).use { input ->
                    while (true) {
                        val count = input.read(buffer)
                        if (count < 0) break
                        notifyListeners("data", JSObject().put("session", session.id).put("data", Base64.encodeToString(buffer, 0, count, Base64.NO_WRAP)))
                    }
                }
            } catch (broken: IOException) {
                session.exit.complete("reading from Linux failed: ${broken.message}")
            }
            val reason =
                try {
                    session.exit.get(EXIT_WAIT_MS, TimeUnit.MILLISECONDS)
                } catch (late: TimeoutException) {
                    "Linux ended the session"
                }
            main.post { finish(session, reason) }
        }
    }

    private fun finish(session: LinuxSession, reason: String) {
        if (sessions.remove(session.id) == null) return
        notifyListeners("closed", JSObject().put("session", session.id).put("reason", reason))
        session.shut()
        unbindIfIdle()
    }

    private fun fail(session: LinuxSession, reason: String) {
        if (sessions.remove(session.id) == null) return
        session.opening.reject(reason)
        session.shut()
        closeQuietly(session.output)
        unbindIfIdle()
    }

    private fun lost(reason: String) {
        val waiting = (link as? Link.Binding)?.waiting.orEmpty()
        unbind()
        waiting.forEach { it(null) }
        sessions.values.filter { it.host == Host.LINUX }.forEach { session -> if (session.reading) session.exit.complete(reason) else fail(session, reason) }
    }

    private fun unbindIfIdle() {
        if (live(Host.LINUX) == 0) unbind()
    }

    private fun unbind() {
        if (link == Link.Unbound) return
        link = Link.Unbound
        context.unbindService(connection)
    }

    private companion object {
        const val CHUNK_BYTES = 64 * 1024
        const val EXIT_WAIT_MS = 5_000L
    }
}
