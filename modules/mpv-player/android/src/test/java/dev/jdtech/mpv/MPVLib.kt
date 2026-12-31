package dev.jdtech.mpv

import android.content.Context

/**
 * Stands in for the mpv library, which needs a phone for its native code.
 * Tests find this class before the library's own.
 */
class MPVLib private constructor() {
    interface EventObserver {
        fun eventProperty(property: String)
        fun eventProperty(property: String, value: Long)
        fun eventProperty(property: String, value: Boolean)
        fun eventProperty(property: String, value: String)
        fun eventProperty(property: String, value: Double)
        fun event(eventId: Int)
    }

    fun init() {}
    fun command(command: Array<String>) {}
    fun setOptionString(name: String, value: String) = 0
    fun observeProperty(name: String, format: Int) {}
    fun setPropertyInt(name: String, value: Int) {}
    fun setPropertyDouble(name: String, value: Double) {}
    fun setPropertyBoolean(name: String, value: Boolean) {}
    fun setPropertyString(name: String, value: String) {}
    fun getPropertyInt(name: String): Int? = null
    fun getPropertyDouble(name: String): Double? = null
    fun getPropertyBoolean(name: String): Boolean? = null
    fun getPropertyString(name: String): String? = null
    fun detachSurface() {}
    fun removeObserver(observer: EventObserver) {}
    fun addObserver(observer: EventObserver) {
        listener = observer
    }

    companion object {
        /** Whoever listens to the player made last. */
        lateinit var listener: EventObserver

        @JvmStatic
        fun create(context: Context) = MPVLib()
    }
}
