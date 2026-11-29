package dev.geminixiang.pimobile.linux

internal object Wire {
    const val OPEN = 1
    const val CLOSE = 2
    const val OPENED = 3
    const val FAILED = 4
    const val EXITED = 5
    const val SESSION = "session"
    const val TOKEN = "token"
    const val GITHUB = "github"
    const val STDIN = "stdin"
    const val STDOUT = "stdout"
    const val REASON = "reason"
}
