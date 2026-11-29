package dev.geminixiang.pimobile.linux

import android.app.Service
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.Message
import android.os.Messenger
import android.os.ParcelFileDescriptor
import android.os.RemoteException
import android.util.Log

class LinuxService : Service() {
    private val looper = HandlerThread("linux-messages").apply { start() }
    private val messenger = Messenger(Handler(looper.looper, ::receive))
    private val watched = HashSet<IBinder>()
    private val host by lazy { LinuxHost(this, "linux") }

    override fun onBind(intent: Intent?): IBinder = messenger.binder

    override fun onDestroy() {
        host.shutdown()
        looper.quitSafely()
        super.onDestroy()
    }

    private fun receive(message: Message): Boolean {
        val session = message.data.getInt(Wire.SESSION)
        when (message.what) {
            Wire.OPEN -> open(session, message.data, message.replyTo)
            Wire.CLOSE -> host.stop(session)
            else -> return false
        }
        return true
    }

    private fun open(session: Int, data: Bundle, client: Messenger) {
        watch(client)
        val replies = MessengerReplies(client)
        val stdin = data.getParcelable(Wire.STDIN, ParcelFileDescriptor::class.java)
        val stdout = data.getParcelable(Wire.STDOUT, ParcelFileDescriptor::class.java)
        if (stdin == null || stdout == null) {
            stdin?.close()
            stdout?.close()
            return replies.failed(session, "the session's pipes did not arrive")
        }
        val github = if (data.containsKey(Wire.GITHUB)) data.getString(Wire.GITHUB).orEmpty() else null
        host.open(session, data.getString(Wire.TOKEN).orEmpty(), github, stdin, stdout, replies)
    }

    private fun watch(client: Messenger) {
        val binder = client.binder
        if (!watched.add(binder)) return
        binder.linkToDeath({ host.stopAll() }, 0)
    }

    private class MessengerReplies(private val client: Messenger) : Replies {
        override fun opened(session: Int) = send(Wire.OPENED, session, null)

        override fun failed(session: Int, reason: String) = send(Wire.FAILED, session, reason)

        override fun exited(session: Int, reason: String) = send(Wire.EXITED, session, reason)

        private fun send(what: Int, session: Int, reason: String?) {
            val message = Message.obtain(null, what)
            message.data = Bundle().apply {
                putInt(Wire.SESSION, session)
                reason?.let { putString(Wire.REASON, it) }
            }
            try {
                client.send(message)
            } catch (gone: RemoteException) {
                Log.w("pi-linux", "linux.reply_lost what=$what session=$session")
            }
        }
    }
}
