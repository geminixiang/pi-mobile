package dev.geminixiang.pimobile.linux

enum class Host { MAIN, LINUX }

object Hosting {
    fun choose(main: Int, linux: Int, front: Boolean): Host =
        when {
            linux > 0 -> Host.LINUX
            main > 0 -> Host.MAIN
            front -> Host.MAIN
            else -> Host.LINUX
        }
}
