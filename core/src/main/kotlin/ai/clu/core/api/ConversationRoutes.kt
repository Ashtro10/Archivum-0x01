package ai.clu.core.api

import ai.clu.core.CluCore
import kotlinx.coroutines.launch
import kotlinx.serialization.json.*

private object ConversationDiagnosticsRunner {
    suspend fun run(core: CluCore, only: Set<Int>?, progress: (String) -> Unit) = ai.clu.core.ConversationDiagnostics(core).run(progress, only)
}

/**
 * Conversation history controls, separate from long-term memory: deleting a conversation or clearing all of them never
 * touches memories, the diary or documents (those have their own controls).
 *
 * | Method | Path | |
 * |---|---|---|
 * | DELETE | /v1/conversations/{id} | delete one conversation and its messages |
 * | POST | /v1/conversations/clear | delete every conversation (`{"confirm": true}` required); long-term memories are kept |
 * | GET | /v1/memory/status | counts for the console: conversations, messages, long-term memories, pending suggestions |
 * | POST | /v1/diagnostics/conversation | start the conversation diagnostic suite (ConversationDiagnostics) with the loaded model; `{"only":[7,9]}` runs some checks |
 * | GET | /v1/diagnostics/conversation | its progress and, when finished, the report (JSON, and Markdown as `markdown`) |
 */
class ConversationRoutes(private val core: CluCore) {
    @Volatile private var job: kotlinx.coroutines.Job? = null
    @Volatile private var progress = ""
    @Volatile private var report: JsonObject? = null
    private val scope = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.SupervisorJob() + kotlinx.coroutines.Dispatchers.Default)

    fun handle(c: ApiCall): Boolean {
        if (c.path == "/v1/diagnostics/conversation") {
            when (c.method) {
                "POST" -> {
                    if (job?.isActive == true) return true.also { c.fail(409, "the diagnostic suite is already running ($progress)") }
                    val only = c.body["only"]?.jsonArray?.mapNotNull { it.jsonPrimitive.intOrNull }?.toSet()
                    report = null; progress = "starting"
                    job = scope.launch {
                        report = runCatching { ConversationDiagnosticsRunner.run(core, only) { progress = it } }.getOrElse { e -> buildJsonObject { put("error", e.message ?: "failed") } }
                        progress = "finished"
                    }
                    c.ok(buildJsonObject { put("started", true) })
                }
                "GET" -> c.ok(buildJsonObject {
                    put("running", job?.isActive == true); put("progress", progress)
                    report?.let { put("report", it); if (it["results"] != null) put("markdown", ai.clu.core.ConversationDiagnostics.markdown(it)) }
                })
                else -> c.fail(405, "use GET or POST")
            }
            return true
        }
        val one = Regex("^/v1/conversations/([^/]+)$").find(c.path)?.groupValues?.get(1)
        when {
            one != null && one != "clear" && c.method == "DELETE" -> {
                if (core.conversations.get(one)?.deleted != false) c.fail(404, "no such conversation") else { core.conversations.delete(one); c.ok() }
            }
            c.path == "/v1/conversations/clear" && c.method == "POST" -> {
                if (c.body["confirm"]?.jsonPrimitive?.booleanOrNull != true) return true.also { c.fail(400, "send {\"confirm\": true} to delete every conversation") }
                val ids = core.conversations.list(includeArchived = true).map { it.id }
                ids.forEach { core.conversations.delete(it) }
                c.ok(buildJsonObject { put("deleted", ids.size); put("memoriesKept", core.memories.count()) })
            }
            c.path == "/v1/memory/status" && c.method == "GET" -> c.ok(buildJsonObject {
                put("conversations", core.conversations.list(includeArchived = true).size); put("messages", core.conversations.countMessages())
                put("memories", core.memories.count()); put("pendingSuggestions", core.proposals.pending().size)
                put("enabled", core.settings.bool(ai.clu.core.config.Settings.MEMORY_ENABLED))
            })
            else -> return false
        }
        return true
    }
}
