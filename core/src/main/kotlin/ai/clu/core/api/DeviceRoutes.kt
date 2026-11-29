package ai.clu.core.api

import ai.clu.core.CluCore
import kotlinx.serialization.json.*
import java.io.File
import java.time.Instant
import java.time.ZoneId

/**
 * What the console shows about the device and the day, measured here and never invented. Each platform adds only the
 * figures it can read ([extra]: memory and battery on a tablet, the resource governor's figures on a PC); a figure the
 * platform cannot read is simply absent, so the console can leave its row out instead of showing a made-up value.
 *
 * | Method | Path | |
 * |---|---|---|
 * | GET | /v1/agenda | the owner's reminders due today and tomorrow (from the butler), overdue and undated open items counted |
 * | GET | /v1/shell/device | this device: platform, processors, storage of CLU's data folder, paired devices, plus [extra] |
 */
class DeviceRoutes(private val core: CluCore, private val dataDir: () -> File?, private val extra: () -> JsonObject, private val zone: ZoneId = ZoneId.systemDefault()) {
    fun handle(c: ApiCall): Boolean {
        when {
            c.path == "/v1/agenda" && c.method == "GET" -> c.ok(agenda(core.clock.now()))
            c.path == "/v1/shell/device" && c.method == "GET" -> c.ok(snapshot())
            else -> return false
        }
        return true
    }

    fun agenda(now: Long): JsonObject {
        val today = Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
        val start = today.atStartOfDay(zone).toInstant().toEpochMilli()
        val end = today.plusDays(2).atStartOfDay(zone).toInstant().toEpochMilli()
        val open = core.butler.open()
        return buildJsonObject {
            put("today", today.toString())
            putJsonArray("items") {
                open.filter { it.dueAt != null && it.dueAt in start until end }.sortedBy { it.dueAt }.take(12).forEach { i ->
                    addJsonObject {
                        put("id", i.id); put("title", i.title); put("dueAt", i.dueAt!!)
                        put("day", if (Instant.ofEpochMilli(i.dueAt).atZone(zone).toLocalDate() == today) "today" else "tomorrow")
                        if (i.recur.isNotEmpty()) put("recur", i.recur)
                    }
                }
            }
            put("overdue", open.count { it.dueAt != null && it.dueAt < now })
            put("undated", open.count { it.dueAt == null })
        }
    }

    fun snapshot(): JsonObject = buildJsonObject {
        extra().forEach { (k, v) -> put(k, v) }
        put("processors", Runtime.getRuntime().availableProcessors())
        dataDir()?.takeIf { it.exists() }?.let { d ->
            val total = d.totalSpace; val free = d.usableSpace
            if (total > 0) putJsonObject("storage") { put("freeMB", free / MB); put("totalMB", total / MB) }
        }
        putJsonArray("peers") {
            runCatching { core.syncEngine.peers() }.getOrDefault(emptyList()).forEach { p ->
                addJsonObject { put("id", p.deviceId); put("name", p.name); put("role", p.role); p.lastSeen?.let { put("lastSeen", it) }; p.lastSyncAt?.let { put("lastSync", it) } }
            }
        }
    }

    companion object {
        const val MB = 1024L * 1024
        /** A laptop battery on Linux (sysfs); null where there is none or it can't be read (Windows reports none here). */
        fun linuxBattery(): JsonObject? = runCatching {
            val dir = File("/sys/class/power_supply").listFiles()?.firstOrNull { File(it, "type").takeIf(File::exists)?.readText()?.trim() == "Battery" } ?: return null
            val cap = File(dir, "capacity").readText().trim().toInt()
            val status = File(dir, "status").takeIf(File::exists)?.readText()?.trim().orEmpty()
            buildJsonObject { put("percent", cap); put("charging", status == "Charging" || status == "Full") }
        }.getOrNull()
    }
}

