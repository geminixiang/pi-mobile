package dev.geminixiang.pimobile.linux

fun main() {
    check(Hosting.choose(main = 0, linux = 0, front = true) == Host.MAIN) { "in front with nothing running: pi's own process" }
    check(Hosting.choose(main = 0, linux = 0, front = false) == Host.LINUX) { "behind with nothing running: the :linux process" }
    check(Hosting.choose(main = 2, linux = 0, front = false) == Host.MAIN) { "a session still running in pi keeps the store there, even behind" }
    check(Hosting.choose(main = 0, linux = 1, front = true) == Host.LINUX) { "a session still running in :linux keeps the store there, even in front" }
    check(Hosting.choose(main = 1, linux = 1, front = true) == Host.LINUX) { "never both; if it happens, do not open a second store in pi" }
    println("hosting: in front pi's process, behind :linux, and a running session keeps the store where it is")
}
