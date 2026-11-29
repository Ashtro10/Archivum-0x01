package ai.clu.core

import ai.clu.core.api.DeviceRoutes
import kotlinx.serialization.json.*
import java.nio.file.Files
import java.time.LocalDateTime
import java.time.ZoneId
import kotlin.test.*
import org.junit.jupiter.api.Test

/** The console's device panel and agenda: only measured figures, the owner's own reminders, nothing invented. */
class DeviceRoutesTest {
    private val zone = ZoneId.of("Asia/Kolkata")
    private val clock = ai.clu.core.util.ManualClock(LocalDateTime.of(2026, 11, 29, 10, 0).atZone(zone).toInstant().toEpochMilli())
    private val core = newCore(clock = clock)
    private fun at(d: Int, h: Int, m: Int = 0) = LocalDateTime.of(2026, 11, d, h, m).atZone(zone).toInstant().toEpochMilli()

    @Test fun agendaHoldsTodayAndTomorrowInOrderAndCountsTheRest() {
        core.butler.add("Review notes", dueAt = at(29, 19)); core.butler.add("Focus session", dueAt = at(29, 11))
        core.butler.add("Dentist", dueAt = at(30, 9)); core.butler.add("Next week", dueAt = at(30, 9).plus(6 * 86_400_000L))
        core.butler.add("Was due yesterday", dueAt = at(28, 9)); core.butler.add("Buy milk")
        val a = DeviceRoutes(core, { null }, { JsonObject(emptyMap()) }, zone).agenda(clock.now())
        assertEquals(listOf("Focus session" to "today", "Review notes" to "today", "Dentist" to "tomorrow"),
            a["items"]!!.jsonArray.map { it.jsonObject["title"]!!.jsonPrimitive.content to it.jsonObject["day"]!!.jsonPrimitive.content })
        assertEquals(1, a["overdue"]!!.jsonPrimitive.int); assertEquals(1, a["undated"]!!.jsonPrimitive.int)
    }

    @Test fun theSnapshotHasOnlyWhatThePlatformMeasured() {
        val dir = Files.createTempDirectory("clu-dev").toFile().apply { deleteOnExit() }
        val bare = DeviceRoutes(core, { null }, { JsonObject(emptyMap()) }).snapshot()
        assertNull(bare["memory"]); assertNull(bare["battery"]); assertNull(bare["storage"]) // nothing the platform didn't give
        assertTrue(bare["peers"]!!.jsonArray.isEmpty())
        val full = DeviceRoutes(core, { dir }, { buildJsonObject { putJsonObject("battery") { put("percent", 64); put("charging", false) } } }).snapshot()
        val st = full["storage"]!!.jsonObject; assertTrue(st["totalMB"]!!.jsonPrimitive.long >= st["freeMB"]!!.jsonPrimitive.long)
        assertEquals(64, full["battery"]!!.jsonObject["percent"]!!.jsonPrimitive.int)
    }
}
