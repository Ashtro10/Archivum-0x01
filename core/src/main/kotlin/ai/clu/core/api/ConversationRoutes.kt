package ai.clu.core.api

import ai.clu.core.CluCore
import kotlinx.serialization.json.*

/**
 * Conversation history controls, separate from long-term memory: deleting a conversation or clearing all of them never
 * touches memories, the diary or documents (those have their own controls).
 *
 * | Method | Path | |
 * |---|---|---|
 * | DELETE | /v1/conversations/{id} | delete one conversation and its messages |
 * | POST | /v1/conversations/clear | delete every conversation (`{"confirm": true}` required); long-term memories are kept |
 * | GET | /v1/memory/status | counts for the console: conversations, messages, long-term memories, pending suggestions |
 */
class ConversationRoutes(private val core: CluCore) {
    fun handle(c: ApiCall): Boolean {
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
